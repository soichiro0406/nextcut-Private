import { NextResponse } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { notFound, unauthorized } from "@/lib/server/http";

/** GET /api/projects/:id — 状態・素材・ジョブを取得する（RLSで本人のものだけが見える） */
export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[id]">) {
  const { id } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();

  const { data: project } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (!project) return notFound();

  const [{ data: assets }, { data: jobs }] = await Promise.all([
    supabase.from("assets").select("*").eq("project_id", id).order("position"),
    supabase.from("jobs").select("id,type,status,attempts,error,asset_id,created_at,finished_at").eq("project_id", id).order("created_at"),
  ]);

  return NextResponse.json({ project, assets: assets ?? [], jobs: jobs ?? [] });
}
