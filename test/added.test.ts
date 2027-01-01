import { describe, expect, it } from "vitest";
import { addedWhen } from "../web/src/lib/added";

describe("レビューのカードに出す、入れた時期", () => {
  it("日本時間の年と月だけを出す", () => {
    expect(addedWhen("2026-05-14T03:00:00.000Z")).toBe("2026年5月に入れました");
  });

  it("UTC では前の年でも、日本で年が明けていれば新しい年にする", () => {
    expect(addedWhen("2026-12-31T15:30:00.000Z")).toBe("2027年1月に入れました");
  });
});
