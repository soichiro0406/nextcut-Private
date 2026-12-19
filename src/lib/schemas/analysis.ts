import { z } from "zod";

/**
 * スプリント2の分析結果の型。AI（Gemini）の出力もこの型で検証する。
 * 時刻はすべて「その素材の先頭からの秒」。
 */

const Sec = z.number().min(0);

/** 文字起こしの1単位。日本語は単語に区切りにくいため、文節（意味のまとまり）ごと */
export const TranscriptWord = z.object({
  text: z.string(),
  start: Sec,
  end: Sec,
  conf: z.number().min(0).max(1).default(0.9),
});
export type TranscriptWord = z.infer<typeof TranscriptWord>;

/** Gemini に返してもらう文字起こしの形 */
export const TranscriptionOutput = z.object({
  language: z.string().default("ja"),
  words: z.array(TranscriptWord),
});
export type TranscriptionOutput = z.infer<typeof TranscriptionOutput>;

export const TimeRange = z.object({ start: Sec, end: Sec });
export type TimeRange = z.infer<typeof TimeRange>;

export const Filler = TimeRange.extend({ text: z.string() });
export type Filler = z.infer<typeof Filler>;

export const SUBJECTS = ["person", "face", "product", "food", "hands", "screen", "scenery", "text", "other"] as const;

/** Gemini に返してもらう映像の観察（事実だけを書く） */
export const Scene = z.object({
  start: Sec,
  end: Sec,
  description: z.string(),
  subject: z.enum(SUBJECTS),
  /** 見せ場度 0〜1（商品・表情・動きなど、見る人の目を引く度合い） */
  showcase: z.number().min(0).max(1),
  face_visible: z.boolean(),
  brightness: z.enum(["dark", "ok", "bright"]),
  shaky: z.boolean(),
  /** 冒頭に使えそうな、特に強い場面 */
  highlight: z.boolean(),
  /** 主役（顔・商品）の横の位置。0=左端 / 0.5=真ん中 / 1=右端。横長の素材を縦に切り出すときに使う（S3b） */
  focus_x: z.number().min(0).max(1).optional(),
});
export type Scene = z.infer<typeof Scene>;

export const ObservationIssue = TimeRange.extend({
  kind: z.enum(["dark", "shaky", "out_of_focus", "noisy_background", "subject_out_of_frame", "other"]),
  note: z.string(),
});

export const ObservationOutput = z.object({
  summary: z.string(),
  scenes: z.array(Scene),
  issues: z.array(ObservationIssue).default([]),
});
export type ObservationOutput = z.infer<typeof ObservationOutput>;

export const ClipRef = TimeRange.extend({ asset: z.string(), text: z.string() });
export type ClipRef = z.infer<typeof ClipRef>;

/** 撮り直しの重複候補: 最後のテイクを残し、前のテイクを消す候補にする */
export const Retake = z.object({ keep: ClipRef, drop: z.array(ClipRef).min(1), similarity: z.number() });
export type Retake = z.infer<typeof Retake>;
