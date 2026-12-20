// 接続の設定の形と、URL の整え方。connection.ts（Android）と connection.web.ts（画面の確認用）が使う。

export type Connection = { url: string; clientId: string; clientSecret: string };

/** 末尾の / を落とし、https を補う。ローカルの wrangler dev だけ http を許す。 */
export function normalizeUrl(text: string): string | null {
  const trimmed = text.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    const local = /^(localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.\d+\.\d+)$/.test(url.hostname);
    if (url.protocol === "http:" && !local) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}
