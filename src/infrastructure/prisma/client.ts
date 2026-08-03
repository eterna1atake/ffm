import { PrismaClient } from "@prisma/client";

/**
 * One client per process. Next.js dev reloads the module graph on every edit, so
 * the instance is cached on `globalThis` to avoid exhausting the MySQL pool.
 */
const globalForPrisma = globalThis as typeof globalThis & { __ffmPrisma?: PrismaClient };

export const prisma =
  globalForPrisma.__ffmPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.__ffmPrisma = prisma;
