import { describe, expect, it } from "vitest";
import type { Scene } from "@/lib/schemas/analysis";
import { EditPlanSchema, type EditPlan, validatePlanRules } from "@/lib/schemas/edit-plan";
import { bgmVolumeAt, speechRanges } from "@/remotion/audio";
import { addExpressions, chooseBgm, chooseTemplate, chooseTransition, pickHighlight } from "../worker/plan/expressions";
import { sampleCard } from "./fixtures";

const scene = (start: number, end: number, extra: Partial<Scene> = {}): Scene => ({
  start,
  end,
  description: "",
  subject: "face",
  showcase: 0.5,
  face_visible: true,
  brightness: "ok",
  shaky: false,
  highlight: false,
  ...extra,
});

function basePlan(): EditPlan {
  // c1=冒頭の見せ場(b) / c2〜c5=素材aのジャンプカット / c6=素材b
  const clip = (id: string, asset: string, inn: number, out: number) => ({ id, asset, in: inn, out });
  return EditPlanSchema.parse({
    version: 1,
    canvas: { w: 1080, h: 1920, fps: 30 },
    clips: [clip("c1", "b", 2, 4), clip("c2", "a", 0, 2), clip("c3", "a", 3, 5), clip("c4", "a", 6, 8), clip("c5", "a", 9, 11), clip("c6", "b", 5, 8)],
    captions: [
      { id: "t1", start: 2, end: 3.5, text: "新作リップを3色" },
      { id: "t2", start: 3.5, end: 5, text: "塗り比べます" },
    ],
  });
}

const ctx = (extra: Partial<Parameters<typeof addExpressions>[1]> = {}) => ({
  platform: "short" as const,
  card: null,
  hookClipId: "c1",
  title: "新作リップ3色比較",
  memo: "ルージュベルベット\n春の新色",
  scenes: { a: [scene(0, 12, { brightness: "dark" })], b: [scene(0, 4), scene(5, 8, { subject: "product" })] },
  ...extra,
});

