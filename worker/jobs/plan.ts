import type { SupabaseClient } from "@supabase/supabase-js";
import type { Filler, Retake, Scene, TimeRange, TranscriptWord } from "../../src/lib/schemas/analysis";
import { EditPlanSchema, validatePlanRules } from "../../src/lib/schemas/edit-plan";
import { ReferenceCard, ReferenceStrength } from "../../src/lib/schemas/reference";
import type { GeminiLike } from "../ai/gateway";
import { buildAiPlan } from "../plan/ai";
import { buildRulePlan, type PlanAsset, type PlanInput, type PlanOutput } from "../plan/rules";

/**
 * plan ジョブ（F03）: 分析結果から編集計画JSON（下書き）を作り、edit_plans に新しい版として保存する。
 * Gemini のキーがあれば AI で構成（テイク選び・並べ替え・長さ）を決め（worker/plan/ai.ts）、
 * キーがない・AIが失敗した・PLAN_MODE=rules のときは AI なしの版（worker/plan/rules.ts）で作る。
 */
export async function planProject(admin: SupabaseClient, projectId: string, gemini?: GeminiLike) {
  const [{ data: project }, { data: assets }, { data: transcripts }, { data: observations }, { data: analysis }, { data: last }] =
    await Promise.all([
      admin.from("projects").select("id, user_id, title, memo, platform, reference_style_id, reference_strength").eq("id", projectId).single(),
      admin.from("assets").select("id, kind, status, duration, width, height, rotation, position").eq("project_id", projectId).order("position"),
      admin.from("transcripts").select("asset_id, words, fillers, silences").eq("project_id", projectId),
      admin.from("observations").select("asset_id, scenes").eq("project_id", projectId),
      admin.from("project_analyses").select("retakes").eq("project_id", projectId).maybeSingle(),
      admin.from("edit_plans").select("version").eq("project_id", projectId).order("version", { ascending: false }).limit(1).maybeSingle(),
    ]);
  if (!project) throw new Error("プロジェクトが見つかりません");

  let reference: { card: ReferenceCard; strength: ReferenceStrength } | null = null;
  if (project.reference_style_id) {
    const { data: ref } = await admin.from("reference_styles").select("card, status").eq("id", project.reference_style_id).maybeSingle();
    const card = ref?.status === "ready" ? ReferenceCard.safeParse(ref.card) : null;
    if (card?.success) reference = { card: card.data, strength: ReferenceStrength.parse(project.reference_strength ?? "balanced") };
  }

  const ready: PlanAsset[] = (assets ?? [])
    .filter((a) => a.status === "ready")
    .map((a) => ({ id: a.id, kind: a.kind, duration: Number(a.duration ?? 0), width: a.width, height: a.height, rotation: a.rotation }));

  const input: PlanInput = {
    platform: project.platform === "long" ? "long" : "short",
    assets: ready,
    transcripts: Object.fromEntries(
      (transcripts ?? []).map((t) => [t.asset_id, { words: t.words as TranscriptWord[], fillers: t.fillers as Filler[], silences: (t.silences as TimeRange[] | null) ?? [] }]),
    ),
    scenes: Object.fromEntries((observations ?? []).map((o) => [o.asset_id, o.scenes as Scene[]])),
    retakes: (analysis?.retakes as Retake[] | undefined) ?? [],
    reference,
    title: project.title,
    memo: project.memo,
  };

  // AIの出力もルール版も、同じ検証を通す
  const durations = Object.fromEntries(ready.map((a) => [a.id, a.duration]));
  const check = (p: unknown) => {
    const parsed = EditPlanSchema.parse(p);
    const issues = validatePlanRules(parsed, durations);
    if (issues.length) throw new Error(`下書きが検証に通りませんでした: ${issues.slice(0, 3).map((i) => `${i.path} ${i.message}`).join(" / ")}`);
    return parsed;
  };

  let source: "ai" | "rules" = "rules";
  let usage = { tokens: 0, costJpy: 0 };
  let result: PlanOutput;
  if (gemini && process.env.PLAN_MODE !== "rules") {
    try {
      const ai = await buildAiPlan(gemini, input);
      check(ai.plan); // 壊れた計画なら下のルール版に切り替える
      result = ai;
      source = "ai";
      usage = { tokens: ai.tokens, costJpy: ai.costJpy };
    } catch (e) {
      result = buildRulePlan(input);
      result.notes.unshift(`AIでの構成づくりがうまくいかなかったため、自動の基本版で作りました（${e instanceof Error ? e.message.slice(0, 60) : "不明なエラー"}）`);
    }
  } else result = buildRulePlan(input);
  const { plan, notes } = result;

  const parsed = check(plan);

  const version = (last?.version ?? 0) + 1;
  const { error } = await admin
    .from("edit_plans")
    .insert({ project_id: projectId, user_id: project.user_id, version, source, plan: { ...parsed, version }, notes });
  if (error) throw new Error(`下書きを保存できませんでした: ${error.message}`);
  await admin.from("projects").update({ current_plan_version: version }).eq("id", projectId);
  return { version, source, clips: parsed.clips.length, captions: parsed.captions.length, duration: parsed.meta.target_sec ?? 0, ...usage };
}
