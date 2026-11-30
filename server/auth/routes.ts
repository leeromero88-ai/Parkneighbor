import type { Express } from "express";
import { authStorage } from "./storage";
import { getUserId, isAuthenticated } from "./oidcAuth";
import { isAdminEmail } from "../admin";

// Register auth-specific routes
export function registerAuthRoutes(app: Express): void {
  // Get current authenticated user
  app.get("/api/auth/user", isAuthenticated, async (req, res) => {
    try {
      const user = await authStorage.getUser(getUserId(req));
      if (!user) {
        // Session points at a user that no longer exists.
        return res.status(401).json({ message: "Unauthorized" });
      }
      res.json({ ...user, isAdmin: isAdminEmail(user.email) });
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });
}