describe("表現パック（AIなし）", () => {
  it("検証に通り、ジャンプカットに交互に控えめに寄り、指定がなければ切り替え効果は入れない", () => {
    const { plan, notes } = addExpressions(basePlan(), ctx());
    expect(EditPlanSchema.safeParse(plan).success).toBe(true);
    expect(validatePlanRules(plan)).toEqual([]);
    // 冒頭の見せ場はゆっくり寄る
    expect(plan.effects[0]).toMatchObject({ type: "push", at: 0, dur: 2 });
    // ショートの標準は「2回に1回」: c3（1回目のジャンプ）は寄らず、c4（2回目）で寄る
    const zooms = plan.effects.filter((e) => e.type === "zoom");
    expect(zooms.map((z) => z.at)).toEqual([6]);
    expect(zooms[0].to).toBe(1.08);
    // つなぎ目を目立たせない（2026-12-21 本人の指摘）: 見せ場の後も素材の切り替わりも、効果なし
    expect(plan.clips.every((c) => !c.transition_in)).toBe(true);
    // お手本がフラッシュなら入れる
    const flashy = addExpressions(basePlan(), ctx({ card: { ...sampleCard, visuals: { ...sampleCard.visuals, transitions: "白くフラッシュ" } } }));
    expect(flashy.plan.clips.some((c) => c.transition_in?.type === "flash")).toBe(true);
    expect(notes.join()).toContain("寄り");
  });

  it("暗い素材を明るくし、画面要素（タイトル・進行バー・商品名）を入れる。呼びかけは入れない", () => {
    const { plan } = addExpressions(basePlan(), ctx());
    expect(plan.clips.filter((c) => c.asset === "a").every((c) => c.brightness === 1.15)).toBe(true);
    const types = plan.overlays.map((o) => o.type);
    expect(types).toEqual(["title", "progress", "product"]); // 「フォローしてね」は本人の指摘で標準では入れない
    const product = plan.overlays.find((o) => o.type === "product")!;
    expect(product).toMatchObject({ start: 10, text: "ルージュベルベット" });
  });

  it("テロップの強調語は数字＋単位・カタカナ", () => {
    const { plan } = addExpressions(basePlan(), ctx());
    expect(plan.captions[0].highlight).toBe("3色");
    expect(pickHighlight("このファンデーションが好き")).toBe("ファンデーション");
    expect(pickHighlight("とても良い")).toBeUndefined();
  });

  it("お手本に寄せる: テロップの型・寄りの量・切り替え・呼びかけ", () => {
    const card = {
      ...sampleCard,
      captions: { ...sampleCard.captions, emphasis: "黒い帯に白文字" },
      visuals: { ...sampleCard.visuals, zoom_frequency: "high" as const, transitions: "ほぼカットのみ" },
    };
    const { plan } = addExpressions(basePlan(), ctx({ card }));
    expect(plan.look.caption_template).toBe("box_black");
    expect(plan.effects.filter((e) => e.type === "zoom")).toHaveLength(3);
    expect(plan.clips[5].transition_in).toBeUndefined();
    expect(plan.overlays.at(-1)?.text).toBe("保存してね");
  });

  it("長尺は進行バーなし・切り替え効果なし・テロップはシンプル", () => {
    const { plan } = addExpressions(basePlan(), ctx({ platform: "long", hookClipId: null }));
    expect(plan.overlays.map((o) => o.type)).not.toContain("progress");
    expect(plan.look.caption_template).toBe("simple");
    expect(chooseTransition(null, "long")).toBe("cut");
    expect(plan.overlays.map((o) => o.type)).not.toContain("cta");
  });

  it("テンプレートの選び方", () => {
    const withEmphasis = (emphasis: string) => ({ ...sampleCard, captions: { ...sampleCard.captions, emphasis } });
    expect(chooseTemplate(withEmphasis("一文字ずつ色が変わる"), "short")).toBe("karaoke");
    expect(chooseTemplate(withEmphasis("ネオンのように光る"), "short")).toBe("neon");
    expect(chooseTemplate(withEmphasis("色名を黄色で大きく"), "short")).toBe("bold_yellow");
    expect(chooseTemplate(null, "short")).toBe("pop");
  });

  it("新しい検証ルール: 切り替えはクリップより短く、強調語はテロップ内、画面要素は動画の長さ内", () => {
    const plan = basePlan();
    plan.clips[0].out = 3;
    plan.clips[0].transition_in = { type: "fade", dur: 1.5 };
    plan.captions[0].highlight = "ないことば";
    plan.overlays = [{ id: "o", type: "cta", start: 12, end: 20 }];
    const issues = validatePlanRules(plan).map((i) => i.path);
    expect(issues).toEqual(expect.arrayContaining(["clips[0].transition_in", "captions[0].highlight", "overlays[0].end"]));
  });

  it("昔の計画（表現なし）もそのまま読める", () => {
    const old = EditPlanSchema.parse({ version: 1, canvas: { w: 1080, h: 1920, fps: 30 }, clips: [{ id: "c1", asset: "a", in: 0, out: 1 }] });
    expect(old.look).toEqual({ caption_template: "pop", color: "natural", accent: "#facc15" });
    expect(old.overlays).toEqual([]);
  });

  it("BGMと効果音: ショートは明るい曲・効果音は少し（間隔をあける）、長尺は落ち着いた曲で効果音なし", () => {
    const { plan, notes } = addExpressions(basePlan(), ctx());
    expect(plan.audio.bgm).toBe("light_pop");
    expect(plan.audio.bgm_gain).toBe(-22);
    const names = plan.audio.sfx.map((x) => x.name);
    expect(names).not.toContain("ding"); // 呼びかけがないので鳴らさない
    const nonDing = plan.audio.sfx.filter((x) => x.name !== "ding").map((x) => x.at);
    nonDing.forEach((at, i) => i > 0 && expect(at - nonDing[i - 1]).toBeGreaterThanOrEqual(5));
    expect(validatePlanRules(plan)).toEqual([]);
    expect(notes.join()).toContain("BGM");

    const long = addExpressions(basePlan(), ctx({ platform: "long", hookClipId: null }));
    expect(long.plan.audio.bgm).toBe("calm");
    expect(long.plan.audio.sfx).toEqual([]);
  });

  it("お手本に寄せる: BGMなし・目立つBGM・落ち着いた曲", () => {
    expect(chooseBgm({ ...sampleCard, audio: { bgm: "none", sound_effects: "none" } }, "short").bgm).toBeNull();
    expect(chooseBgm({ ...sampleCard, audio: { bgm: "prominent", sound_effects: "few" } }, "short").gain).toBe(-16);
    expect(chooseBgm({ ...sampleCard, summary: "落ち着いた雰囲気で語る" }, "short").bgm).toBe("chill");
  });

  it("BGMは声の間だけ小さくなり、最初と最後はふわっと", () => {
    const plan = basePlan();
    const ranges = speechRanges(plan);
    expect(ranges).toEqual([[2, 5]]); // 続くテロップはひとまとめ
    const base = 0.1;
    expect(bgmVolumeAt(1, base, ranges, true, 13)).toBeCloseTo(0.1);
    expect(bgmVolumeAt(3, base, ranges, true, 13)).toBeCloseTo(0.035);
    expect(bgmVolumeAt(3, base, ranges, false, 13)).toBeCloseTo(0.1);
    expect(bgmVolumeAt(0, base, ranges, true, 13)).toBe(0);
    expect(bgmVolumeAt(13, base, ranges, true, 13)).toBe(0);
  });
});
