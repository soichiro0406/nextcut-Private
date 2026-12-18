import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { InstallHint } from "./install-hint";
import "./globals.css";

export const metadata: Metadata = {
  title: "NextCut",
  description: "あなたの数字とトレンドから、次の1本を良くするAI編集アプリ",
  manifest: "/manifest.webmanifest",
  // iPhone でホーム画面に追加したとき、アプリのように全画面で開く
  appleWebApp: { capable: true, title: "NextCut", statusBarStyle: "default" },
  icons: { apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0f766e",
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja">
      <body className="min-h-dvh antialiased">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4">
            <Link href="/" className="text-lg font-bold tracking-tight text-foreground">
              Next<span className="text-brand">Cut</span>
            </Link>
            <nav className="flex items-center gap-4 text-sm">
              <Link href="/projects" className="text-slate-600 hover:text-foreground">
                マイ動画
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-3xl px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">{children}</main>
        <InstallHint />
      </body>
    </html>
  );
}
