const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// ULID: 48bit の時刻（10文字）と 80bit の乱数（16文字）。
export function newId(now: Date): string {
  let time = "";
  for (let t = now.getTime(), i = 0; i < 10; i++, t = Math.floor(t / 32)) {
    time = CROCKFORD[t % 32] + time;
  }
  let rand = "";
  for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
    rand += CROCKFORD[byte % 32];
  }
  return time + rand;
}
