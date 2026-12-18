import type { ClipRef, Filler, Retake, TimeRange, TranscriptWord } from "../../src/lib/schemas/analysis";

/** 0.35秒以上の無音をカット候補にする（事業計画書 F03） */
export const SILENCE_MIN_SEC = 0.35;
export const SILENCE_NOISE_DB = -35;

export function silencedetectArgs(input: string): string[] {
  return ["-hide_banner", "-nostats", "-i", input, "-af", `silencedetect=noise=${SILENCE_NOISE_DB}dB:d=${SILENCE_MIN_SEC}`, "-f", "null", "-"];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** ffmpeg の silencedetect の出力（標準エラー）から無音の区間を取り出す */
export function parseSilences(stderr: string, totalSec?: number | null): TimeRange[] {
  const out: TimeRange[] = [];
  let start: number | null = null;
  for (const line of stderr.split("\n")) {
    const s = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (s) start = Math.max(0, Number(s[1]));
    const e = line.match(/silence_end:\s*([\d.]+)/);
    if (e && start !== null) {
      out.push({ start: r2(start), end: r2(Number(e[1])) });
      start = null;
    }
  }
  // 最後まで無音のまま終わった場合
  if (start !== null && totalSec && totalSec - start >= SILENCE_MIN_SEC) out.push({ start: r2(start), end: r2(totalSec) });
  return out;
}

/** 日本語のフィラー（言いよどみ）。「あの人」のような普通の言葉を消さないよう、文節全体が一致するものだけ */
const FILLER_PATTERNS = [
  /^え[ーっ]*と?[ー]*$/,
  /^えっと[ー]*$/,
  /^あ[ー]+$/,
  /^あの[ー]*$/,
  /^その[ー]+$/,
  /^う[ー]*ん[ー]*$/,
  /^ん[ー]+$/,
  /^ま[ー]*あ[ー]*$/,
  /^まー+$/,
  /^なんか[ー]+$/,
];

const stripPunct = (s: string) => s.replace(/[、。,.!?！？…・\s「」『』()（）]/g, "");

export function isFiller(text: string): boolean {
  const t = stripPunct(text).replace(/〜/g, "ー");
  return t.length > 0 && FILLER_PATTERNS.some((p) => p.test(t));
}

export function detectFillers(words: TranscriptWord[]): Filler[] {
  return words.filter((w) => isFiller(w.text)).map((w) => ({ start: w.start, end: w.end, text: w.text }));
}

/** 文節を「文」にまとめる（句点・？・！か、0.6秒以上の間で区切る） */
export function toSentences(words: TranscriptWord[], gapSec = 0.6): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  let cur: { start: number; end: number; text: string } | null = null;
  for (const w of words) {
    if (isFiller(w.text)) continue;
    if (cur && w.start - cur.end >= gapSec) {
      out.push(cur);
      cur = null;
    }
    if (!cur) cur = { start: w.start, end: w.end, text: "" };
    cur.text += w.text;
    cur.end = w.end;
    if (/[。？！?!]$/.test(w.text)) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function bigrams(s: string): Set<string> {
  const t = stripPunct(s);
  const set = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}

/** 2つの文の似ている度合い（文字の2文字組の重なり、0〜1） */
export function similarity(a: string, b: string): number {
  const A = bigrams(a);
  const B = bigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / Math.min(A.size, B.size);
}

export type AssetTranscript = { asset: string; words: TranscriptWord[] };

/**
 * 撮り直しの重複候補を、素材をまたいで探す。
 * 同じことを言い直した文が見つかったら、最後のテイクを残し、前のテイクを消す候補にする。
 * 最終的に使うかどうかは、下書きを作るAI（S3）が映像の観察も見て決める。
 */
export function detectRetakes(transcripts: AssetTranscript[], threshold = 0.6, minChars = 6): Retake[] {
  const sentences: ClipRef[] = transcripts.flatMap((t) =>
    toSentences(t.words)
      .filter((s) => stripPunct(s.text).length >= minChars)
      .map((s) => ({ asset: t.asset, start: s.start, end: s.end, text: s.text })),
  );

  const used = new Set<number>();
  const groups: Retake[] = [];
  for (let i = sentences.length - 1; i >= 0; i--) {
    if (used.has(i)) continue;
    const drops: { ref: ClipRef; sim: number }[] = [];
    for (let j = i - 1; j >= 0; j--) {
      if (used.has(j)) continue;
      const sim = similarity(sentences[i].text, sentences[j].text);
      if (sim >= threshold) {
        drops.push({ ref: sentences[j], sim });
        used.add(j);
      }
    }
    if (drops.length) {
      used.add(i);
      groups.push({
        keep: sentences[i],
        drop: drops.map((d) => d.ref).reverse(),
        similarity: Math.round(Math.min(...drops.map((d) => d.sim)) * 100) / 100,
      });
    }
  }
  return groups.reverse();
}

/** 素材の長さに応じて、AIに見せる映像のコマ数（1秒あたり）を決める。長い動画ほど間引いて費用を抑える */
export function observeFps(durationSec: number): number {
  if (durationSec <= 180) return 1;
  if (durationSec <= 600) return 0.5;
  return 0.2;
}
