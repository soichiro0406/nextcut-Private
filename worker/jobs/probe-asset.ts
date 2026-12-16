import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AssetKind } from "../../src/lib/schemas/status";
import { ASSET_BUCKET, derivedStoragePath, extensionOf } from "../../src/lib/upload/rules";
import { audioArgs, PermanentAssetError, previewPhotoArgs, previewVideoArgs, probeFile, runFfmpeg } from "../probe";

type AssetRow = { id: string; project_id: string; kind: AssetKind; path: string; original_name: string };

async function download(admin: SupabaseClient, path: string, dest: string) {
  const { data, error } = await admin.storage.from(ASSET_BUCKET).createSignedUrl(path, 3600);
  if (error || !data) throw new Error(`素材のURLを発行できませんでした: ${error?.message}`);
  const res = await fetch(data.signedUrl);
  if (res.status === 404 || res.status === 400) throw new PermanentAssetError("corrupt", "保存先にファイルがありません");
  if (!res.ok || !res.body) throw new Error(`素材をダウンロードできませんでした: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), createWriteStream(dest));
}

async function upload(admin: SupabaseClient, path: string, file: string, contentType: string) {
  const body = await readFile(file);
  const { error } = await admin.storage.from(ASSET_BUCKET).upload(path, body, { contentType, upsert: true });
  if (error) throw new Error(`プレビュー用素材を保存できませんでした: ${error.message}`);
}

/**
 * probe_asset ジョブ（F02）: 素材を ffprobe で検査し、720pのプレビュー用素材と文字起こし用の音声を作る。
 */
export async function probeAsset(admin: SupabaseClient, assetId: string) {
  const { data: asset, error } = await admin
    .from("assets")
    .select("id, project_id, kind, path, original_name")
    .eq("id", assetId)
    .single<AssetRow>();
  if (error || !asset) throw new PermanentAssetError("processing_failed", "素材が見つかりません");

  await admin.from("assets").update({ status: "processing" }).eq("id", asset.id);

  const dir = await mkdtemp(join(tmpdir(), "nextcut-"));
  try {
    const input = join(dir, `original.${extensionOf(asset.original_name) || "bin"}`);
    await download(admin, asset.path, input);

    const info = await probeFile(input, asset.kind);
    const update: Record<string, unknown> = {
      status: "ready",
      duration: info.duration,
      width: info.width,
      height: info.height,
      fps: info.fps,
      video_codec: info.videoCodec,
      has_audio: info.hasAudio,
      rotation: info.rotation,
      error_code: null,
      error_message: null,
    };

    if (asset.kind === "video") {
      const preview = join(dir, "preview.mp4");
      await runFfmpeg(previewVideoArgs(input, preview, info.hasAudio));
      const previewPath = derivedStoragePath(asset.path, "preview.mp4");
      await upload(admin, previewPath, preview, "video/mp4");
      update.preview_path = previewPath;

      // 音声がない素材は、テロップと音楽中心の編集モードで作る（S2以降で has_audio=false を見て切り替える）
      if (info.hasAudio) {
        const audio = join(dir, "audio.m4a");
        await runFfmpeg(audioArgs(input, audio));
        const audioPath = derivedStoragePath(asset.path, "audio.m4a");
        await upload(admin, audioPath, audio, "audio/mp4");
        update.audio_path = audioPath;
      }
    } else if (asset.kind === "photo") {
      const preview = join(dir, "preview.jpg");
      try {
        await runFfmpeg(previewPhotoArgs(input, preview));
      } catch {
        throw new PermanentAssetError("unsupported_format", "この写真の形式は変換できませんでした");
      }
      const previewPath = derivedStoragePath(asset.path, "preview.jpg");
      await upload(admin, previewPath, preview, "image/jpeg");
      update.preview_path = previewPath;
    }

    const { error: updateError } = await admin.from("assets").update(update).eq("id", asset.id);
    if (updateError) throw new Error(`検査結果を保存できませんでした: ${updateError.message}`);

    return { projectId: asset.project_id, info };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * プロジェクトのすべての素材が「準備完了」か「使えない」になったら、プロジェクトを uploaded にする。
 * 壊れた素材は除外し、1つでも使える素材があれば続行する（F02の例外対応）。
 */
export async function finalizeProjectIfSettled(admin: SupabaseClient, projectId: string) {
  const { data: assets } = await admin.from("assets").select("status").eq("project_id", projectId);
  if (!assets?.length) return;
  if (assets.some((a) => !["ready", "failed"].includes(a.status))) return;
  const anyReady = assets.some((a) => a.status === "ready");
  await admin
    .from("projects")
    .update({ status: anyReady ? "uploaded" : "failed" })
    .eq("id", projectId)
    .eq("status", "uploading");
  // TODO(S2): ここで transcribe ジョブを登録し、下書き作成へ進める
}
