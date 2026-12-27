import NextAuth, { type NextAuthConfig } from "next-auth";
import GitHub from "next-auth/providers/github";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/db";

export const authConfig: NextAuthConfig = {
  adapter: PrismaAdapter(prisma),
  providers: [
    GitHub({
      clientId: process.env.AUTH_GITHUB_ID,
      clientSecret: process.env.AUTH_GITHUB_SECRET,
      authorization: {
        // We need `repo` (to see private contributions) and `read:user`.
        // Users can opt for just `public_repo` later if they're squeamish.
        params: { scope: "read:user user:email repo" },
      },
    }),
  ],
  session: { strategy: "database" },
  callbacks: {
    async signIn({ user, profile }) {
      // Stash githubLogin on the User row so we don't have to re-fetch /user every API call.
      if (profile && typeof profile.login === "string") {
        await prisma.user.update({
          where: { id: user.id },
          data: { githubLogin: profile.login },
        }).catch(() => {}); // user may not exist yet on first sign-in
      }
      return true;
    },
  },
  pages: {
    signIn: "/",
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);
