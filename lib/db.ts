import { PrismaClient } from "@prisma/client";

/**
 * Prisma client singleton.
 *
 * Why global cache: Next.js in dev HMR-reloads route modules, which would
 * otherwise construct a new Prisma client (and open a new DB connection)
 * on every hot reload until we exhaust Neon's connection pool. Pinning to
 * `globalThis` keeps one client across reloads.
 *
 * In production Vercel invocations, the module is loaded per container; the
 * client lives for the container's lifetime. Prisma handles its own pool.
 *
 * Note: we do NOT call `$disconnect()` on a serverless invocation end.
 * Vercel re-uses the warm container; explicit disconnect would force a
 * fresh TCP handshake on every subsequent request. Letting the container
 * reap on scale-down is fine.
 */
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
