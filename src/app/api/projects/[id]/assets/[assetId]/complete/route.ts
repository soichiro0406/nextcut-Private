import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";
import { jsonError, notFound, unauthorized } from "@/lib/server/http";

/**
 * POST /api/projects/:id/assets/:assetId/complete（F02）
 * ブラウザがアップロードを終えたら呼ぶ。素材を「検査待ち」にし、検査ジョブ（ffprobe・プレビュー作成）を登録する。
 * 同じ素材で2回呼ばれても、ジョブは1つだけ作る。
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/projects/[id]/assets/[assetId]/complete">) {
  const { id: projectId, assetId } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();

  // 本人の素材かを、本人の権限（RLS）で確かめる
  const { data: asset } = await supabase
    .from("assets")
    .select("id, project_id, path, status")
    .eq("id", assetId)
    .eq("project_id", projectId)
    .maybeSingle();
  if (!asset) return notFound();

  const admin = createAdminClient();

  if (asset.status !== "uploading") {
    const { data: existing } = await admin
      .from("jobs")
      .select("id")
      .eq("asset_id", assetId)
      .eq("type", "probe_asset")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existing) return NextResponse.json({ ok: true, jobId: existing.id });
  }

  // ファイルが実際に Storage にあるか確かめる
  const folder = asset.path.slice(0, asset.path.lastIndexOf("/"));
  const fileName = asset.path.slice(asset.path.lastIndexOf("/") + 1);
  const { data: listed, error: listError } = await admin.storage.from("assets").list(folder, { search: fileName });
  if (listError) return jsonError(500, "storage_error", "保存先を確認できませんでした", listError.message);
  if (!listed?.some((o) => o.name === fileName)) {
    return jsonError(409, "not_uploaded", "ファイルのアップロードがまだ終わっていません");
  }

  const { data: updated, error: updateError } = await admin
    .from("assets")
    .update({ status: "uploaded" })
    .eq("id", assetId)
    .eq("status", "uploading")
    .select("id");
  if (updateError) return jsonError(500, "db_error", "素材の状態を更新できませんでした", updateError.message);
  if (!updated?.length) {
    // 別のリクエストが先に更新した。ジョブはそちらが作る
    return jsonError(409, "already_completed", "この素材はすでに受け付けています");
  }

  const { data: job, error: jobError } = await admin
    .from("jobs")
    .insert({ project_id: projectId, user_id: user.id, asset_id: assetId, type: "probe_asset" })
    .select("id")
    .single();
  if (jobError || !job) return jsonError(500, "db_error", "検査ジョブを登録できませんでした", jobError?.message);

  return NextResponse.json({ ok: true, jobId: job.id });
}
