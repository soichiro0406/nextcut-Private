import { describe, expect, it } from "vitest";
import type { TranscriptWord } from "@/lib/schemas/analysis";
import { EditPlanSchema, validatePlanRules } from "@/lib/schemas/edit-plan";
import type { GeminiLike } from "../worker/ai/gateway";
import { buildAiPlan, pickSegments, targetSeconds } from "../worker/plan/ai";
import type { PlanAsset, PlanInput, Seg } from "../worker/plan/rules";

const w = (text: string, start: number, end: number): TranscriptWord => ({ text, start, end, conf: 0.95 });
const asset = (id: string, duration: number): PlanAsset => ({ id, kind: "video", duration, width: 1080, height: 1920, rotation: 0 });

// 素材a: 前置き → 本題、素材b: まとめ。区間は「間」で3つずつに分かれる
const input: PlanInput = {
  platform: "short",
  assets: [asset("a", 20), asset("b", 10)],
  transcripts: {
    a: { words: [w("こんにちは。", 0.5, 1.5), w("今日は", 5, 5.5), w("新しいカメラを", 5.5, 6.5), w("紹介します。", 6.5, 7.5), w("画質が", 12, 12.6), w("すごいです。", 12.6, 13.5)], fillers: [] },
    b: { words: [w("ぜひ", 1, 1.4), w("試してください。", 1.4, 2.5)], fillers: [] },
  },
  scenes: {
    a: [{ start: 12, end: 15, description: "カメラを手に持って見せる", subject: "product", showcase: 0.9, face_visible: false, brightness: "ok", shaky: false, highlight: true }],
    b: [],
  },
  retakes: [],
};

function fake(outputs: string[]): GeminiLike & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    prompts,
    async generate(req) {
      prompts.push(req.parts.map((p) => ("text" in p ? p.text : "")).join(""));
      return { text: outputs.shift() ?? "{}", usage: { inputTokens: 1000, outputTokens: 100 } };
    },
    async uploadFile() {
      throw new Error("not used");
    },
    async deleteFile() {},
  };
}

describe("buildAiPlan", () => {
  it("AIの選んだ順に並べ、見せ場を冒頭に置き、検証に通る計画を作る", async () => {
    // s1=こんにちは s2=今日は〜紹介します s3=画質がすごい s4=ぜひ試して
    const g = fake([JSON.stringify({ keep: ["h1", "s3", "s2", "s4"], notes: ["一番の見どころを先に見せる順にしました"] })]);
    const r = await buildAiPlan(g, input);
    expect(g.prompts[0]).toContain("s1 [素材1");
    expect(g.prompts[0]).toContain("h1 [素材1");
    const plan = EditPlanSchema.parse(r.plan);
    expect(validatePlanRules(plan, { a: 20, b: 10 })).toEqual([]);
    expect(plan.clips.map((c) => [c.asset, Math.floor(c.in)])).toEqual([
      ["a", 12],
      ["a", 11],
      ["a", 4],
      ["b", 0],
    ]);
    expect(plan.captions[0].text).toContain("画質");
    expect(r.notes).toContain("一番の見どころを先に見せる順にしました");
    expect(r.notes.some((n) => n.includes("1区間を省き"))).toBe(true);
    expect(r.costJpy).toBeGreaterThan(0);
  });

  it("話している区間を1つも選ばなければエラー（呼び出し側がルール版に切り替える）", async () => {
    const g = fake([JSON.stringify({ keep: ["h1"], notes: [] })]);
    await expect(buildAiPlan(g, input)).rejects.toThrow(/1つも/);
  });
});

describe("pickSegments", () => {
  const seg = (asset: string, words = 1): Seg => ({ asset, in: 0, out: 1, words: Array.from({ length: words }, () => w("x", 0, 1)) });
  it("知らないid・重複・先頭以外の見せ場を捨てる", () => {
    const ids = new Map([["s1", seg("a")], ["s2", seg("b")]]);
    const hooks = new Map([["h1", { ...seg("a", 0), hook: true }]]);
    const out = pickSegments({ keep: ["s2", "h1", "S2", "s9", "s1"], notes: [] }, ids, hooks);
    expect(out.map((s) => s.asset)).toEqual(["b", "a"]);
    expect(out.some((s) => s.hook)).toBe(false);
  });
});

describe("targetSeconds", () => {
  it("ショートは45秒（素材が短ければ素材の長さ）、長尺は素材の6割", () => {
    expect(targetSeconds(input, 600)).toBe(45);
    expect(targetSeconds(input, 20)).toBe(20);
    expect(targetSeconds({ ...input, platform: "long" }, 1000)).toBe(600);
  });
});
