import { describe, expect, it } from "vitest";
import type { Scene, TranscriptWord } from "@/lib/schemas/analysis";
import { CAPTION_MAX_CHARS_PER_LINE, EditPlanSchema, planDuration, validatePlanRules } from "@/lib/schemas/edit-plan";
import { buildRulePlan, captionChunks, focusX, snapToSpeech, speechIslands, speechSegments, TRIM, type PlanAsset } from "../worker/plan/rules";
import { sampleCard } from "./fixtures";

const w = (text: string, start: number, end: number): TranscriptWord => ({ text, start, end, conf: 0.95 });
const asset = (id: string, duration: number, landscape = false): PlanAsset => ({
  id,
  kind: "video",
  duration,
  width: landscape ? 1920 : 1080,
  height: landscape ? 1080 : 1920,
  rotation: 0,
});
const scene = (start: number, end: number, extra: Partial<Scene> = {}): Scene => ({
  start,
  end,
  description: "リップを塗った口元のアップ",
  subject: "face",
  showcase: 0.6,
  face_visible: true,
  brightness: "ok",
  shaky: false,
  highlight: false,
  ...extra,
});

// 素材A: 「えー」と撮り直し（1回目）を含む。素材B: 撮り直し（2回目）と続き
const A = {
  words: [
    w("えー", 0.2, 0.6),
    w("今日は", 1.0, 1.4),
    w("新作リップを", 1.4, 2.2),
    w("紹介します。", 2.2, 3.0),
    w("まずは", 6.0, 6.5),
    w("一色目から。", 6.5, 7.4),
  ],
  fillers: [{ start: 0.2, end: 0.6, text: "えー" }],
};
const B = {
  words: [w("まずは", 0.5, 1.0), w("一色目から。", 1.0, 1.9), w("すごく", 2.0, 2.4), w("発色がいいです。", 2.4, 3.4)],
  fillers: [],
};
const retakes = [
  {
    keep: { asset: "b", start: 0.5, end: 1.9, text: "まずは一色目から。" },
    drop: [{ asset: "a", start: 6.0, end: 7.4, text: "まずは一色目から。" }],
    similarity: 1,
  },
];

const base = {
  platform: "short" as const,
  assets: [asset("a", 8), asset("b", 4)],
  transcripts: { a: A, b: B },
  scenes: { a: [scene(1, 3)], b: [scene(2, 3.4, { highlight: true, showcase: 0.9 })] },
  retakes,
};

