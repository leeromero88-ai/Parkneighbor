import fs from "fs";
import { defineConfig } from "drizzle-kit";

if (fs.existsSync(".env")) {
  process.loadEnvFile(".env");
}

// Schema changes need a direct (non-pooled) connection. Neon and most hosts
// provide both; fall back to DATABASE_URL where there's only one.
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  throw new Error("Set DATABASE_URL_UNPOOLED (or DATABASE_URL) to run drizzle-kit");
}

export default defineConfig({
  out: "./migrations",
  schema: "./shared/schema.ts",
  dialect: "postgresql",
  dbCredentials: { url },
});
