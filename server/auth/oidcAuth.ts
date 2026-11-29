import * as client from "openid-client";
import { Strategy, type VerifyFunction } from "openid-client/passport";

import passport from "passport";
import session from "express-session";
import type { Express, Request, RequestHandler } from "express";
import connectPg from "connect-pg-simple";
import { authStorage } from "./storage";
import { getConfig } from "../config";

// What's kept in the session: only the app's own user ID.
declare global {
  namespace Express {
    interface User {
      id: string;
    }
  }
}

const STRATEGY_NAME = "oidc";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 1 week

let oidcConfigPromise: Promise<client.Configuration> | undefined;

// Discovers the provider's endpoints once per process (Google by default).
function getOidcConfig(): Promise<client.Configuration> {
  if (!oidcConfigPromise) {
    const config = getConfig();
    oidcConfigPromise = client
      .discovery(new URL(config.OIDC_ISSUER_URL), config.OIDC_CLIENT_ID, config.OIDC_CLIENT_SECRET)
      .catch((err) => {
        oidcConfigPromise = undefined; // allow a retry on the next request
        throw err;
      });
  }
  return oidcConfigPromise;
}

export function getSession() {
  const config = getConfig();
  const pgStore = connectPg(session);
  const sessionStore = new pgStore({
    conString: config.DATABASE_URL,
    createTableIfMissing: false,
    ttl: SESSION_TTL_MS / 1000,
    tableName: "sessions",
    // On serverless, a background timer can't run reliably; expired sessions
    // are pruned by the /api/cron/prune-sessions job instead.
    pruneSessionInterval: config.isServerless ? false : 60 * 15,
  });
  return session({
    secret: config.SESSION_SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      // HTTPS-only in production; allows http://localhost in development.
      secure: config.isProduction,
      sameSite: "lax",
      maxAge: SESSION_TTL_MS,
    },
  });
}

export async function setupAuth(app: Express) {
  const appConfig = getConfig();

  app.set("trust proxy", 1);
  app.use(getSession());
  app.use(passport.initialize());
  app.use(passport.session());

  const oidcConfig = await getOidcConfig();
  const issuer = oidcConfig.serverMetadata().issuer;

  const verify: VerifyFunction = async (tokens, verified) => {
    try {
      const claims = tokens.claims();
      if (!claims?.sub) {
        return verified(new Error("Login provider returned no user ID"));
      }
      const user = await authStorage.findOrCreateUserFromOidc({
        authSubject: `${issuer}|${claims.sub}`,
        email: typeof claims.email === "string" ? claims.email.toLowerCase() : undefined,
        emailVerified: claims.email_verified === true,
        firstName: typeof claims.given_name === "string" ? claims.given_name : undefined,
        lastName: typeof claims.family_name === "string" ? claims.family_name : undefined,
        profileImageUrl: typeof claims.picture === "string" ? claims.picture : undefined,
      });
      verified(null, { id: user.id });
    } catch (err) {
      verified(err as Error);
    }
  };

  passport.use(
    new Strategy(
      {
        name: STRATEGY_NAME,
        config: oidcConfig,
        scope: "openid email profile",
        // Must match the redirect URI registered with the login provider.
        callbackURL: `${appConfig.APP_URL}/api/callback`,
      },
      verify,
    ),
  );

  passport.serializeUser((user: Express.User, cb) => cb(null, { id: user.id }));
  passport.deserializeUser((user: Express.User, cb) => cb(null, user));

  app.get("/api/login", (req, res, next) => {
    passport.authenticate(STRATEGY_NAME, { prompt: "select_account" })(req, res, next);
  });

  app.get("/api/callback", (req, res, next) => {
    passport.authenticate(STRATEGY_NAME, {
      successReturnToOrRedirect: "/",
      failureRedirect: "/",
    })(req, res, next);
  });

  // Ends the app session. (Google has no provider-side logout endpoint, and
  // signing someone out of Google itself isn't wanted.)
  app.get("/api/logout", (req, res, next) => {
    req.logout((err) => {
      if (err) return next(err);
      req.session.destroy(() => {
        res.clearCookie("connect.sid");
        res.redirect("/");
      });
    });
  });
}

// The logged-in user's app ID. Only call after checking req.isAuthenticated().
export function getUserId(req: Request): string {
  if (!req.user) throw new Error("getUserId called on an unauthenticated request");
  return req.user.id;
}

export const isAuthenticated: RequestHandler = (req, res, next) => {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  next();
};
