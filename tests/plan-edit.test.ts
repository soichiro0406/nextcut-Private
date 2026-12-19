import { describe, expect, it } from "vitest";
import { applyPatch, diff, summarize } from "@/lib/json-patch";
import { clearSfx, clipHasZoom, deleteCaption, deleteClip, moveClip, setBgm, setCaptionText, setLook, toggleClipZoom } from "@/lib/plan-edit";
import { EditPlanSchema, type EditPlan, validatePlanRules } from "@/lib/schemas/edit-plan";

// c1(0〜2) c2(2〜5) c3(5〜6)。テロップ・効果・効果音・画面要素はそれぞれのクリップに乗っている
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
      { id: "t2", start: 2.1, end: 4.5, text: "新作リップを3色", highlight: "3色" },
      { id: "t3", start: 5.1, end: 5.9, text: "またね" },
    ],
    effects: [{ type: "zoom", at: 2, dur: 3, to: 1.12 }],
    overlays: [
      { id: "o-title", type: "title", start: 0, end: 2, text: "タイトル" },
      { id: "o-progress", type: "progress", start: 0, end: 6 },
      { id: "o-cta", type: "cta", start: 4.5, end: 6, text: "フォローしてね" },
    ],
    audio: { bgm: "light_pop", sfx: [{ at: 2.1, name: "pop" }, { at: 4.6, name: "ding" }] },
  });
}

describe("簡易エディタの操作", () => {
  it("カットを消すと、後ろのテロップ・効果・効果音が前に詰まり、そのカットに乗っていたものは消える", () => {
    const p = deleteClip(plan(), "c2");
    expect(p.clips.map((c) => c.id)).toEqual(["c1", "c3"]);
    expect(p.captions.map((c) => [c.id, c.start, c.end])).toEqual([
      ["t1", 0.2, 1.8],
      ["t3", 2.1, 2.9],
    ]);
    expect(p.effects).toEqual([]); // c2 の寄りは消える
    expect(p.overlays.find((o) => o.type === "progress")).toMatchObject({ end: 3 });
    expect(p.overlays.find((o) => o.type === "cta")).toMatchObject({ start: 1.5, end: 3 });
    expect(p.audio.sfx).toEqual([{ at: 1.6, name: "ding", gain: -6 }]); // c2 の効果音は消え、呼びかけの音は呼びかけに合わせる
    expect(validatePlanRules(p)).toEqual([]);
  });

  it("並べ替えると、それぞれのクリップと一緒に動く。先頭になったクリップの切り替えは外す", () => {
    const p = moveClip(plan(), "c2", -1);
    expect(p.clips.map((c) => c.id)).toEqual(["c2", "c1", "c3"]);
    expect(p.clips[0].transition_in).toBeUndefined();
    expect(p.captions.map((c) => [c.id, c.start])).toEqual([
      ["t2", 0.1],
      ["t1", 3.2],
      ["t3", 5.1],
    ]);
    expect(p.effects[0]).toMatchObject({ at: 0, dur: 3 });
    expect(validatePlanRules(p)).toEqual([]);
    // 端では何もしない
    expect(moveClip(plan(), "c1", -1)).toEqual(plan());
  });

  it("最後の1カットは消せない", () => {
    const one = deleteClip(deleteClip(plan(), "c1"), "c2");
    expect(deleteClip(one, "c3").clips).toHaveLength(1);
  });

  it("テロップの修正・削除、見た目・BGM・効果音・寄りの変更", () => {
    let p = setCaptionText(plan(), "t2", "新作リップを紹介");
    expect(p.captions[1]).toMatchObject({ text: "新作リップを紹介" });
    expect(p.captions[1].highlight).toBeUndefined(); // 強調語がなくなったら外す
    p = deleteCaption(p, "t1");
    expect(p.captions.map((c) => c.id)).toEqual(["t2", "t3"]);
    p = setLook(p, { caption_template: "beauty", color: "beauty" });
    expect(p.look).toMatchObject({ caption_template: "beauty", color: "beauty" });
    p = setBgm(clearSfx(p), null);
    expect(p.audio).toMatchObject({ bgm: null, sfx: [] });
    expect(clipHasZoom(p, "c2")).toBe(true);
    p = toggleClipZoom(p, "c2");
    expect(clipHasZoom(p, "c2")).toBe(false);
    p = toggleClipZoom(p, "c3");
    expect(p.effects).toEqual([{ type: "zoom", at: 5, dur: 1, to: 1.12 }]);
  });

  it("元の計画は変えない", () => {
    const original = plan();
    const copy = structuredClone(original);
    deleteClip(original, "c2");
    setCaptionText(original, "t1", "x");
    expect(original).toEqual(copy);
  });
});

describe("編集の記録（JSON Patch）", () => {
  it("差分を当てると、直した後の計画に戻る", () => {
    const before = plan();
    const after = setLook(deleteClip(setCaptionText(before, "t1", "やっほー"), "c2"), { color: "warm" });
    const ops = diff(before, after);
    expect(applyPatch(before, ops)).toEqual(after);
    expect(ops.length).toBeGreaterThan(0);
    expect(diff(before, structuredClone(before))).toEqual([]);
  });

  it("どこを何回直したかを数える（カルテの材料）", () => {
    const before = plan();
    const after = setLook(setCaptionText(setCaptionText(before, "t1", "あ"), "t3", "い"), { caption_template: "neon" });
    const s = summarize(diff(before, after));
    expect(s["captions.text"]).toBe(2);
    expect(s["look.caption_template"]).toBe(1);
  });

  it("キーに / や ~ を含んでも正しく書ける", () => {
    const ops = diff({ "a/b": 1, "c~d": 1 }, { "a/b": 2, "c~d": 1, e: [1] });
    expect(ops).toEqual([
      { op: "replace", path: "/a~1b", value: 2 },
      { op: "add", path: "/e", value: [1] },
    ]);
    expect(applyPatch({ "a/b": 1, "c~d": 1 }, ops)).toEqual({ "a/b": 2, "c~d": 1, e: [1] });
  });

  it("配列が短くなるときは後ろから消す", () => {
    const ops = diff([1, 2, 3, 4], [1, 9]);
    expect(ops).toEqual([
      { op: "replace", path: "/1", value: 9 },
      { op: "remove", path: "/3" },
      { op: "remove", path: "/2" },
    ]);
    expect(applyPatch([1, 2, 3, 4], ops)).toEqual([1, 9]);
  });
});
