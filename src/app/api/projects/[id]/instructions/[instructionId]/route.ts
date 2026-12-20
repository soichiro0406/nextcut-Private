import { NextResponse } from "next/server";
import { EditPlanSchema } from "@/lib/schemas/edit-plan";
import { InstructionFeedbackRequest } from "@/lib/schemas/instruction";
import { jsonError, notFound, unauthorized, zodError } from "@/lib/server/http";
import { saveUserVersion } from "@/lib/server/plans";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";

/**
 * PATCH /api/projects/:id/instructions/:instructionId（F17）
 * - outcome=adopted: 採用（カルテの材料）
 * - outcome=undone: 指示の前の版に戻す（新しい版として戻す。版は消さない）
 * - remember=always / this_only: 「次からもこうしますか？」の答え
 */
export async function PATCH(request: Request, ctx: RouteContext<"/api/projects/[id]/instructions/[instructionId]">) {
  const { id, instructionId } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();

  const parsed = InstructionFeedbackRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return zodError(parsed.error);
  const body = parsed.data;

  // 本人の指示かを、本人の権限（RLS）で確かめる
  const { data: ins } = await supabase
    .from("edit_instructions")
    .select("id, status, from_version, to_version")
    .eq("id", instructionId)
    .eq("project_id", id)
    .maybeSingle();
  if (!ins) return notFound();
  if (ins.status !== "applied") return jsonError(409, "not_applied", "この指示では下書きが変わっていません");

  const admin = createAdminClient();
  let restored: number | null = null;
  if (body.outcome === "undone") {
    const { data: project } = await supabase.from("projects").select("current_plan_version").eq("id", id).maybeSingle();
    if (project?.current_plan_version !== ins.to_version) {
      return jsonError(409, "version_changed", "このあとに別の変更があるため戻せません。版の一覧から戻してください");
    }
    const [{ data: current }, { data: before }] = await Promise.all([
      supabase.from("edit_plans").select("version, plan").eq("project_id", id).eq("version", ins.to_version).maybeSingle(),
      supabase.from("edit_plans").select("plan").eq("project_id", id).eq("version", ins.from_version).maybeSingle(),
    ]);
    if (!current || !before) return jsonError(404, "version_not_found", "戻す版が見つかりません");
    try {
      const r = await saveUserVersion(admin, {
        projectId: id,
        userId: user.id,
        base: current,
        plan: EditPlanSchema.parse(before.plan),
        kind: "restore",
        notes: ["指示の前に戻しました"],
      });
      restored = r.version;
    } catch (e) {
      return jsonError(409, "restore_failed", e instanceof Error ? e.message : "戻せませんでした");
    }
  }

  const { error } = await admin
    .from("edit_instructions")
    .update({ ...(body.outcome && { outcome: body.outcome }), ...(body.remember && { remember: body.remember }), updated_at: new Date().toISOString() })
    .eq("id", instructionId);
  if (error) return jsonError(500, "save_failed", "記録できませんでした");
  return NextResponse.json({ ok: true, restored_version: restored });
}
