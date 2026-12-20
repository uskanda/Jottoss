import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

// 本番は静的に書き出し、Worker が Workers Static Assets として配る。サーバー側で描く処理は持たない。
// データは画面が /api を呼んで取る。認証は Cloudflare Access が手前で済ませる。
// next dev のときだけ、/api を API_ORIGIN（make dev の wrangler）へ送る。
export default function config(phase: string): NextConfig {
  const apiOrigin = process.env.API_ORIGIN;
  if (phase === PHASE_DEVELOPMENT_SERVER && apiOrigin) {
    return {
      devIndicators: false,
      rewrites: async () => [{ source: "/api/:path*", destination: `${apiOrigin}/api/:path*` }],
    };
  }
  return { output: "export", images: { unoptimized: true }, devIndicators: false };
}