describe("AIなしの下書き（編集計画JSON）", () => {
  it("言いよどみ・撮り直しの前のテイク・無音を除き、検証に通る計画を作る", () => {
    const { plan, notes } = buildRulePlan(base);
    expect(EditPlanSchema.safeParse(plan).success).toBe(true);
    expect(validatePlanRules(plan, { a: 8, b: 4 })).toEqual([]);
    // 「えー」(0.2〜0.6) と 1回目のテイク (6.0〜7.4) は使わない
    const aClips = plan.clips.filter((c) => c.asset === "a");
    expect(aClips.every((c) => c.in >= 0.6 && c.out <= 6.0)).toBe(true);
    // 素材Bの最後のテイクは使う
    expect(plan.clips.some((c) => c.asset === "b" && c.in <= 0.5 && c.out >= 3.4)).toBe(true);
    expect(notes.join()).toContain("撮り直し");
    expect(notes.join()).toContain("言いよどみ");
  });

  it("ショートは見せ場を冒頭に置き、縦の画面にする", () => {
    const { plan } = buildRulePlan(base);
    expect(plan.canvas).toMatchObject({ w: 1080, h: 1920 });
    expect(plan.clips[0]).toMatchObject({ asset: "b", in: 2 });
    expect(plan.clips[0].out - plan.clips[0].in).toBeCloseTo(1.4, 1);
  });

  it("テロップは1行16字までで、重ならず、動画の長さに収まる", () => {
    const { plan } = buildRulePlan(base);
    const total = planDuration(plan);
    expect(plan.captions.length).toBeGreaterThan(2);
    for (const [i, c] of plan.captions.entries()) {
      expect([...c.text].length).toBeLessThanOrEqual(CAPTION_MAX_CHARS_PER_LINE);
      expect(c.end).toBeLessThanOrEqual(total + 0.01);
      if (i > 0) expect(c.start).toBeGreaterThanOrEqual(plan.captions[i - 1].end - 0.001);
    }
    expect(plan.captions.map((c) => c.text).join("")).toContain("新作リップを紹介します");
    expect(plan.captions.map((c) => c.text).join("")).not.toContain("えー");
  });

  it("長尺は横の画面で、見せ場を冒頭に足さない", () => {
    const { plan } = buildRulePlan({ ...base, platform: "long" });
    expect(plan.canvas).toMatchObject({ w: 1920, h: 1080 });
    expect(plan.clips[0].asset).toBe("a");
  });

  it("縦の画面に横の素材を入れるときは切り出す", () => {
    const { plan } = buildRulePlan({ ...base, assets: [asset("a", 8, true), asset("b", 4)] });
    expect(plan.clips.find((c) => c.asset === "a")?.crop).toMatchObject({ mode: "face", x: 0.5 });
    expect(plan.clips.find((c) => c.asset === "b")?.crop).toBeUndefined();
  });

  it("音声のない素材は、見せ場の場面を使う", () => {
    const { plan } = buildRulePlan({
      platform: "long",
      assets: [asset("c", 20)],
      transcripts: {},
      scenes: { c: [scene(5, 12, { showcase: 0.8 }), scene(12, 15, { showcase: 0.2 })] },
      retakes: [],
    });
    expect(plan.clips).toEqual([{ id: "c1", asset: "c", in: 5, out: 9, crop: undefined }]);
  });

  it("お手本に寄せる: 間の詰め方とテロップの量（自分寄りなら寄せない）", () => {
    const loose = buildRulePlan({ ...base, reference: { card: { ...sampleCard, pacing: { ...sampleCard.pacing, silence_trim: "loose" } }, strength: "balanced" } });
    const tight = buildRulePlan({ ...base, reference: { card: sampleCard, strength: "close" } });
    expect(planDuration(tight.plan)).toBeLessThan(planDuration(loose.plan));
    expect(tight.plan.captions.every((c) => c.pos === "center")).toBe(true);

    const minimal = buildRulePlan({ ...base, reference: { card: { ...sampleCard, captions: { ...sampleCard.captions, density: "minimal" } }, strength: "close" } });
    expect(minimal.plan.captions.length).toBeLessThan(buildRulePlan(base).plan.captions.length);

    const self = buildRulePlan({ ...base, reference: { card: sampleCard, strength: "self" } });
    expect(self.plan.captions.every((c) => c.pos === "bottom")).toBe(true);
    expect(self.notes.join()).toContain("自分寄り");
  });

  it("使える区間がなければ、分かる言葉で失敗する", () => {
    expect(() => buildRulePlan({ platform: "short", assets: [], transcripts: {}, scenes: {}, retakes: [] })).toThrow("区間");
  });
});

describe("顔の位置に合わせた切り出し", () => {
  it("クリップの区間で、主役の横位置を重なった長さで平均する", () => {
    const sc = [scene(0, 4, { focus_x: 0.2 }), scene(4, 8, { focus_x: 0.8 }), scene(8, 10)];
    expect(focusX(sc, 0, 4)).toBe(0.2);
    expect(focusX(sc, 3, 7)).toBe(0.65); // 1秒×0.2 + 3秒×0.8
    expect(focusX(sc, 8, 10)).toBe(0.5); // 位置が分からない
    const { plan } = buildRulePlan({ ...base, platform: "long", assets: [asset("a", 8, true)], scenes: { a: [scene(0, 8, { focus_x: 0.3 })] } });
    expect(plan.clips[0].crop).toBeUndefined(); // 長尺（横の画面）は切り出さない
    const short = buildRulePlan({ ...base, assets: [asset("a", 8, true), asset("b", 4)], scenes: { a: [scene(0, 8, { focus_x: 0.3 })], b: [] } });
    expect(short.plan.clips.find((c) => c.asset === "a")?.crop?.x).toBe(0.3);
  });
});

