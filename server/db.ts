import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";
import { getConfig } from "./config";

const { Pool } = pg;
const config = getConfig();

// On serverless (Vercel), each function instance gets its own small pool, so
// use the provider's *pooled* connection string and keep the pool small.
export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: config.DB_POOL_MAX ?? (config.isServerless ? 3 : 10),
  idleTimeoutMillis: config.isServerless ? 5_000 : 30_000,
});
export const db = drizzle(pool, { schema });
