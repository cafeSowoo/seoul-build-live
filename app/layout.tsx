import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Seoul Build Live · 서울 빌드 라이브",
  description:
    "A live timeline of Supabase Builder Day Seoul. Post what you are building, watch commits roll in, and cheer each other on. / 서울 Builder Day에서 지금 만드는 것을 올리고, 커밋이 쌓이는 걸 보며 서로 응원하는 실시간 타임라인.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
