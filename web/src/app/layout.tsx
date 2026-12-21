import type { Metadata, Viewport } from "next";
import { AppHeader } from "@/components/app/app-header";
import { AppProvider } from "@/components/app/app-provider";
import { BottomNav } from "@/components/app/bottom-nav";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

// 通知は下のタブに重ねない。
const TOAST_OFFSET = { bottom: "calc(var(--bottom-nav) + env(safe-area-inset-bottom) + 0.75rem)" };

export const metadata: Metadata = {
  title: "Jottoss",
  icons: { icon: { url: "/icon.svg", type: "image/svg+xml" }, apple: "/icon-192.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f4ef" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1b19" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <head>
        {/* Access の Cookie を付けて取りに行くため、manifest は use-credentials にする */}
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
      </head>
      <body className="min-h-dvh">
        {/* 余白は body ではなくここに置く。ダイアログを開くと、スクロールを止める処理が body の余白を消すため。 */}
        {/* 広い画面ではタブが左の列に移るので、下の余白の代わりに左を空ける。 */}
        <div className="pr-[max(1rem,env(safe-area-inset-right))] pb-[calc(var(--bottom-nav)+env(safe-area-inset-bottom)+1rem)] pl-[max(1rem,env(safe-area-inset-left))] md:pb-8 md:pl-[calc(var(--side-nav)+2rem)]">
          <AppProvider>
            <AppHeader />
            <main className="mx-auto max-w-xl">{children}</main>
            <BottomNav />
          </AppProvider>
        </div>
        <Toaster position="bottom-center" offset={TOAST_OFFSET} mobileOffset={TOAST_OFFSET} duration={5000} />
      </body>
    </html>
  );
}
