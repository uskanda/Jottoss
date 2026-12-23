// R2 に置くファイルの受け取りと配り方。メディアの実体と、メディアとブックマークのサムネイルが使う。
// メモの添付（25MB まで）は本体をメモリに読むが、メディアは100MB まであるので、読み込まずに流す。

/**
 * 名乗った長さの本体を R2 に置く。本体の長さが違えば false を返す。そのときは何も置かず、前のファイルが残る。
 * R2 は長さの分かっている本体しか受けないので、FixedLengthStream を通す。
 */
export async function storeStream(
  files: R2Bucket,
  key: string,
  body: ReadableStream<Uint8Array>,
  length: number,
  mimeType: string,
): Promise<boolean> {
  let received = 0;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  try {
    await files.put(key, body.pipeThrough(counter).pipeThrough(new FixedLengthStream(length)), { httpMetadata: { contentType: mimeType } });
    return true;
  } catch (error) {
    // 長さが合っているのに失敗したのなら、R2 の側の失敗である。呼ぶ側が送り直せるよう、そのまま投げる。
    if (received === length) throw error;
    return false;
  }
}

export type Served = { mimeType: string; sizeBytes: number; fileName?: string };

/**
 * R2 のファイルを返す。Range が付いていればその範囲だけを 206 で、If-None-Match が合えば 304 で返す。
 * iPhone の Safari は、範囲を指定した取得に応えないと動画を再生しない。ファイルが無ければ null を返す。
 */
export async function serveFile(files: R2Bucket, key: string, request: Request, meta: Served): Promise<Response | null> {
  const headers = new Headers({
    "content-type": meta.mimeType,
    "accept-ranges": "bytes",
    // 中身を置き換えると updatedAt が変わる。画面は URL に updatedAt を付けて、古い写しを読まないようにする。
    "cache-control": "private, max-age=3600",
    // 外から取り込んだファイルを、この Web アプリの権限で動かさない。
    "content-security-policy": "sandbox",
    "x-content-type-options": "nosniff",
  });
  if (meta.fileName) headers.set("content-disposition", `inline; filename*=UTF-8''${encodeURIComponent(meta.fileName)}`);

  const ranged = request.headers.has("range");
  let object: R2Object | R2ObjectBody | null;
  try {
    object = await files.get(key, { range: request.headers, onlyIf: request.headers });
  } catch (error) {
    if (!ranged) throw error;
    // 範囲がファイルの外にある。
    headers.set("content-range", `bytes */${meta.sizeBytes}`);
    return new Response(null, { status: 416, headers });
  }
  if (!object) return null;
  headers.set("etag", object.httpEtag);
  // 条件に合わないとき、R2 は本体の無いものを返す。
  if (!("body" in object)) return new Response(null, { status: request.headers.has("if-none-match") ? 304 : 412, headers });

  if (ranged && object.range) {
    const { start, end } = bounds(object.range, object.size);
    headers.set("content-range", `bytes ${start}-${end}/${object.size}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
}

/** R2 が返した範囲を、最初と最後のバイトの位置にする。 */
function bounds(range: R2Range, size: number): { start: number; end: number } {
  // 末尾からの範囲（bytes=-3）は suffix で届くことも、offset と length に直って届くこともある。
  const { offset, length, suffix } = range as { offset?: number; length?: number; suffix?: number };
  if (typeof suffix === "number") {
    const tail = Math.min(suffix, size);
    return { start: size - tail, end: size - 1 };
  }
  const start = offset ?? 0;
  return { start, end: start + (length ?? size - start) - 1 };
}
