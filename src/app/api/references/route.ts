import { NextResponse } from "next/server";
import { CreateReferenceRequest, parseYouTubeUrl } from "@/lib/schemas/reference";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";
import { jsonError, unauthorized, zodError } from "@/lib/server/http";

/**
 * POST /api/references（F16）
 * お手本（YouTube の動画URL 1〜5本）を登録し、お手本カードを作るジョブを登録する。
 */
export async function POST(request: Request) {
  const { user } = await getUser();
  if (!user) return unauthorized();

  const parsed = CreateReferenceRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return zodError(parsed.error);

  const urls: string[] = [];
  for (const [i, raw] of parsed.data.urls.entries()) {
    const r = parseYouTubeUrl(raw);
    if (!r.ok) return jsonError(400, "invalid_url", `${i + 1}本目: ${r.reason}`);
    if (!urls.includes(r.url)) urls.push(r.url);
  }

  // 作成とジョブ登録はサーバーだけが行う（本人のIDで作るので、所有の確認はここで済む）
  const admin = createAdminClient();
  const { data: ref, error } = await admin
    .from("reference_styles")
    .insert({ user_id: user.id, title: parsed.data.title || "お手本", source_urls: urls })
    .select("id")
    .single();
  if (error || !ref) {
    console.error("[POST /api/references] insert failed", error);
    return jsonError(500, "db_error", "お手本を登録できませんでした", error?.message);
  }
  const { error: jobError } = await admin.from("jobs").insert({ user_id: user.id, reference_id: ref.id, type: "analyze_reference" });
  if (jobError) {
    console.error("[POST /api/references] job insert failed", jobError);
    return jsonError(500, "db_error", "分析の予約ができませんでした", jobError.message);
  }
  return NextResponse.json({ id: ref.id }, { status: 201 });
}
