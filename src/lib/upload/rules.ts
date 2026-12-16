import type { AssetKind, Platform } from "../schemas/status";

/**
 * 素材アップロードのルール（事業計画書 F02）。
 * 端末側の事前チェックとサーバー側の検査の両方で使う。
 */

export const VIDEO_EXTENSIONS = ["mp4", "mov", "m4v"] as const;
export const PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "heic", "heif"] as const;

const VIDEO_MIMES = ["video/mp4", "video/quicktime", "video/x-m4v"];
const PHOTO_MIMES = ["image/jpeg", "image/png", "image/heic", "image/heif"];

/** 1クリップの上限（2GB）。Supabase の無料プランは1ファイル50MBまでなので、環境変数で下げられる */
export const DEFAULT_MAX_CLIP_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_PHOTOS = 30;

/** 合計の長さの上限（秒）。ショート3分・長尺30分 */
export const MAX_TOTAL_SECONDS: Record<Platform, number> = { short: 3 * 60, long: 30 * 60 };

export function maxClipBytes(): number {
  const mb = Number(process.env.NEXT_PUBLIC_MAX_CLIP_MB);
  return Number.isFinite(mb) && mb > 0 ? Math.floor(mb * 1024 * 1024) : DEFAULT_MAX_CLIP_BYTES;
}

export function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

/** ファイル名とMIMEから素材の種類を判定する。対応外なら null */
export function detectKind(name: string, mime: string): AssetKind | null {
  const ext = extensionOf(name);
  const m = mime.toLowerCase();
  if (VIDEO_MIMES.includes(m) || (VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return "video";
  // iPhone の HEIC は MIME が空のことがあるため拡張子も見る
  if (PHOTO_MIMES.includes(m) || (PHOTO_EXTENSIONS as readonly string[]).includes(ext)) return "photo";
  return null;
}

export type PrecheckFile = { name: string; mime: string; size: number; durationSec?: number | null };

export type PrecheckIssue = { file?: string; code: "unsupported_format" | "too_large" | "too_many_photos" | "too_long" | "empty"; message: string };

export type PrecheckResult = { ok: boolean; issues: PrecheckIssue[]; totalSeconds: number; kinds: (AssetKind | null)[] };

function fmtBytes(n: number): string {
  if (n >= 1024 ** 3) return `${Math.round((n / 1024 ** 3) * 10) / 10}GB`;
  return `${Math.round(n / 1024 ** 2)}MB`;
}

function fmtSeconds(s: number): string {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0 ? `${m}分${r > 0 ? `${r}秒` : ""}` : `${r}秒`;
}

/**
 * 端末側の事前チェック。長さが分からない動画（HEVCをブラウザが読めない等）は通し、サーバーの検査に任せる。
 */
export function precheck(files: PrecheckFile[], platform: Platform, maxBytes = maxClipBytes()): PrecheckResult {
  const issues: PrecheckIssue[] = [];
  if (files.length === 0) issues.push({ code: "empty", message: "素材を1つ以上選んでください" });

  const kinds = files.map((f) => detectKind(f.name, f.mime));
  let totalSeconds = 0;
  let photos = 0;

  files.forEach((f, i) => {
    const kind = kinds[i];
    if (!kind) {
      issues.push({
        file: f.name,
        code: "unsupported_format",
        message: `${f.name}: この形式（${extensionOf(f.name) || "不明"}）には対応していません。動画はMP4・MOV、写真はJPG・PNG・HEICに変換してください`,
      });
      return;
    }
    if (f.size > maxBytes) {
      issues.push({ file: f.name, code: "too_large", message: `${f.name}: ${fmtBytes(f.size)}あります。1ファイル${fmtBytes(maxBytes)}までです` });
    }
    if (kind === "photo") photos++;
    if (kind === "video" && f.durationSec) totalSeconds += f.durationSec;
  });

  if (photos > MAX_PHOTOS) {
    issues.push({ code: "too_many_photos", message: `写真は${MAX_PHOTOS}枚までです（${photos}枚選ばれています）` });
  }

  const limit = MAX_TOTAL_SECONDS[platform];
  if (totalSeconds > limit) {
    issues.push({
      code: "too_long",
      message: `動画の合計が${fmtSeconds(totalSeconds)}あります。${platform === "short" ? "ショート" : "長尺"}は合計${fmtSeconds(limit)}までです。使う範囲を切り出すか、長尺を選んでください`,
    });
  }

  return { ok: issues.length === 0, issues, totalSeconds: Math.round(totalSeconds * 100) / 100, kinds };
}

/** Storage 上のパス。先頭フォルダを user_id にすることで、Storage の権限設定が本人だけに絞られる */
export function assetStoragePath(userId: string, projectId: string, assetId: string, fileName: string): string {
  const ext = extensionOf(fileName).replace(/[^a-z0-9]/g, "") || "bin";
  return `${userId}/${projectId}/${assetId}/original.${ext}`;
}

export function derivedStoragePath(originalPath: string, file: "preview.mp4" | "audio.m4a" | "preview.jpg"): string {
  return originalPath.replace(/[^/]+$/, file);
}

export const ASSET_BUCKET = "assets";
