/**
 * AIで下書きの「構成」を決める（F03 の AI 版）。
 * AI に編集計画JSONを丸ごと書かせると壊れやすいので、AI には「どの区間を、どの順で使うか」だけを選ばせ、
 * クリップ・テロップ・表現の組み立てはルール版と同じ assemblePlan で行う。
 * - 素材をまたいで良いテイクを選び、撮り直しの重複を除き、話の流れで並べ替える
 * - 目安の長さ（お手本があればその長さ）に収める
 * 失敗したら呼び出し側がルール版に切り替える。
 */
import { z } from "zod";
import { generateJson, MODELS, type GeminiLike } from "../ai/gateway";
import { PLAN_SYSTEM, planUserText } from "../ai/prompts";
import { assemblePlan, hookSegment, preparePlan, snapHook, type PlanInput, type PlanOutput, type Seg } from "./rules";

export const AiStory = z.object({
  keep: z.array(z.string()).min(1).describe("使う区間・見せ場のid（再生する順）"),
  notes: z.array(z.string()).max(4).describe("何をしたかの説明（本人向け、日本語）"),
});
export type AiStory = z.infer<typeof AiStory>;

const r1 = (n: number) => Math.round(n * 10) / 10;

/** 目安の長さ。お手本があればその長さ、なければショート45秒・長尺は素材の6割（最大30分） */
export function targetSeconds(input: PlanInput, materialSec: number): number {
  const ref = input.reference?.strength !== "self" ? input.reference?.card : null;
  if (input.platform === "short") {
    const t = ref?.length.format === "short" ? ref.length.total_sec : 45;
    return Math.min(180, Math.max(15, Math.min(t, materialSec)));
  }
  const t = ref?.length.format === "long" ? ref.length.total_sec : materialSec * 0.6;
  return Math.min(1800, Math.max(60, Math.min(t, materialSec)));
}

export type AiPlanResult = PlanOutput & { tokens: number; costJpy: number; model: string };

export async function buildAiPlan(gemini: GeminiLike, input: PlanInput): Promise<AiPlanResult> {
  const ctx = preparePlan(input);
  const speech = ctx.segs.filter((s) => s.words.length);
  if (speech.length < 2) throw new Error("話している区間が少ないため、AIの構成は使いません");

  const assetNo = new Map(ctx.videos.map((a, i) => [a.id, i + 1]));
  const ids = new Map<string, Seg>();
  const segLines = ctx.segs.map((s, i) => {
    const id = `s${i + 1}`;
    ids.set(id, s);
    const text = s.words.map((w) => w.text).join("") || "（話していない場面）";
    return `${id} [素材${assetNo.get(s.asset)} ${s.in.toFixed(1)}〜${s.out.toFixed(1)} ${r1(s.out - s.in)}秒] ${text}`;
  });

  // 冒頭用の見せ場（ショートのみ）。強い順に最大5つ
  const hooks = new Map<string, Seg>();
  const hookLines: string[] = [];
  if (ctx.vertical) {
    const best = hookSegment(ctx);
    const candidates = ctx.videos
      .flatMap((a) => (input.scenes[a.id] ?? []).filter((sc) => sc.highlight || sc.showcase >= 0.75).map((sc) => ({ a, sc })))
      .sort((x, y) => y.sc.showcase - x.sc.showcase)
      .slice(0, 5);
    candidates.forEach(({ a, sc }, i) => {
      const len = Math.min(best && best.asset === a.id && best.in === sc.start ? best.out - best.in : 2, sc.end - sc.start);
      if (len < 0.8) return;
      const id = `h${i + 1}`;
      const h = snapHook(ctx, { asset: a.id, in: sc.start, out: Math.round((sc.start + len) * 100) / 100, words: [], hook: true, label: sc.description.slice(0, 20) });
      if (!h) return; // 話の途中で切れてしまう見せ場は、冒頭に使わない
      hooks.set(id, h);
      hookLines.push(`${id} [素材${assetNo.get(a.id)} ${h.in.toFixed(1)}秒から ${r1(h.out - h.in)}秒] ${sc.description}`);
    });
  }

  const ref = input.reference && input.reference.strength !== "self" ? input.reference.card : null;
  const material = ctx.segs.reduce((s, x) => s + (x.out - x.in), 0);
  const target = targetSeconds(input, material);
  const text = planUserText({
    platform: input.platform,
    targetSec: target,
    title: input.title ?? null,
    memo: input.memo ?? null,
    reference: ref
      ? [ref.summary, `冒頭: ${ref.hook.description}`, `構成: ${ref.structure.map((p) => `${p.part}(${Math.round(p.share * 100)}%)`).join(" → ")}`, `長さ: ${Math.round(ref.length.total_sec)}秒`].join("\n")
      : null,
    segments: segLines.join("\n"),
    hooks: hookLines.join("\n"),
  });

  const ai = await generateJson(gemini, { model: MODELS.plan(), system: PLAN_SYSTEM, parts: [{ text }], schema: AiStory });
  const segs = pickSegments(ai.data, ids, hooks);
  if (!segs.some((s) => !s.hook && s.words.length)) throw new Error("AIが話している区間を1つも選びませんでした");

  ctx.notes.push(...ai.data.notes.map((n) => n.trim()).filter(Boolean).slice(0, 4));
  const dropped = speech.length - segs.filter((s) => !s.hook && s.words.length).length;
  if (dropped > 0) ctx.notes.push(`重複や脱線など${dropped}区間を省き、約${Math.round(segs.reduce((s, x) => s + (x.out - x.in), 0))}秒にまとめました`);
  const out = assemblePlan(ctx, segs);
  return { ...out, tokens: ai.tokens, costJpy: ai.costJpy, model: ai.model };
}

/** AIの選んだidを区間に戻す。知らないid・重複・先頭以外の見せ場は捨てる */
export function pickSegments(story: AiStory, ids: Map<string, Seg>, hooks: Map<string, Seg>): Seg[] {
  const seen = new Set<string>();
  const out: Seg[] = [];
  story.keep.forEach((raw, i) => {
    const id = raw.trim().toLowerCase();
    if (seen.has(id)) return;
    seen.add(id);
    const hook = hooks.get(id);
    if (hook) {
      if (i === 0) out.push(hook);
      return;
    }
    const seg = ids.get(id);
    if (seg) out.push(seg);
  });
  return out;
}
