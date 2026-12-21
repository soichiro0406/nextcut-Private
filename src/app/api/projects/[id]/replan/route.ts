import { NextResponse } from "next/server";
import { jsonError, notFound, unauthorized } from "@/lib/server/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";

/**
 * POST /api/projects/:id/replan（F03）: 今の分析結果から下書きを作り直す。前の版は消さずに残る。
 * 下書きの作り方（AI版など）を変えたあとに、前に作った下書きで試すときに使う。
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/projects/[id]/replan">) {
  const { id } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();

  // 本人のプロジェクトかを、本人の権限（RLS）で確かめる
  const { data: project } = await supabase.from("projects").select("id, status").eq("id", id).maybeSingle();
  if (!project) return notFound();
  if (project.status !== "draft_ready") return jsonError(409, "not_ready", "下書きができてから作り直せます");

  const admin = createAdminClient();
  // 先にジョブを登録してから状態を戻す（逆だと、空の状態で「完成」に戻ってしまう）
  const { error } = await admin.from("jobs").insert({ project_id: id, user_id: user.id, type: "plan" });
  if (error && error.code !== "23505") return jsonError(500, "db_error", "作り直しを予約できませんでした");
  await admin.from("projects").update({ status: "planning" }).eq("id", id).eq("status", "draft_ready");
  return NextResponse.json({ ok: true }, { status: 202 });
}
