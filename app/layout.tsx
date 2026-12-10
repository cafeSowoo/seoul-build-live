import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Seoul Build Live — 지금 이 방에서 만들어지는 것들",
  description:
    "Supabase Builder Day 서울 참가자들의 실시간 타임라인. 지금 뭘 만들고 있는지 올리고, 서로 응원하세요.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
