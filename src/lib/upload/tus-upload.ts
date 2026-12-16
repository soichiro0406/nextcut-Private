"use client";

import * as tus from "tus-js-client";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Supabase の再開可能アップロードは、1チャンク6MBで固定 */
export const TUS_CHUNK_SIZE = 6 * 1024 * 1024;

/**
 * 再開可能アップロードの送り先。大きいファイルは専用ホスト（xxx.storage.supabase.co）を使う。
 * ローカル開発など supabase.co 以外のURLでは、そのまま /storage/v1 を使う。
 */
export function resumableEndpoint(supabaseUrl: string): string {
  const u = new URL(supabaseUrl);
  const m = u.hostname.match(/^([a-z0-9]+)\.supabase\.co$/);
  if (m) return `https://${m[1]}.storage.supabase.co/storage/v1/upload/resumable`;
  return `${u.origin}/storage/v1/upload/resumable`;
}

export type UploadHandle = { start: () => void; abort: () => Promise<void> };

/**
 * ファイルを Supabase Storage に再開可能な方式（tus）で送る。
 * 通信が切れても自動で再試行し、ページを開き直しても同じファイルなら続きから送る。
 */
export function createResumableUpload(opts: {
  supabase: SupabaseClient;
  supabaseUrl: string;
  bucket: string;
  path: string;
  file: File;
  onProgress: (sent: number, total: number) => void;
  onSuccess: () => void;
  onError: (err: Error) => void;
}): UploadHandle {
  const upload = new tus.Upload(opts.file, {
    endpoint: resumableEndpoint(opts.supabaseUrl),
    retryDelays: [0, 1000, 3000, 5000, 10000, 20000, 30000, 60000],
    chunkSize: TUS_CHUNK_SIZE,
    uploadDataDuringCreation: true,
    removeFingerprintOnSuccess: true,
    headers: { "x-upsert": "true" },
    metadata: {
      bucketName: opts.bucket,
      objectName: opts.path,
      contentType: opts.file.type || "application/octet-stream",
      cacheControl: "3600",
    },
    // 長いアップロードの途中でログインの有効期限が切れないよう、毎回最新のトークンを付ける
    onBeforeRequest: async (req) => {
      const { data } = await opts.supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) req.setHeader("authorization", `Bearer ${token}`);
    },
    onProgress: opts.onProgress,
    onSuccess: () => opts.onSuccess(),
    onError: (err) => opts.onError(err instanceof Error ? err : new Error(String(err))),
  });

  return {
    start: () => {
      upload
        .findPreviousUploads()
        .then((previous) => {
          if (previous.length > 0) upload.resumeFromPreviousUpload(previous[0]);
          upload.start();
        })
        .catch(() => upload.start());
    },
    abort: () => upload.abort(),
  };
}

/** 動画の長さ（秒）をブラウザで読む。読めない形式（HEVC等）や時間切れのときは null */
export function readVideoDuration(file: File, timeoutMs = 5000): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    const done = (v: number | null) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(v);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => done(null);
    video.src = url;
  });
}

/** 同じファイルの組み合わせを見分けるための指紋（ページを開き直したときの再開用） */
export function filesFingerprint(files: File[], platform: string): string {
  return `nextcut:pending:${platform}:` + files.map((f) => `${f.name}|${f.size}|${f.lastModified}`).join("/");
}
