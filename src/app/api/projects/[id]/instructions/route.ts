import { NextResponse } from "next/server";
import { CreateInstructionRequest } from "@/lib/schemas/instruction";
import { jsonError, notFound, unauthorized, zodError } from "@/lib/server/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";

const FIELDS = "id, text, target, status, understanding, categories, question, message, outcome, remember, from_version, to_version, created_at";

/** GET /api/projects/:id/instructions（F17）: この動画の指示とAIの返事（新しい順に最大30件） */
export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[id]/instructions">) {
  const { id } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();
  const { data, error } = await supabase
    .from("edit_instructions")
    .select(FIELDS)
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) return jsonError(500, "load_failed", "指示の履歴を読めませんでした");
  return NextResponse.json({ instructions: data ?? [] });
}

/**
 * POST /api/projects/:id/instructions（F17）: 言葉の指示を受け付け、処理係（instruct ジョブ）に回す。
 * AIの返事は GET で確かめる（処理中は数秒ごと）。
 */
export async function POST(request: Request, ctx: RouteContext<"/api/projects/[id]/instructions">) {
  const { id } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();

  const parsed = CreateInstructionRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return zodError(parsed.error);
  const body = parsed.data;

  // 本人のプロジェクトかを、本人の権限（RLS）で確かめる
  const { data: project } = await supabase.from("projects").select("id, status, current_plan_version").eq("id", id).maybeSingle();
  if (!project) return notFound();
  if (project.status !== "draft_ready") return jsonError(409, "not_ready", "下書きができてから指示できます");
  if (project.current_plan_version !== body.base_version) {
    return jsonError(409, "version_changed", "下書きが新しくなっています。画面を読み込み直してから指示してください");
  }

  const admin = createAdminClient();
  const { data: ins, error } = await admin
    .from("edit_instructions")
    .insert({ project_id: id, user_id: user.id, from_version: body.base_version, text: body.text, target: body.target ?? null })
    .select(FIELDS)
    .single();
  if (error) {
    if (error.code === "23505") return jsonError(409, "busy", "前の指示を直しているところです。終わってから送ってください");
    return jsonError(500, "save_failed", "指示を受け付けられませんでした");
  }
  const { error: jobError } = await admin.from("jobs").insert({ project_id: id, user_id: user.id, type: "instruct" });
  if (jobError) {
    await admin.from("edit_instructions").update({ status: "failed", message: "処理を始められませんでした" }).eq("id", ins.id);
    return jsonError(500, "enqueue_failed", "処理を始められませんでした。もう一度送ってください");
  }
  return NextResponse.json({ instruction: ins }, { status: 201 });
}
