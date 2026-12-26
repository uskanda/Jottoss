import { describe, expect, it } from "vitest";
import { AWAY_MS, watchForeground } from "../web/src/lib/foreground";

const OFFLINE = new Error("通信できない");

/** 画面の代わり。表示・フォーカス・通信の状態と時計を、テストから動かす。 */
function openPage({ hidden = false } = {}) {
  const page = Object.assign(new EventTarget(), { visibilityState: hidden ? "hidden" : "visible" });
  const win = new EventTarget();
  let now = 1_000_000;
  let failure: Error | null = null;
  const seen = { reads: 0, errors: [] as unknown[] };
  const stop = watchForeground({
    page,
    win,
    now: () => now,
    refresh: async () => {
      seen.reads++;
      if (failure) throw failure;
    },
    retryLater: (e) => e === OFFLINE,
    onError: (e) => seen.errors.push(e),
  });
  const show = (state: "visible" | "hidden") => {
    page.visibilityState = state;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  return {
    seen,
    stop,
    hide: () => show("hidden"),
    show: () => show("visible"),
    fire: (type: "blur" | "focus" | "online" | "pageshow") => win.dispatchEvent(new Event(type)),
    wait: (ms: number) => (now += ms),
    fail: (e: Error | null) => (failure = e),
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

describe("画面が前に戻ったときの読み直し", () => {
  it("1分以上隠れていた画面が前に戻ると、1回だけ読み直す", () => {
    const p = openPage();
    p.fire("blur");
    p.hide();
    p.wait(AWAY_MS);
    p.show();
    p.fire("focus");
    expect(AWAY_MS).toBe(60_000);
    expect(p.seen.reads).toBe(1);
  });

  it("すぐに戻ったときは読み直さない", () => {
    const p = openPage();
    p.hide();
    p.wait(AWAY_MS - 1);
    p.show();
    expect(p.seen.reads).toBe(0);
  });

  it("見えたままほかのウィンドウを使っていて、1分以上後に戻ったときも読み直す", () => {
    const p = openPage();
    p.fire("blur");
    p.wait(AWAY_MS);
    p.fire("focus");
    expect(p.seen.reads).toBe(1);
  });

  it("裏のタブで開いた画面は、1分以上後に初めて見たときに読み直す", () => {
    const p = openPage({ hidden: true });
    p.wait(AWAY_MS);
    p.show();
    expect(p.seen.reads).toBe(1);
  });

  it("通信できずに読み直せなかったときは、知らせを出さず、つながったときに読み直す", async () => {
    const p = openPage();
    p.fail(OFFLINE);
    p.hide();
    p.wait(AWAY_MS);
    p.show();
    await p.settle();
    expect(p.seen).toEqual({ reads: 1, errors: [] });
    p.fail(null);
    p.fire("online");
    await p.settle();
    p.fire("online");
    expect(p.seen).toEqual({ reads: 2, errors: [] });
  });

  it("ログイン切れなど、待っても直らない失敗は知らせる", async () => {
    const p = openPage();
    const expired = new Error("ログインが切れた");
    p.fail(expired);
    p.hide();
    p.wait(AWAY_MS);
    p.show();
    await p.settle();
    p.fire("online");
    expect(p.seen).toEqual({ reads: 1, errors: [expired] });
  });

  it("画面を離れて監視をやめた後は、読み直さない", () => {
    const p = openPage();
    p.stop();
    p.hide();
    p.wait(AWAY_MS);
    p.show();
    expect(p.seen.reads).toBe(0);
  });
});
