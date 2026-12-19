import { NextResponse } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { jsonError, notFound, unauthorized } from "@/lib/server/http";

/** DELETE /api/references/:id — 本人のお手本を削除する（RLSで本人のものだけ消せる） */
export async function DELETE(_request: Request, ctx: RouteContext<"/api/references/[id]">) {
  const { id } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();
  const { data, error } = await supabase.from("reference_styles").delete().eq("id", id).select("id");
  if (error) return jsonError(500, "db_error", "削除できませんでした", error.message);
  if (!data?.length) return notFound();
  return NextResponse.json({ ok: true });
}
