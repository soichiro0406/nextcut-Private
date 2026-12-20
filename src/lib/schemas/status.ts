import { z } from "zod";

/** 動画プロジェクトの状態（事業計画書 第07章「処理の流れ」）。uploading はS1で追加 */
export const PROJECT_STATUSES = [
  "uploading",
  "uploaded",
  "transcribing",
  "analyzing",
  "planning",
  "rendering",
  "draft_ready",
  "diagnosing",
  "diagnosed",
  "exporting",
  "exported",
  "failed",
] as const;
export const ProjectStatus = z.enum(PROJECT_STATUSES);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

export const ASSET_STATUSES = ["uploading", "uploaded", "processing", "ready", "failed"] as const;
export const AssetStatus = z.enum(ASSET_STATUSES);
export type AssetStatus = z.infer<typeof AssetStatus>;

export const JOB_STATUSES = ["queued", "running", "succeeded", "failed"] as const;
export const JobStatus = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof JobStatus>;

/** ジョブの種類。S1: probe_asset、S2: transcribe・analyze・analyze_project、S3: plan・analyze_reference（F16）、S3c: instruct（F17）。以降のスプリントで追加する */
export const JOB_TYPES = [
  "probe_asset",
  "transcribe",
  "analyze",
  "analyze_project",
  "plan",
  "analyze_reference",
  "instruct",
  "render",
  "diagnose",
  "export",
] as const;
export const JobType = z.enum(JOB_TYPES);
export type JobType = z.infer<typeof JobType>;

export const AssetKind = z.enum(["video", "photo", "audio"]);
export type AssetKind = z.infer<typeof AssetKind>;

export const Platform = z.enum(["short", "long"]);
export type Platform = z.infer<typeof Platform>;

export const Orientation = z.enum(["vertical", "horizontal"]);
export type Orientation = z.infer<typeof Orientation>;

/** 素材が処理できなかった理由（画面に出す文言は lib/upload/messages.ts） */
export const AssetErrorCode = z.enum(["unsupported_format", "corrupt", "too_large", "too_long", "processing_failed"]);
export type AssetErrorCode = z.infer<typeof AssetErrorCode>;

/** 画面で使う日本語の状態名 */
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  uploading: "アップロード中",
  uploaded: "取り込み完了",
  transcribing: "文字起こし中",
  analyzing: "映像を分析中",
  planning: "編集を設計中",
  rendering: "プレビューを作成中",
  draft_ready: "下書き完成",
  diagnosing: "診断中",
  diagnosed: "診断完了",
  exporting: "書き出し中",
  exported: "書き出し完了",
  failed: "処理に失敗",
};

export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = {
  uploading: "アップロード中",
  uploaded: "検査待ち",
  processing: "検査・変換中",
  ready: "準備完了",
  failed: "使えません",
};
