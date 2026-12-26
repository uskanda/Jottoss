import { expect, it } from "vitest";
import { AWAY_MS, watchForeground } from "../web/src/lib/foreground";
import { createReadOrder } from "../web/src/lib/read-order";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function openPage(refresh: () => Promise<void>, { focused = true } = {}) {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const win = new EventTarget();
  const state = { now: 1_000_000, focused };
  const stop = watchForeground({
    page,
    win,
    hasFocus: () => state.focused,
    now: () => state.now,
    refresh,
    retryLater: () => true,
    onError: () => {},
    retryMs: 1,
  });
  const comeBack = () => {
    state.focused = true;
    win.dispatchEvent(new Event("focus"));
  };
  return { state, comeBack, stop, leave: () => win.dispatchEvent(new Event("blur")) };
}

it("戻った直後だけ通信できなかったときは、つながった合図が来なくても読み直す", async () => {
  let reads = 0;
  const p = openPage(async () => {
    if (++reads === 1) throw new Error("まだ通信できない");
  });
  p.leave();
  p.state.now += AWAY_MS;
  p.comeBack();
  await wait(50);
  expect(reads).toBe(2);
});

it("失敗が続くときは、やり直しを3回でやめる", async () => {
  let reads = 0;
  const p = openPage(async () => {
    reads++;
    throw new Error("通信できない");
  });
  p.leave();
  p.state.now += AWAY_MS;
  p.comeBack();
  await wait(100);
  p.stop();
  expect(reads).toBe(4);
});

it("見えていてもほかのウィンドウを使っている間は、離れているものとして数える", () => {
  let reads = 0;
  const p = openPage(async () => void reads++, { focused: false });
  p.state.now += AWAY_MS;
  p.comeBack();
  expect(reads).toBe(1);
});

it("後から頼んだ結果を当てた後は、先に頼んだ結果を当てない。後の分が失敗したら、先の分を当てる", () => {
  const order = createReadOrder();
  const first = order.start();
  const second = order.start();
  expect(first.apply()).toBe(true);
  expect(second.apply()).toBe(true);
  expect(first.apply()).toBe(false);
  const old = order.start();
  order.reset(); // 絞り込みを変えた
  expect(old.isStale()).toBe(true);
  expect(old.apply()).toBe(false);
  expect(order.start().apply()).toBe(true);
});
