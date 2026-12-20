const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** ULID。サーバーの src/domain/id.ts と同じ形で作る。投入の id を端末で決め、送り直しても1件にするため。 */
/** randomBytes は乱数のバイト列を返す関数。React Native には crypto.getRandomValues が無いので、アプリは expo-crypto を渡す。 */
export function newId(randomBytes: (size: number) => Uint8Array = (size) => crypto.getRandomValues(new Uint8Array(size))): string {
  let time = "";
  for (let t = Date.now(), i = 0; i < 10; i++, t = Math.floor(t / 32)) time = CROCKFORD[t % 32] + time;
  let rand = "";
  for (const byte of randomBytes(16)) rand += CROCKFORD[byte % 32];
  return time + rand;
}
