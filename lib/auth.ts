import NextAuth, { type NextAuthConfig } from "next-auth";
import GitHub from "next-auth/providers/github";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/db";
import { isLoginAllowed, isAllowlistEnforced, mergeLinkedAccounts } from "@/lib/allowlist";

export const authConfig: NextAuthConfig = {
  adapter: PrismaAdapter(prisma),
  providers: [
    GitHub({
      clientId: process.env.AUTH_GITHUB_ID,
      clientSecret: process.env.AUTH_GITHUB_SECRET,
      // Linking: in prod, brag is a single-tenant portfolio where one human owns
      // multiple GitHub identities (personal + work). GitHub emits different
      // emails for each, so we opt into letting auth.js link them to the same
      // User row. Access is gated by BRAG_ALLOWED_LOGINS — unknown logins can't
      // even get to the link step because callbacks.signIn blocks them first.
      allowDangerousEmailAccountLinking: true,
      authorization: {
        // We need `repo` (to see private contributions) and `read:user`.
        // Users can opt for just `public_repo` later if they're squeamish.
        params: { scope: "read:user user:email repo" },
      },
    }),
  ],
  session: { strategy: "database" },
  callbacks: {
    /**
     * Allowlist gate.
     *
     * Fires BEFORE the adapter persists the new User/Account. If we return
     * false here, nothing is written to the DB — the attacker never even
     * ends up with a row.
     *
     * We read the login off `profile.login` (available on the GitHub OAuth
     * provider's profile object). The adapter will later set this on the
     * User row via our events.createUser handler.
     */
    async signIn({ profile }) {
      if (!isAllowlistEnforced()) return true; // dev mode: anyone can sign in locally
      const login = typeof profile?.login === "string" ? profile.login : undefined;
      if (!isLoginAllowed(login)) {
        // Returning a string here redirects the browser to that URL with the
        // reason as a query param — much nicer UX than a 500.
        return "/?error=not_allowed";
      }
      return true;
    },
  },
  // NOTE: we intentionally use `events` here instead of `callbacks.signIn`.
  // `signIn` fires BEFORE the adapter persists the new User/Account rows on
  // first OAuth sign-in, so Prisma updates there silently no-op. Events fire
  // AFTER the writes, which is exactly when we want to backfill githubLogin
  // and seed publicSlug.
  events: {
    async createUser({ user }) {
      // First-ever sign-in for this GitHub identity. Grab the login from their
      // Account row (the adapter has just written it under providerAccountId —
      // which is the numeric ID, not the login) and fetch the login via API.
      // The access_token for this user is sitting on the Account row the
      // adapter just created, so we call /user to read `login`.
      try {
        const acc = await prisma.account.findFirst({
          where: { userId: user.id, provider: "github" },
          select: { access_token: true },
        });
        if (!acc?.access_token) return;
        const resp = await fetch("https://api.github.com/user", {
          headers: {
            Authorization: `Bearer ${acc.access_token}`,
            "User-Agent": "brag",
            Accept: "application/vnd.github+json",
          },
        });
        if (!resp.ok) return;
        const profile = (await resp.json()) as { login?: string };
        if (!profile.login) return;
        await prisma.user.update({
          where: { id: user.id },
          data: {
            githubLogin: profile.login,
            publicSlug: profile.login.toLowerCase(),
          },
        });
      } catch {
        // Non-fatal — the user can backfill later via /settings.
      }
    },
    async signIn({ user }) {
      if (!user.id) return;

      // 1. Opportunistically backfill githubLogin / publicSlug on any older
      //    row that predates the events.createUser handler.
      const existing = await prisma.user.findUnique({
        where: { id: user.id },
        select: { githubLogin: true, publicSlug: true },
      });
      if (!existing?.githubLogin) {
        try {
          const acc = await prisma.account.findFirst({
            where: { userId: user.id, provider: "github" },
            select: { access_token: true },
          });
          if (acc?.access_token) {
            const resp = await fetch("https://api.github.com/user", {
              headers: {
                Authorization: `Bearer ${acc.access_token}`,
                "User-Agent": "brag",
                Accept: "application/vnd.github+json",
              },
            });
            if (resp.ok) {
              const profile = (await resp.json()) as { login?: string };
              if (profile.login) {
                await prisma.user.update({
                  where: { id: user.id },
                  data: {
                    githubLogin: profile.login,
                    ...(existing?.publicSlug
                      ? {}
                      : { publicSlug: profile.login.toLowerCase() }),
                  },
                });
              }
            }
          }
        } catch {
          // Non-fatal.
        }
      }

      // 2. Identity merge. If this signIn produced a second User row for a
      //    login we already have on file (e.g. your personal GitHub, after
      //    you first signed in with your Cisco one), fold them into one.
      try {
        await mergeLinkedAccounts(user.id);
      } catch (err) {
        console.error("[brag] account merge failed:", err);
        // Non-fatal — login still succeeds, user just sees two accounts
        // instead of a merged one. Admin can force-merge later.
      }
    },
  },
  pages: {
    signIn: "/",
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);
