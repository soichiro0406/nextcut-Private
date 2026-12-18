import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ObservationOutput } from "../../src/lib/schemas/analysis";
import { generateJson, MODELS, type GeminiLike } from "../ai/gateway";
import { OBSERVE_SYSTEM, observeUserText } from "../ai/prompts";
import { observeFps } from "../analysis/cuts";
import { runFfmpeg } from "../probe";
import { downloadToFile } from "../storage";

/** AIに見せる軽い映像（短い辺360px・音声なし・間引いたコマ）。費用と送る量を抑える */
export function observeProxyArgs(input: string, output: string, fps: number): string[] {
  return [
    "-y", "-v", "error", "-i", input,
    "-map", "0:v:0", "-an",
    "-vf", `fps=${fps},scale=w='if(gt(iw,ih),-2,min(360,iw))':h='if(gt(iw,ih),min(360,ih),-2)',format=yuv420p`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "30",
    "-movflags", "+faststart",
    output,
  ];
}

/**
 * analyze ジョブ（F03の観察）: Gemini が映像を見て、場面・見せ場・問題を書く。
 */
export async function analyze(admin: SupabaseClient, gemini: GeminiLike, assetId: string) {
  const { data: asset, error } = await admin
    .from("assets")
    .select("id, project_id, user_id, preview_path, duration, projects(memo)")
    .eq("id", assetId)
    .single();
  if (error || !asset) throw new Error(`素材が見つかりません: ${error?.message}`);
  if (!asset.preview_path) throw new Error("プレビュー用素材がありません");
  const memo = (asset.projects as unknown as { memo: string | null } | null)?.memo ?? null;
  const duration = asset.duration === null ? null : Number(asset.duration);
  const fps = observeFps(duration ?? 0);

  const dir = await mkdtemp(join(tmpdir(), "nextcut-ob-"));
  let uploaded: string | null = null;
  try {
    const preview = join(dir, "preview.mp4");
    await downloadToFile(admin, asset.preview_path, preview);
    const proxy = join(dir, "observe.mp4");
    await runFfmpeg(observeProxyArgs(preview, proxy, fps));

    const file = await gemini.uploadFile(proxy, "video/mp4");
    uploaded = file.name;

    const result = await generateJson(gemini, {
      model: MODELS.observe(),
      system: OBSERVE_SYSTEM,
      parts: [
        // コマを間引いた映像なので、その間隔で見てもらう
        { fileData: { fileUri: file.uri, mimeType: file.mimeType }, videoMetadata: { fps } },
        { text: observeUserText(memo, duration) },
      ],
      schema: ObservationOutput,
    });

    const max = duration ?? Infinity;
    const clamp = <T extends { start: number; end: number }>(x: T): T => ({
      ...x,
      start: Math.min(Math.max(0, x.start), max),
      end: Math.min(Math.max(x.start, x.end), max),
    });
    const scenes = result.data.scenes.map(clamp).sort((a, b) => a.start - b.start);
    const issues = result.data.issues.map(clamp);

    const { error: saveError } = await admin.from("observations").upsert(
      {
        asset_id: asset.id,
        project_id: asset.project_id,
        user_id: asset.user_id,
        model: result.model,
        summary: result.data.summary,
        scenes,
        issues,
        tokens: result.tokens,
        cost_jpy: result.costJpy,
      },
      { onConflict: "asset_id" },
    );
    if (saveError) throw new Error(`観察結果を保存できませんでした: ${saveError.message}`);
    return { tokens: result.tokens, costJpy: result.costJpy, scenes: scenes.length, fps };
  } finally {
    if (uploaded) await gemini.deleteFile(uploaded);
    await rm(dir, { recursive: true, force: true });
  }
}
