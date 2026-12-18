import { describe, expect, it } from "vitest";
import { EditPlanSchema, planDuration, validatePlanRules } from "@/lib/schemas/edit-plan";

const sample = {
  version: 3,
  canvas: { w: 1080, h: 1920, fps: 30 },
  clips: [
    { id: "c1", asset: "a_01", in: 12.4, out: 15.1, crop: { mode: "face", zoom: 1.15 } },
    { id: "c2", asset: "a_01", in: 2.05, out: 9.8 },
  ],
  captions: [{ id: "t1", start: 0.0, end: 1.6, text: "結論、このリップ1本でいい", style: "emphasis", pos: "center" }],
  effects: [{ type: "zoom", at: 8.0, dur: 0.6, to: 1.3 }],
  audio: { bgm: "lib_lofi_07", bgm_gain: -18, ducking: true },
  meta: { target_sec: 40, style_card: "sc_12@v2" },
};

describe("編集計画JSON", () => {
  it("事業計画書の例をそのまま受け付ける", () => {
    const plan = EditPlanSchema.parse(sample);
    expect(planDuration(plan)).toBe(10.45);
    expect(validatePlanRules(plan, { a_01: 20 })).toEqual([]);
  });

  it("時刻を小数2桁に丸める", () => {
    const plan = EditPlanSchema.parse({ ...sample, clips: [{ id: "c1", asset: "a", in: 1.23456, out: 2.0 }], captions: [], effects: [] });
    expect(plan.clips[0].in).toBe(1.23);
  });

  it("out が in より前、素材の長さ超えを検出する", () => {
    const plan = EditPlanSchema.parse({
      ...sample,
      clips: [
        { id: "c1", asset: "a_01", in: 5, out: 4 },
        { id: "c2", asset: "a_01", in: 0, out: 30 },
      ],
      captions: [],
      effects: [],
    });
    const issues = validatePlanRules(plan, { a_01: 20 });
    expect(issues.map((i) => i.path)).toEqual(["clips[0]", "clips[1].out"]);
  });

  it("テロップの文字数（1行16字・2行まで）と重なりを検出する", () => {
    const plan = EditPlanSchema.parse({
      ...sample,
      captions: [
        { id: "t1", start: 0, end: 2, text: "あいうえおかきくけこさしすせそたち" }, // 17字
        { id: "t2", start: 1.5, end: 3, text: "一\n二\n三" },
      ],
      effects: [],
    });
    const messages = validatePlanRules(plan).map((i) => i.message);
    expect(messages.some((m) => m.includes("16字を超えています"))).toBe(true);
    expect(messages.some((m) => m.includes("2行まで"))).toBe(true);
    expect(messages.some((m) => m.includes("重なっています"))).toBe(true);
  });

  it("動画の長さを超えるテロップ・効果を検出する", () => {
    const plan = EditPlanSchema.parse({
      ...sample,
      captions: [{ id: "t1", start: 9, end: 12, text: "おわり" }],
      effects: [{ type: "zoom", at: 10.3, dur: 0.6 }],
    });
    expect(validatePlanRules(plan).length).toBe(2);
  });
});

describe("複数素材を1本にまとめる", () => {
  it("10本の素材から、素材をまたいで並べ替えた編集計画を受け付ける", () => {
    const durations = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`a_${i + 1}`, 30]));
    const plan = EditPlanSchema.parse({
      version: 1,
      canvas: { w: 1080, h: 1920, fps: 30 },
      clips: [
        { id: "c1", asset: "a_7", in: 3, out: 5.5 }, // 7本目の見せ場を冒頭へ
        { id: "c2", asset: "a_1", in: 0.5, out: 8 },
        { id: "c3", asset: "a_3", in: 10, out: 14 }, // 2本目は撮り直しなので使わない
        { id: "c4", asset: "a_10", in: 0, out: 6 },
      ],
      captions: [{ id: "t1", start: 0, end: 2, text: "結論から言います" }],
    });
    expect(planDuration(plan)).toBe(20);
    expect(validatePlanRules(plan, durations)).toEqual([]);
  });

  it("どの素材にもない asset を指すクリップは検出する", () => {
    const plan = EditPlanSchema.parse({
      version: 1,
      canvas: { w: 1080, h: 1920, fps: 30 },
      clips: [{ id: "c1", asset: "a_11", in: 0, out: 1 }],
    });
    expect(validatePlanRules(plan, { a_1: 10 })[0].message).toContain("存在しない素材");
  });
});
