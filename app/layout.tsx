import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Seoul Build Live — what this room is building, live",
  description:
    "A live timeline of Supabase Builder Day Seoul. Post what you are building, watch commits roll in, and cheer each other on.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
