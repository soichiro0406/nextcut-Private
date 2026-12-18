import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Part } from "@google/genai";
import { TranscriptionOutput, type TranscriptWord } from "../../src/lib/schemas/analysis";
import { generateJson, MODELS, type GeminiLike } from "../ai/gateway";
import { TRANSCRIBE_SYSTEM, transcribeUserText } from "../ai/prompts";
import { detectFillers, parseSilences, silencedetectArgs } from "../analysis/cuts";
import { downloadToFile } from "../storage";

const exec = promisify(execFile);

/** これより小さい音声はそのまま送り、大きいものはファイルとしてアップロードしてから渡す */
const INLINE_MAX_BYTES = 15 * 1024 * 1024;

export async function detectSilences(audioFile: string, durationSec: number | null) {
  // silencedetect の結果は標準エラーに出る
  const { stderr } = await exec("ffmpeg", silencedetectArgs(audioFile), { maxBuffer: 20 * 1024 * 1024 });
  return parseSilences(stderr, durationSec);
}

/** AIが付けた時刻を素材の長さの中に収め、順番を整える */
export function normalizeWords(words: TranscriptWord[], durationSec: number | null): TranscriptWord[] {
  const max = durationSec ?? Infinity;
  return words
    .filter((w) => w.text.trim().length > 0)
    .map((w) => {
      const start = Math.min(Math.max(0, w.start), max);
      const end = Math.min(Math.max(start, w.end), max);
      return { ...w, start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 };
    })
    .sort((a, b) => a.start - b.start);
}

/**
 * transcribe ジョブ（F03の前半）: 音声を文字にし、無音と言いよどみをカット候補として記録する。
 */
export async function transcribe(admin: SupabaseClient, gemini: GeminiLike, assetId: string) {
  const { data: asset, error } = await admin
    .from("assets")
    .select("id, project_id, user_id, audio_path, duration, projects(memo)")
    .eq("id", assetId)
    .single();
  if (error || !asset) throw new Error(`素材が見つかりません: ${error?.message}`);
  if (!asset.audio_path) throw new Error("文字起こし用の音声がありません");
  const memo = (asset.projects as unknown as { memo: string | null } | null)?.memo ?? null;
  const duration = asset.duration === null ? null : Number(asset.duration);

  const dir = await mkdtemp(join(tmpdir(), "nextcut-tr-"));
  try {
    const audio = join(dir, "audio.m4a");
    await downloadToFile(admin, asset.audio_path, audio);

    const silences = await detectSilences(audio, duration);

    let audioPart: Part;
    let uploaded: string | null = null;
    if ((await stat(audio)).size <= INLINE_MAX_BYTES) {
      audioPart = { inlineData: { mimeType: "audio/mp4", data: (await readFile(audio)).toString("base64") } };
    } else {
      const f = await gemini.uploadFile(audio, "audio/mp4");
      uploaded = f.name;
      audioPart = { fileData: { fileUri: f.uri, mimeType: f.mimeType } };
    }

    try {
      const result = await generateJson(gemini, {
        model: MODELS.transcribe(),
        system: TRANSCRIBE_SYSTEM,
        parts: [audioPart, { text: transcribeUserText(memo) }],
        schema: TranscriptionOutput,
      });
      const words = normalizeWords(result.data.words, duration);
      const fillers = detectFillers(words);

      const { error: saveError } = await admin.from("transcripts").upsert(
        {
          asset_id: asset.id,
          project_id: asset.project_id,
          user_id: asset.user_id,
          language: result.data.language,
          text: words.map((w) => w.text).join(""),
          words,
          silences,
          fillers,
          model: result.model,
          tokens: result.tokens,
          cost_jpy: result.costJpy,
        },
        { onConflict: "asset_id" },
      );
      if (saveError) throw new Error(`文字起こしを保存できませんでした: ${saveError.message}`);
      return { tokens: result.tokens, costJpy: result.costJpy, words: words.length, silences: silences.length, fillers: fillers.length };
    } finally {
      if (uploaded) await gemini.deleteFile(uploaded);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
