import type { AssetErrorCode } from "../schemas/status";

/** 素材のエラーを、利用者に見せる文言にする（事業計画書 第08章の例外対応） */
export const ASSET_ERROR_MESSAGE: Record<AssetErrorCode, string> = {
  unsupported_format: "この形式は読み込めませんでした。MP4（H.264）に変換してから、もう一度アップロードしてください。",
  corrupt: "ファイルが壊れているため、この素材を除いて続けます。",
  too_large: "ファイルが大きすぎます。1ファイルの上限以下にしてください。",
  too_long: "長さが上限を超えています。使う範囲を切り出すか、長尺を選んでください。",
  processing_failed: "取り込みに失敗しました。時間をおいて、もう一度お試しください。",
};
