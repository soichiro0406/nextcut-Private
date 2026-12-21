import { describe, expect, it } from "vitest";
import { applyInstructionOps } from "@/lib/instruction-ops";
import { EditPlanSchema, type EditPlan, validatePlanRules } from "@/lib/schemas/edit-plan";
import { AiInstructionOutput, CreateInstructionRequest, InstructionFeedbackRequest } from "@/lib/schemas/instruction";
import { describePlan } from "../worker/plan/describe";

function plan(): EditPlan {
  return EditPlanSchema.parse({
    version: 1,
    canvas: { w: 1080, h: 1920, fps: 30 },
    clips: [
      { id: "c1", asset: "a", in: 0, out: 2 },
      { id: "c2", asset: "a", in: 10, out: 13, transition_in: { type: "fade", dur: 0.3 } },
      { id: "c3", asset: "b", in: 0, out: 1 },
    ],
    captions: [
      { id: "t1", start: 0.2, end: 1.8, text: "こんにちは" },
      { id: "t2", start: 2.1, end: 4.5, text: "新しいカメラを3台", highlight: "3台" },
      { id: "t3", start: 5.1, end: 5.9, text: "またね" },
    ],
    effects: [{ type: "zoom", at: 2, dur: 3, to: 1.12 }],
    audio: { bgm: "light_pop", sfx: [{ at: 2.1, name: "pop" }] },
  });
}

describe("applyInstructionOps", () => {
  it("並べ替え・テロップ・見た目・BGMをまとめて当て、時刻もずれない", () => {
    const r = applyInstructionOps(plan(), [
      { op: "move_clip", clip: "c3", to: 0 },
      { op: "set_caption_style", caption: "all", pos: "center", style: "emphasis" },
      { op: "set_caption_text", caption: "t3", text: "また見てね" },
      { op: "set_look", caption_template: "bold_yellow", accent: "#ffcc00" },
      { op: "set_bgm", bgm: "none" },
      { op: "clear_sfx" },
    ]);
    expect(r.applied).toBe(6);
    expect(r.skipped).toEqual([]);
    expect(r.plan.clips.map((c) => c.id)).toEqual(["c3", "c1", "c2"]);
    expect(r.plan.captions.map((c) => [c.id, c.start])).toEqual([
      ["t3", 0.1],
      ["t1", 1.2],
      ["t2", 3.1],
    ]);
    expect(r.plan.captions.every((c) => c.pos === "center" && c.style === "emphasis")).toBe(true);
    expect(r.plan.captions[0].text).toBe("また見てね");
    expect(r.plan.look).toMatchObject({ caption_template: "bold_yellow", accent: "#ffcc00" });
    expect(r.plan.audio.bgm).toBeNull();
    expect(r.plan.audio.sfx).toEqual([]);
    expect(validatePlanRules(r.plan)).toEqual([]);
  });

  it("知らないid・最後の1カット・知らないBGMは飛ばして理由を返す", () => {
    let r = applyInstructionOps(plan(), [
      { op: "delete_clip", clip: "c9" },
      { op: "set_bgm", bgm: "jazz" },
      { op: "delete_caption", caption: "t2" },
    ]);
    expect(r.applied).toBe(1);
    expect(r.skipped).toHaveLength(2);
    r = applyInstructionOps(plan(), [
      { op: "delete_clip", clip: "c1" },
      { op: "delete_clip", clip: "c2" },
      { op: "delete_clip", clip: "c3" },
    ]);
    expect(r.plan.clips).toHaveLength(1);
    expect(r.skipped).toEqual(["最後の1カットは消せません"]);
  });

  it("切り替え効果と寄りを付け外しできる（先頭のカットには付けない）", () => {
    const r = applyInstructionOps(plan(), [
      { op: "set_transition", clip: "c3", transition: "whip" },
      { op: "set_transition", clip: "c2", transition: "none" },
      { op: "set_transition", clip: "c1", transition: "fade" },
      { op: "toggle_zoom", clip: "c2" },
    ]);
    expect(r.plan.clips[2].transition_in?.type).toBe("whip");
    expect(r.plan.clips[1].transition_in).toBeUndefined();
    expect(r.plan.clips[0].transition_in).toBeUndefined();
    expect(r.plan.effects).toEqual([]);
  });

  it("強調語はテロップに含まれる語だけ。空文字で外す", () => {
    const r = applyInstructionOps(plan(), [
      { op: "set_caption_style", caption: "t1", highlight: "こんにちは" },
      { op: "set_caption_style", caption: "t3", highlight: "ないことば" },
      { op: "set_caption_style", caption: "t2", highlight: "" },
    ]);
    expect(r.plan.captions[0].highlight).toBe("こんにちは");
    expect(r.plan.captions[2].highlight).toBeUndefined();
    expect(r.plan.captions[1].highlight).toBeUndefined();
  });
});

describe("指示の入出力", () => {
  it("指示は1〜500字、場所は1つだけ", () => {
    expect(CreateInstructionRequest.safeParse({ text: " テンポよく ", base_version: 2 }).success).toBe(true);
    expect(CreateInstructionRequest.safeParse({ text: "  ", base_version: 2 }).success).toBe(false);
    expect(CreateInstructionRequest.safeParse({ text: "x".repeat(501), base_version: 2 }).success).toBe(false);
    expect(CreateInstructionRequest.safeParse({ text: "ここ", base_version: 2, target: { clip: "c1", caption: "t1" } }).success).toBe(false);
    expect(InstructionFeedbackRequest.safeParse({}).success).toBe(false);
    expect(InstructionFeedbackRequest.safeParse({ remember: "always" }).success).toBe(true);
  });
  it("AIの出力の形", () => {
    const ok = AiInstructionOutput.safeParse({
      understanding: "間を詰めました",
      categories: ["tempo"],
      ops: [{ op: "delete_clip", clip: "c2" }],
      question: null,
      cannot: null,
    });
    expect(ok.success).toBe(true);
    expect(AiInstructionOutput.safeParse({ understanding: "x", categories: ["unknown"], ops: [], question: null, cannot: null }).success).toBe(false);
  });
});

describe("describePlan", () => {
  it("カット・テロップを id と時刻つきで短く書く", () => {
    const text = describePlan(plan(), (id) => (id === "a" ? 1 : 2));
    expect(text).toContain("カット3個、テロップ3個");
    expect(text).toContain("c2 [2.0〜5.0] 素材1 10.0〜13.0 / 寄りあり / 入り方=fade 「新しいカメラを3台」");
    expect(text).toContain("t2 [2.1〜4.5] normal bottom 「新しいカメラを3台」 / 強調=3台");
  });
});
