import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "mergestory — a dev portfolio that writes itself",
  description:
    "An AI agent that turns your merged GitHub pull requests into STAR-format interview stories, auto-published to a portfolio page that updates itself daily.",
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
