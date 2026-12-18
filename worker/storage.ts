import { createReadStream, createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ASSET_BUCKET } from "../src/lib/upload/rules";
import { PermanentAssetError } from "./probe";

/** Storage のファイルを、メモリに載せずにディスクへ直接保存する（2GBの素材でも落ちないように） */
export async function downloadToFile(admin: SupabaseClient, path: string, dest: string) {
  const { data, error } = await admin.storage.from(ASSET_BUCKET).createSignedUrl(path, 3600);
  if (error || !data) throw new Error(`素材のURLを発行できませんでした: ${error?.message}`);
  const res = await fetch(data.signedUrl);
  if (res.status === 404 || res.status === 400) throw new PermanentAssetError("corrupt", "保存先にファイルがありません");
  if (!res.ok || !res.body) throw new Error(`素材をダウンロードできませんでした: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), createWriteStream(dest));
}

/** ファイルを Storage に保存する。大きなファイルもメモリに載せずストリームで送る */
export async function uploadFromFile(admin: SupabaseClient, path: string, file: string, contentType: string) {
  const { error } = await admin.storage
    .from(ASSET_BUCKET)
    .upload(path, createReadStream(file), { contentType, upsert: true, duplex: "half" });
  if (error) throw new Error(`ファイルを保存できませんでした: ${error.message}`);
}
