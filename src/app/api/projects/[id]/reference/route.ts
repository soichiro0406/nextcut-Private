import { NextResponse } from "next/server";
import { UpdateProjectReferenceRequest } from "@/lib/schemas/reference";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";
import { jsonError, notFound, unauthorized, zodError } from "@/lib/server/http";

/**
 * PUT /api/projects/:id/reference（F16）
 * プロジェクトで使うお手本と寄せ具合を決める。下書きができていれば、その設定で作り直す。
 */
export async function PUT(request: Request, ctx: RouteContext<"/api/projects/[id]/reference">) {
  const { id } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();

  const parsed = UpdateProjectReferenceRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return zodError(parsed.error);
  const { reference_style_id, reference_strength } = parsed.data;

  // 本人のプロジェクト・お手本かを、本人の権限（RLS）で確かめる
  const { data: project } = await supabase.from("projects").select("id, status").eq("id", id).maybeSingle();
  if (!project) return notFound();
  if (reference_style_id) {
    const { data: ref } = await supabase.from("reference_styles").select("id").eq("id", reference_style_id).maybeSingle();
    if (!ref) return jsonError(404, "reference_not_found", "お手本が見つかりません");
  }

  const admin = createAdminClient();
  const { error } = await admin.from("projects").update({ reference_style_id, reference_strength }).eq("id", id);
  if (error) return jsonError(500, "db_error", "保存できませんでした", error.message);

  let replanning = false;
  if (project.status === "draft_ready") {
    // 先にジョブを登録してから状態を戻す（逆だと、空の状態で「完成」に戻ってしまう）
    const { error: jobError } = await admin.from("jobs").insert({ project_id: id, user_id: user.id, type: "plan" });
    if (jobError && jobError.code !== "23505") return jsonError(500, "db_error", "作り直しを予約できませんでした", jobError.message);
    await admin.from("projects").update({ status: "planning" }).eq("id", id).eq("status", "draft_ready");
    replanning = true;
  }
  return NextResponse.json({ ok: true, replanning });
}
