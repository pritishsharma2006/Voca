// PostgreSQL connection pool
import "dotenv/config";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is not defined");
}

export const pgPool = new Pool({
  connectionString: databaseUrl,
});