import { users, type User } from "@shared/models/auth";
import { db } from "../db";
import { eq } from "drizzle-orm";

export type OidcProfile = {
  // "<issuer>|<sub>": unique per user per login provider
  authSubject: string;
  email?: string;
  emailVerified: boolean;
  firstName?: string;
  lastName?: string;
  profileImageUrl?: string;
};

export interface IAuthStorage {
  getUser(id: string): Promise<User | undefined>;
  findOrCreateUserFromOidc(profile: OidcProfile): Promise<User>;
}

class AuthStorage implements IAuthStorage {
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  // 1. Known login → refresh profile fields.
  // 2. New login, but a *verified* email matches an existing user → link it
  //    (this is how users carry over when the login provider changes).
  // 3. Otherwise → create a new user.
  async findOrCreateUserFromOidc(profile: OidcProfile): Promise<User> {
    // Only trust an email the provider has verified; an unverified one could
    // be used to claim someone else's account or squat on the unique email.
    const email = profile.emailVerified ? profile.email : undefined;
    const profileFields = {
      firstName: profile.firstName ?? null,
      lastName: profile.lastName ?? null,
      profileImageUrl: profile.profileImageUrl ?? null,
      updatedAt: new Date(),
    };

    const [bySubject] = await db.select().from(users).where(eq(users.authSubject, profile.authSubject));
    if (bySubject) {
      const [updated] = await db
        .update(users)
        .set({ ...profileFields, ...(email ? { email } : {}) })
        .where(eq(users.id, bySubject.id))
        .returning();
      return updated;
    }

    if (email) {
      const [byEmail] = await db.select().from(users).where(eq(users.email, email));
      if (byEmail) {
        const [linked] = await db
          .update(users)
          .set({ ...profileFields, authSubject: profile.authSubject })
          .where(eq(users.id, byEmail.id))
          .returning();
        return linked;
      }
    }

    // onConflict covers two first logins racing for the same subject.
    const [created] = await db
      .insert(users)
      .values({ ...profileFields, authSubject: profile.authSubject, email: email ?? null })
      .onConflictDoUpdate({ target: users.authSubject, set: profileFields })
      .returning();
    return created;
  }
}

export const authStorage = new AuthStorage();
