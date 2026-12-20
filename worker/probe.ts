import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AssetErrorCode, AssetKind } from "../src/lib/schemas/status";

const exec = promisify(execFile);

/** 処理し直しても結果が変わらない失敗（再試行しない） */
export class PermanentAssetError extends Error {
  constructor(
    public code: AssetErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PermanentAssetError";
  }
}

export type ProbeInfo = {
  duration: number | null;
  width: number;
  height: number;
  fps: number | null;
  videoCodec: string | null;
  hasAudio: boolean;
  rotation: number;
};

type FfprobeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  tags?: Record<string, string>;
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number };
};
type FfprobeOutput = { streams?: FfprobeStream[]; format?: { duration?: string; format_name?: string } };

function parseRate(rate?: string): number | null {
  if (!rate) return null;
  const [n, d] = rate.split("/").map(Number);
  if (!n || !d) return null;
  return Math.round((n / d) * 100) / 100;
}

function parseRotation(s: FfprobeStream): number {
  const side = s.side_data_list?.find((x) => typeof x.rotation === "number")?.rotation;
  const raw = side ?? (s.tags?.rotate !== undefined ? Number(s.tags.rotate) : 0);
  const r = ((Math.round(raw) % 360) + 360) % 360;
  return Number.isFinite(r) ? r : 0;
}

/**
 * ffprobe の出力（JSON）から必要な情報を取り出す。
 * 縦向きに撮った動画（回転情報 90°/270°）は、表示上の幅・高さに入れ替える。
 */
export function parseProbe(json: FfprobeOutput, kind: AssetKind): ProbeInfo {
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic) ?? streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");

  if (kind === "video" || kind === "photo") {
    if (!video || !video.width || !video.height) {
      throw new PermanentAssetError("unsupported_format", "映像が見つかりません");
    }
  }

  const rotation = video ? parseRotation(video) : 0;
  const swap = rotation === 90 || rotation === 270;
  const width = video?.width ?? 0;
  const height = video?.height ?? 0;
  const durationRaw = Number(json.format?.duration);

  return {
    duration: kind === "photo" || !Number.isFinite(durationRaw) ? null : Math.round(durationRaw * 100) / 100,
    width: swap ? height : width,
    height: swap ? width : height,
    fps: kind === "photo" ? null : parseRate(video?.avg_frame_rate) ?? parseRate(video?.r_frame_rate),
    videoCodec: video?.codec_name ?? null,
    hasAudio: Boolean(audio),
    rotation,
  };
}

/** ffprobe を実行して情報を読む。読めないファイルは「壊れている」として扱う */
export async function probeFile(file: string, kind: AssetKind): Promise<ProbeInfo> {
  let stdout: string;
  try {
    ({ stdout } = await exec("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], {
      maxBuffer: 10 * 1024 * 1024,
    }));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new PermanentAssetError("corrupt", `ffprobeで読めませんでした: ${msg.slice(0, 300)}`);
  }
  const info = parseProbe(JSON.parse(stdout) as FfprobeOutput, kind);
  if (kind === "video" && (!info.duration || info.duration <= 0)) {
    throw new PermanentAssetError("corrupt", "動画の長さを読めませんでした");
  }
  return info;
}

/** 短い辺を最大720pxにする（拡大はしない）。ffmpeg は回転情報を自動で反映する */
export const SCALE_720 = "scale=w='if(gt(iw,ih),-2,min(720,iw))':h='if(gt(iw,ih),min(720,ih),-2)'";

/**
 * 声を聞きやすくする音の処理（S3b）: 低い雑音を切り、ノイズを減らし、音量をそろえる（-14 LUFS）。
 * プレビュー（下書きの再生）にかけ、書き出し（S6）でも同じものを使う。
 */
export const VOICE_CLEAN_FILTER = "highpass=f=80,afftdn=nf=-25,loudnorm=I=-14:TP=-1.5:LRA=11";

export function previewVideoArgs(input: string, output: string, hasAudio: boolean): string[] {
  return [
    "-y", "-v", "error", "-i", input,
    "-map", "0:v:0", ...(hasAudio ? ["-map", "0:a:0"] : []),
    "-vf", `${SCALE_720},format=yuv420p`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "28",
    ...(hasAudio ? ["-af", VOICE_CLEAN_FILTER, "-ar", "48000", "-c:a", "aac", "-b:a", "128k"] : ["-an"]),
    "-movflags", "+faststart",
    output,
  ];
}

/** 文字起こし用の音声（モノラル16kHz・AAC） */
export function audioArgs(input: string, output: string): string[] {
  return ["-y", "-v", "error", "-i", input, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "aac", "-b:a", "64k", output];
}

export function previewPhotoArgs(input: string, output: string): string[] {
  return ["-y", "-v", "error", "-i", input, "-vf", SCALE_720, "-frames:v", "1", "-q:v", "3", output];
}

export async function runFfmpeg(args: string[]): Promise<void> {
  try {
    await exec("ffmpeg", args, { maxBuffer: 10 * 1024 * 1024 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`ffmpegの処理に失敗しました: ${msg.slice(0, 500)}`);
  }
}
