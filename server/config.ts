import fs from "fs";
import { z } from "zod";

// Every setting the server needs, read from environment variables.
// Locally, values come from a .env file (see .env.example). On Vercel or AWS,
// set them in the platform's environment settings.

const configSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),

  // Public base URL of the app, e.g. https://parkneighbor.vercel.app
  // (later https://parkneighbor.app). The only place the domain is configured.
  APP_URL: z
    .string()
    .url()
    .transform((url) => url.replace(/\/+$/, "")),

  // Pooled connection string, used by the app.
  DATABASE_URL: z.string().min(1),
  DB_POOL_MAX: z.coerce.number().int().positive().optional(),

  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),

  // OpenID Connect login (Google: https://accounts.google.com)
  OIDC_ISSUER_URL: z.string().url().default("https://accounts.google.com"),
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: z.string().min(1),

  STRIPE_SECRET_KEY: z.string().startsWith("sk_"),
  STRIPE_PUBLISHABLE_KEY: z.string().startsWith("pk_"),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_"),

  // Listing photos. AWS credentials are read by the AWS SDK itself
  // (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY on Vercel, an IAM role on AWS).
  S3_BUCKET: z.string().min(1),
  S3_REGION: z.string().min(1),
  // Where uploaded photos are publicly served from. Defaults to the bucket's
  // own URL; set this to a CloudFront URL later.
  S3_PUBLIC_BASE_URL: z
    .string()
    .url()
    .transform((url) => url.replace(/\/+$/, ""))
    .optional(),

  // Comma-separated emails allowed to manage stadium events (/admin/events).
  ADMIN_EMAILS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? "")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),

  // Vercel sends this as a Bearer token on cron requests.
  CRON_SECRET: z.string().min(16).optional(),

  // Set automatically by Vercel.
  VERCEL: z.string().optional(),
});

export type AppConfig = Omit<z.infer<typeof configSchema>, "S3_PUBLIC_BASE_URL"> & {
  S3_PUBLIC_BASE_URL: string;
  isProduction: boolean;
  isServerless: boolean;
};

let cached: AppConfig | undefined;

function loadLocalEnvFile() {
  if (process.env.NODE_ENV === "production") return;
  if (fs.existsSync(".env")) {
    process.loadEnvFile(".env");
  }
}

// Validated once, on first use. Throws with the full list of missing or
// invalid settings so the server never starts half-configured.
export function getConfig(): AppConfig {
  if (cached) return cached;

  loadLocalEnvFile();
  const parsed = configSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.errors
      .map((e) => `  - ${e.path.join(".")}: ${e.message}`)
      .join("\n");
    throw new Error(`Invalid or missing environment settings:\n${problems}\nSee .env.example.`);
  }

  const env = parsed.data;
  cached = {
    ...env,
    S3_PUBLIC_BASE_URL:
      env.S3_PUBLIC_BASE_URL ?? `https://${env.S3_BUCKET}.s3.${env.S3_REGION}.amazonaws.com`,
    isProduction: env.NODE_ENV === "production",
    isServerless: !!env.VERCEL,
  };
  return cached;
}
