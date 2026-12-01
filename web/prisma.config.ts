import dotenv from "dotenv";
import { defineConfig } from "prisma/config";

dotenv.config({ path: ".env.local" });

const databaseUrl = process.env.DATABASE_URL;
const sqlite = process.env.DB_PROVIDER === "sqlite" || (databaseUrl?.startsWith("file:")) === true;

export default defineConfig({
  schema: sqlite ? "prisma/schema.sqlite.prisma" : "prisma/schema.prisma",
  migrations: {
    path: sqlite ? "prisma/migrations-sqlite" : "prisma/migrations",
  },
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
