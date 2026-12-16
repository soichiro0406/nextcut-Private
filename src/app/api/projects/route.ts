import { NextResponse } from "next/server";
import { CreateProjectInput, type CreateProjectOutput } from "@/lib/schemas/api";
import { getUser } from "@/lib/supabase/server";
import { jsonError, unauthorized, zodError } from "@/lib/server/http";
import { ASSET_BUCKET, assetStoragePath, detectKind, precheck } from "@/lib/upload/rules";

/**
 * POST /api/projects（F02）
 * 動画プロジェクトを作り、これからアップロードする各ファイルの保存先パスを返す。
 * ファイル本体はブラウザから Supabase Storage へ直接（再開可能な方式で）送る。
 */
export async function POST(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return unauthorized();

  const parsed = CreateProjectInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return zodError(parsed.error);
  const input = parsed.data;

  // 端末側と同じルールでサーバーでも確かめる（長さはワーカーが ffprobe で確かめる）
  const check = precheck(input.files, input.platform);
  const blocking = check.issues.filter((i) => i.code !== "too_long");
  if (blocking.length > 0) return jsonError(400, "precheck_failed", blocking[0].message, blocking);
  for (const f of input.files) {
    if (detectKind(f.name, f.mime) !== f.kind) {
      return jsonError(400, "kind_mismatch", `${f.name}: 素材の種類が一致しません`);
    }
  }

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .insert({
      user_id: user.id,
      title: input.title || "無題の動画",
      platform: input.platform,
      orientation: input.orientation,
      memo: input.memo || null,
    })
    .select("id")
    .single();
  if (projectError || !project) {
    console.error("[POST /api/projects] projects insert failed", projectError);
    return jsonError(500, "db_error", "プロジェクトを作成できませんでした", projectError?.message);
  }

  const rows = input.files.map((f, position) => {
    const id = crypto.randomUUID();
    return {
      id,
      project_id: project.id,
      user_id: user.id,
      kind: f.kind,
      position,
      original_name: f.name,
      path: assetStoragePath(user.id, project.id, id, f.name),
      mime: f.mime || "application/octet-stream",
      size_bytes: f.size,
    };
  });

  const { error: assetsError } = await supabase.from("assets").insert(rows);
  if (assetsError) {
    console.error("[POST /api/projects] assets insert failed", assetsError);
    return jsonError(500, "db_error", "素材を登録できませんでした", assetsError.message);
  }

  const body: CreateProjectOutput = {
    projectId: project.id,
    bucket: ASSET_BUCKET,
    assets: rows.map((r) => ({ assetId: r.id, path: r.path, name: r.original_name })),
  };
  return NextResponse.json(body, { status: 201 });
}
