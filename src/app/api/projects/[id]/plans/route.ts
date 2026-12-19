import { NextResponse } from "next/server";
import { z } from "zod";
import { EditPlanSchema, validatePlanRules } from "@/lib/schemas/edit-plan";
import { saveUserVersion } from "@/lib/server/plans";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";
import { jsonError, notFound, unauthorized, zodError } from "@/lib/server/http";

const SaveRequest = z.union([
  z.object({ action: z.literal("save"), base_version: z.number().int().min(1), plan: z.unknown() }),
  z.object({ action: z.literal("restore"), version: z.number().int().min(1) }),
]);

/**
 * POST /api/projects/:id/plans（F04）
 * - save: 簡易エディタで直した計画を、新しい版として保存する（差分を記録）
 * - restore: 前の版の中身を、新しい版として戻す（版は消さない）
 */
export async function POST(request: Request, ctx: RouteContext<"/api/projects/[id]/plans">) {
  const { id } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();

  const parsed = SaveRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return zodError(parsed.error);
  const body = parsed.data;

  // 本人のプロジェクトかを、本人の権限（RLS）で確かめる
  const { data: project } = await supabase.from("projects").select("id, status, current_plan_version").eq("id", id).maybeSingle();
  if (!project) return notFound();
  if (project.status !== "draft_ready") return jsonError(409, "not_ready", "下書きの作成中は保存できません。完成してからもう一度試してください");

  const fromVersion = body.action === "save" ? body.base_version : (project.current_plan_version ?? 1);
  const [{ data: base }, { data: assets }] = await Promise.all([
    supabase.from("edit_plans").select("version, plan").eq("project_id", id).eq("version", fromVersion).maybeSingle(),
    supabase.from("assets").select("id, duration").eq("project_id", id),
  ]);
  if (!base) return jsonError(404, "version_not_found", "元の版が見つかりません");

  let plan;
  let notes: string[];
  if (body.action === "save") {
    const p = EditPlanSchema.safeParse(body.plan);
    if (!p.success) return zodError(p.error);
    plan = p.data;
    notes = ["本人が手直ししました"];
  } else {
    const { data: target } = await supabase.from("edit_plans").select("plan").eq("project_id", id).eq("version", body.version).maybeSingle();
    if (!target) return jsonError(404, "version_not_found", "戻したい版が見つかりません");
    plan = EditPlanSchema.parse(target.plan);
    notes = [`版${body.version}に戻しました`];
  }

  const durations = Object.fromEntries((assets ?? []).map((a) => [a.id, Number(a.duration ?? 0)]));
  const issues = validatePlanRules(plan, durations);
  if (issues.length) return jsonError(400, "invalid_plan", issues[0].message, issues);

  try {
    const result = await saveUserVersion(createAdminClient(), {
      projectId: id,
      userId: user.id,
      base,
      plan,
      kind: body.action === "save" ? "edit" : "restore",
      notes,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return jsonError(409, "save_failed", e instanceof Error ? e.message : "保存できませんでした");
  }
}
