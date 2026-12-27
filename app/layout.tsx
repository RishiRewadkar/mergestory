import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "brag — your GitHub, as interview stories",
  description:
    "Sign in with GitHub and get STAR-format interview answers generated from your actual pull requests.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100">
        {children}
      </body>
    </html>
  );
}
