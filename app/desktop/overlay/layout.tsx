import type { Metadata } from "next";
import "./globals.css";
import "./pig.css";
import "./testing.css";
import "./auth.css";

export const metadata: Metadata = {
  title: "PigPig · AI 面试工作台",
  description: "你的面试准备伙伴。实时问答、模拟面试、简历与专属知识库。",
  other: {
    "codex-preview": "development",
  },
  icons: {
    icon: "/pigpig-icon.png",
    shortcut: "/pigpig-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