describe("テロップの区切り", () => {
  it("文の終わりと16字で区切り、長い語は時間を按分して分ける", () => {
    const chunks = captionChunks([
      { text: "こんにちは。", start: 0, end: 1 },
      { text: "あいうえおかきくけこさしすせそたちつてと", start: 1, end: 3 },
    ]);
    expect(chunks[0]).toEqual({ text: "こんにちは", start: 0, end: 1 });
    expect(chunks.every((c) => [...c.text].length <= 16)).toBe(true);
    expect(chunks.map((c) => c.text).join("")).toBe("こんにちはあいうえおかきくけこさしすせそたちつてと");
  });
});

describe("カットは実際の声の切れ目（無音）に置く", () => {
  // 文字起こしの時刻はずれている（実際の声は 1.1〜3.2秒と 5.8〜7.6秒、間に「えー」4.2〜4.6秒）
  const words = [w("今日は", 0.9, 1.5), w("紹介します。", 1.5, 2.8), w("えー", 4.1, 4.5), w("まずは", 6.2, 6.8), w("一色目から。", 6.8, 7.3)];
  const silences = [
    { start: 0, end: 1.1 },
    { start: 3.2, end: 4.2 },
    { start: 4.6, end: 5.8 },
    { start: 7.6, end: 9 },
  ];
  const a = asset("a", 9);

  it("無音の間が声のかたまり", () => {
    expect(speechIslands(silences, 9)).toEqual([
      { start: 1.1, end: 3.2 },
      { start: 4.2, end: 4.6 },
      { start: 5.8, end: 7.6 },
    ]);
  });

  it("区間の端は文字起こしの時刻ではなく声の端＋余白。言いよどみだけのかたまりは消える", () => {
    const segs = speechSegments(a, { words, fillers: [{ start: 4.1, end: 4.5, text: "えー" }], silences }, [], TRIM.normal);
    expect(segs.map((s) => [s.in, s.out])).toEqual([
      [0.88, 3.42],
      [5.58, 7.82],
    ]);
    // 言葉の途中（2.8〜3.2秒の語尾）が欠けない
    expect(segs[0].out).toBeGreaterThan(3.2);
  });

  it("短い間は切らずにつなげたままにする", () => {
    const close = [{ start: 0, end: 1.1 }, { start: 3.2, end: 3.6 }, { start: 5.5, end: 9 }];
    const ws = [w("今日は", 1.2, 2), w("紹介します", 3.7, 5.2)];
    const segs = speechSegments(a, { words: ws, fillers: [], silences: close }, [], TRIM.normal);
    expect(segs).toHaveLength(1);
    expect(segs[0].in).toBeCloseTo(0.88, 2);
    expect(segs[0].out).toBeCloseTo(5.72, 2);
  });

  it("撮り直しの前のテイクが半分以上かかるかたまりは消す", () => {
    const segs = speechSegments(a, { words, fillers: [], silences }, [{ start: 6, end: 7.5 }], TRIM.normal);
    expect(segs.every((s) => s.out < 5.8)).toBe(true);
  });

  it("冒頭の見せ場は声のかたまりに合わせ、長すぎて途中で切れるなら使わない", () => {
    const hook = { asset: "a", in: 1.5, out: 3.5, words: [], hook: true };
    expect(snapToSpeech(hook, silences, 9, 0.22)).toMatchObject({ in: 0.88, out: 3.42 });
    const long = [{ start: 0, end: 1 }, { start: 8.5, end: 9 }];
    expect(snapToSpeech(hook, long, 9, 0.22)).toBeNull();
    // 声がない場面（映像だけ）はそのまま
    expect(snapToSpeech({ ...hook, in: 8.2, out: 9 }, [{ start: 7.6, end: 9 }], 9, 0.22)).toMatchObject({ in: 8.2, out: 9 });
  });
});
