import { describe, expect, it } from "vitest";
import { clipVolumeAt } from "@/remotion/DraftVideo";

describe("カットのつなぎ目の音", () => {
  it("頭と終わりを約0.08秒でフェードし、間はそのまま", () => {
    // 30fps → 2フレーム
    expect(clipVolumeAt(0, 60, 30)).toBe(0);
    expect(clipVolumeAt(1, 60, 30)).toBe(0.5);
    expect(clipVolumeAt(30, 60, 30)).toBe(1);
    expect(clipVolumeAt(59, 60, 30)).toBe(0);
    expect(clipVolumeAt(0, 3, 30)).toBe(1); // 短すぎるカットはフェードしない
  });
});
