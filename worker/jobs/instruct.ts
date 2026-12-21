import type { SupabaseClient } from "@supabase/supabase-js";
import { applyInstructionOps } from "../../src/lib/instruction-ops";
import { diff, summarize } from "../../src/lib/json-patch";
import { EditPlanSchema, validatePlanRules } from "../../src/lib/schemas/edit-plan";
import { AiInstructionOutput } from "../../src/lib/schemas/instruction";
import { AiBusyError, generateJson, MODELS, type GeminiLike } from "../ai/gateway";
import { INSTRUCT_SYSTEM, instructUserText } from "../ai/prompts";
import { describeOptions, describePlan } from "../plan/describe";

/**
 * instruct ジョブ（F17 指示チャット）: 待っている指示を1件取り出し、AIに編集操作を選ばせて新しい版を作る。
 * 新しい版はすぐ「今の版」にする（本人は画面ですぐ見られ、気に入らなければ元に戻す）。
 * 失敗しても再試行はしない（同じ指示で何度も費用がかからないように）。指示の行に理由を残す。
 */
export async function processInstruction(admin: SupabaseClient, gemini: GeminiLike, projectId: string) {
  const { data: ins } = await admin
    .from("edit_instructions")
    .select("id, user_id, from_version, text, target")
    .eq("project_id", projectId)
    .eq("status", "pending")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (!ins) return { skipped: "待っている指示がありません" };

  // 保存に失敗したまま「処理中」に見え続けないよう、エラーは必ず確かめる
  const finish = async (fields: Record<string, unknown>) => {
    const { error } = await admin.from("edit_instructions").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", ins.id);
    if (error) throw new Error(`指示の結果を保存できませんでした: ${error.message}`);
  };
  await finish({ status: "running" });

  try {
    const [{ data: project }, { data: base }, { data: assets }, { data: history }] = await Promise.all([
      admin.from("projects").select("status, current_plan_version").eq("id", projectId).single(),
      admin.from("edit_plans").select("plan").eq("project_id", projectId).eq("version", ins.from_version).maybeSingle(),
      admin.from("assets").select("id, duration, position").eq("project_id", projectId).order("position"),
      admin
        .from("edit_instructions")
        .select("text, understanding, status, outcome")
        .eq("project_id", projectId)
        .neq("id", ins.id)
        .in("status", ["applied", "question", "cannot"])
        .order("created_at", { ascending: false })
        .limit(6),
    ]);
    if (!project || !base) throw new Error("元の版が見つかりません");
    if (project.current_plan_version !== ins.from_version) {
      await finish({ status: "failed", message: "下書きが別の操作で変わったため、直せませんでした。もう一度指示してください" });
      return { failed: "version_changed" };
    }

    const plan = EditPlanSchema.parse(base.plan);
    const order = new Map((assets ?? []).map((a, i) => [a.id, i + 1]));
    const target = ins.target as { clip?: string; caption?: string } | null;
    const text = instructUserText({
      plan: describePlan(plan, (id) => order.get(id) ?? 0),
      options: describeOptions(),
      history: (history ?? [])
        .reverse()
        .map((h) => `本人: ${h.text}\nAI: ${h.understanding ?? ""}${h.outcome === "undone" ? "（本人が元に戻した）" : ""}`)
        .join("\n"),
      target: target?.clip ? `カット ${target.clip}` : target?.caption ? `テロップ ${target.caption}` : null,
      text: ins.text,
    });

    const ai = await generateJson(gemini, { model: MODELS.plan(), system: INSTRUCT_SYSTEM, parts: [{ text }], schema: AiInstructionOutput });
    const out = ai.data;
    const usage = { model: ai.model, tokens: ai.tokens, cost_jpy: ai.costJpy, understanding: out.understanding, categories: out.categories, ops: out.ops };

    if (out.question && out.ops.length === 0) {
      await finish({ ...usage, status: "question", question: out.question });
      return { status: "question", costJpy: ai.costJpy, tokens: ai.tokens };
    }

    const result = applyInstructionOps(plan, out.ops);
    if (result.applied === 0) {
      await finish({ ...usage, status: "cannot", message: out.cannot ?? result.skipped[0] ?? "この指示では直すところが見つかりませんでした" });
      return { status: "cannot", costJpy: ai.costJpy, tokens: ai.tokens };
    }

    const next = EditPlanSchema.parse(result.plan);
    const durations = Object.fromEntries((assets ?? []).map((a) => [a.id, Number(a.duration ?? 0)]));
    const issues = validatePlanRules(next, durations);
    if (issues.length) {
      await finish({ ...usage, status: "failed", message: `うまく直せませんでした（${issues[0].message}）。言い方を変えてもう一度試してください` });
      return { failed: "invalid_plan", costJpy: ai.costJpy, tokens: ai.tokens };
    }

    // 新しい版として保存し、差分を記録する
    const { data: last } = await admin
      .from("edit_plans")
      .select("version")
      .eq("project_id", projectId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    const version = (last?.version ?? 0) + 1;
    const saved = { ...next, version };
    const patch = diff({ ...plan, version }, saved);
    const notes = [out.understanding, ...(out.cannot ? [out.cannot] : [])];
    const { error } = await admin.from("edit_plans").insert({
      project_id: projectId,
      user_id: ins.user_id,
      version,
      source: "instruction",
      plan: saved,
      notes,
      model: ai.model,
      tokens: ai.tokens,
      cost_jpy: ai.costJpy,
    });
    if (error) throw new Error(`版を保存できませんでした: ${error.message}`);
    await admin.from("projects").update({ current_plan_version: version }).eq("id", projectId);
    await admin.from("change_logs").insert({
      project_id: projectId,
      user_id: ins.user_id,
      from_version: ins.from_version,
      to_version: version,
      kind: "instruction",
      instruction_id: ins.id,
      patch,
      summary: summarize(patch),
    });
    await finish({ ...usage, status: "applied", to_version: version, patch, message: out.cannot });
    return { status: "applied", version, ops: result.applied, costJpy: ai.costJpy, tokens: ai.tokens };
  } catch (e) {
    const message =
      e instanceof AiBusyError
        ? "AIが混み合っていて、直せませんでした。1〜2分おいて、もう一度送ってください"
        : `うまく直せませんでした（${e instanceof Error ? e.message.slice(0, 80) : "不明なエラー"}）`;
    // 結果の保存に失敗した場合も、最小限の内容で「失敗」として残す
    await finish({ status: "failed", message }).catch(() => finish({ status: "failed", message: "うまく直せませんでした" }).catch(() => undefined));
    return { failed: e instanceof Error ? e.message : String(e) };
  }
}
