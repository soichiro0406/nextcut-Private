/**
 * AIを使わずに、S2の分析結果から編集計画JSON（下書き）を作る（F03 の0円版）。
 * - 言いよどみ・撮り直しの前のテイク・無音を除いて、話している区間をつなぐ
 * - 素材の並び順（アップロード順）で並べる。話の流れでの並べ替え・テイク選びは AI 版（worker/plan/ai.ts）で行う
 * - ショートは、見せ場の場面を冒頭に2秒ほど置く
 * - 文字起こしからテロップを作る（1行16字まで）
 * - お手本カード（F16）があれば、無音の詰め具合とテロップの量を寄せる
 * AI 版が失敗したときの予備と、比較の基準を兼ねる。組み立て（assemblePlan）は AI 版と共通。
 */
import type { Filler, Retake, Scene, TimeRange, TranscriptWord } from "../../src/lib/schemas/analysis";
import { CAPTION_MAX_CHARS_PER_LINE, captionMaxChars, type EditPlan } from "../../src/lib/schemas/edit-plan";
import type { ReferenceCard, ReferenceStrength } from "../../src/lib/schemas/reference";
import { isFiller } from "../analysis/cuts";
import { addExpressions } from "./expressions";

export type PlanAsset = {
  id: string;
  kind: string;
  duration: number;
  width: number | null;
  height: number | null;
  rotation: number | null;
};
export type PlanTranscript = { words: TranscriptWord[]; fillers: Filler[] };
export type PlanInput = {
  platform: "short" | "long";
  assets: PlanAsset[]; // 並び順どおり
  transcripts: Record<string, PlanTranscript>;
  scenes: Record<string, Scene[]>;
  retakes: Retake[];
  reference?: { card: ReferenceCard; strength: ReferenceStrength } | null;
  /** タイトル（冒頭に出す）と、メモの1行目（商品名の帯に出す） */
  title?: string | null;
  memo?: string | null;
};
export type PlanOutput = { plan: EditPlan; notes: string[] };

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 無音をどこまで詰めるか（話し始め・終わりに残す余白と、つなげる間の長さ）。
 * 文字起こしの時刻は少しずれるので、余白が短いと語頭・語尾が欠けて「切った感」が出る。
 * 余白は多めに残し、息つぎ程度の短い間は切らずにつなげたままにする（2026-12-21 本人の指摘で調整）。
 */
export const TRIM = {
  tight: { pad: 0.14, joinGap: 0.6 },
  normal: { pad: 0.22, joinGap: 0.9 },
  loose: { pad: 0.32, joinGap: 1.3 },
} as const;

export type Seg = { asset: string; in: number; out: number; words: TranscriptWord[]; hook?: boolean; label?: string };

function isLandscape(a: PlanAsset): boolean {
  if (!a.width || !a.height) return false;
  const rotated = a.rotation === 90 || a.rotation === 270 || a.rotation === -90;
  return rotated ? a.height > a.width : a.width > a.height;
}

/** クリップの区間で、主役（顔・商品）がいる横位置の平均（重なった長さで重み付け）。分からなければ真ん中 */
export function focusX(scenes: Scene[], start: number, end: number): number {
  let sum = 0;
  let weight = 0;
  for (const sc of scenes) {
    if (sc.focus_x === undefined) continue;
    const overlap = Math.min(end, sc.end) - Math.max(start, sc.start);
    if (overlap <= 0) continue;
    sum += sc.focus_x * overlap;
    weight += overlap;
  }
  return weight ? Math.round((sum / weight) * 100) / 100 : 0.5;
}

const inside = (t: number, ranges: TimeRange[]) => ranges.some((x) => t >= x.start && t <= x.end);

/** 1つの素材の、話している区間（言いよどみ・撮り直しの前のテイクを除く） */
export function speechSegments(asset: PlanAsset, t: PlanTranscript, drops: TimeRange[], trim: { pad: number; joinGap: number }): Seg[] {
  const cut = [...drops, ...t.fillers];
  const kept = t.words.filter((w) => !isFiller(w.text) && !inside((w.start + w.end) / 2, cut) && w.end > w.start);
  const segs: Seg[] = [];
  for (const w of kept) {
    const last = segs.at(-1);
    // 間が短く、その間に消す区間がなければつなげる
    if (last && w.start - last.words.at(-1)!.end < trim.joinGap && !cut.some((c) => c.start >= last.out - 0.01 && c.end <= w.start + 0.01)) {
      last.words.push(w);
      last.out = w.end;
    } else segs.push({ asset: asset.id, in: w.start, out: w.end, words: [w] });
  }
  return segs.map((s) => ({ ...s, in: r2(Math.max(0, s.in - trim.pad)), out: r2(Math.min(asset.duration, s.out + trim.pad)) }));
}

/** 話していない素材（音声なし・文字起こし失敗）は、見せ場の場面を使う */
function visualSegments(asset: PlanAsset, scenes: Scene[]): Seg[] {
  const good = scenes.filter((s) => s.showcase >= 0.5 && s.end > s.start).sort((a, b) => a.start - b.start);
  if (!good.length) return [{ asset: asset.id, in: 0, out: r2(Math.min(asset.duration, 4)), words: [] }];
  return good.map((s) => ({ asset: asset.id, in: r2(s.start), out: r2(Math.min(s.end, s.start + 4, asset.duration)), words: [] }));
}

/** テロップ用に、1行16字までのかたまりに分ける。文の終わりでも区切る */
export function captionChunks(words: { text: string; start: number; end: number }[], max = CAPTION_MAX_CHARS_PER_LINE) {
  const out: { text: string; start: number; end: number }[] = [];
  let cur: { text: string; start: number; end: number } | null = null;
  const push = () => {
    if (cur && cur.text.trim()) out.push({ ...cur, text: cur.text.replace(/[。、]+$/u, "") || cur.text });
    cur = null;
  };
  for (const word of words) {
    let w = word;
    let text = w.text.trim();
    if (!text) continue;
    // 1語が長すぎるときは時間を按分して分ける
    while ([...text].length > max) {
      push();
      const head = [...text].slice(0, max).join("");
      const ratio = max / [...text].length;
      const mid = w.start + (w.end - w.start) * ratio;
      out.push({ text: head, start: w.start, end: mid });
      text = [...text].slice(max).join("");
      w = { ...w, start: mid };
    }
    if (cur && [...(cur.text + text)].length > max) push();
    if (!cur) cur = { text: "", start: w.start, end: w.end };
    cur.text += text;
    cur.end = w.end;
    if (/[。？！?!]$/u.test(text)) push();
  }
  push();
  return out.filter((c) => c.text.length > 0);
}

/** 下書きの材料: 素材をまたいだ「話している区間」の候補と、組み立てに使う設定 */
export type PlanContext = {
  input: PlanInput;
  notes: string[];
  ref: ReferenceCard | null;
  density: "full" | "key_points" | "minimal";
  captionPos: "top" | "center" | "bottom";
  vertical: boolean;
  canvas: EditPlan["canvas"];
  videos: PlanAsset[];
  segs: Seg[];
};

export function preparePlan(input: PlanInput): PlanContext {
  const notes: string[] = [];
  const ref = input.reference && input.reference.strength !== "self" ? input.reference.card : null;
  const trim = TRIM[ref?.pacing.silence_trim ?? "normal"];
  const density = ref?.captions.density ?? "full";
  const captionPos = ref?.captions.position === "top" ? "top" : ref?.captions.position === "center" ? "center" : "bottom";
  if (input.reference?.strength === "self") notes.push("寄せ具合が「自分寄り」のため、お手本は冒頭の作り方だけ参考にしました");
  else if (ref) notes.push(`お手本に合わせて、間の詰め方を「${{ tight: "強め", normal: "ふつう", loose: "ゆったり" }[ref.pacing.silence_trim]}」、テロップを「${{ full: "ほぼ全文", key_points: "要点だけ", minimal: "最小限" }[density]}」にしました`);

  const vertical = input.platform === "short";
  const canvas = vertical ? { w: 1080, h: 1920, fps: 30 } : { w: 1920, h: 1080, fps: 30 };

  // 撮り直しの前のテイク（消す区間）を素材ごとに
  const drops: Record<string, TimeRange[]> = {};
  for (const rt of input.retakes) for (const d of rt.drop) (drops[d.asset] ??= []).push({ start: d.start, end: d.end });
  const droppedTakes = input.retakes.reduce((s, r) => s + r.drop.length, 0);
  if (droppedTakes) notes.push(`撮り直しの重複を${droppedTakes}か所カットし、最後のテイクを残しました`);

  const videos = input.assets.filter((a) => a.kind === "video" && a.duration > 0);
  const skipped = input.assets.length - videos.length;
  if (skipped) notes.push(`写真・音声だけの素材（${skipped}件）は、まだ下書きに入れていません`);

  let segs: Seg[] = [];
  let fillerCount = 0;
  for (const a of videos) {
    const t = input.transcripts[a.id];
    if (t && t.words.length) {
      fillerCount += t.fillers.length;
      segs.push(...speechSegments(a, t, drops[a.id] ?? [], trim));
    } else segs.push(...visualSegments(a, input.scenes[a.id] ?? []));
  }
  segs = segs.filter((s) => s.out - s.in >= 0.2);
  if (fillerCount) notes.push(`言いよどみ（えー・あの 等）を${fillerCount}か所カットしました`);
  return { input, notes, ref, density, captionPos, vertical, canvas, videos, segs };
}

/** ショートは、最も強い見せ場を冒頭に（2秒前後）置いた区間を返す */
export function hookSegment(ctx: PlanContext): Seg | null {
  const { input, videos, ref } = ctx;
  const best = videos
    .flatMap((a) => (input.scenes[a.id] ?? []).filter((s) => s.highlight).map((s) => ({ a, s })))
    .sort((x, y) => y.s.showcase - x.s.showcase)[0];
  if (!best) return null;
  const len = Math.min(ref?.hook.seconds ? Math.max(1.2, Math.min(ref.hook.seconds, 3)) : 2, best.s.end - best.s.start);
  if (len < 0.8) return null;
  return { asset: best.a.id, in: r2(best.s.start), out: r2(best.s.start + len), words: [], hook: true, label: best.s.description.slice(0, 20) };
}

export function buildRulePlan(input: PlanInput): PlanOutput {
  const ctx = preparePlan(input);
  const segs = [...ctx.segs];
  if (ctx.vertical && segs.length) {
    const h = hookSegment(ctx);
    if (h) {
      segs.unshift(h);
      ctx.notes.push(`見せ場「${h.label}」を冒頭に置きました`);
    }
  }
  return assemblePlan(ctx, segs);
}

/** 並べた区間から、クリップ・テロップ・表現を入れた編集計画JSONを組み立てる（ルール版・AI版で共通） */
export function assemblePlan(ctx: PlanContext, segs: Seg[]): PlanOutput {
  const { input, notes, ref, density, captionPos, vertical, canvas, videos } = ctx;

  if (!segs.length) throw new Error("下書きに使える区間が見つかりませんでした");

  // クリップとテロップを、編集後の時間に置き直す
  const clips: EditPlan["clips"] = [];
  const captions: EditPlan["captions"] = [];
  let t0 = 0;
  segs.forEach((s, i) => {
    const asset = videos.find((a) => a.id === s.asset)!;
    clips.push({
      id: `c${i + 1}`,
      asset: s.asset,
      in: s.in,
      out: s.out,
      crop: vertical && isLandscape(asset) ? { mode: "face", zoom: 1, x: focusX(input.scenes[s.asset] ?? [], s.in, s.out) } : undefined,
    });
    if (density !== "minimal" || t0 < 3) {
      const mapped = s.words
        .filter((w) => w.end > s.in && w.start < s.out)
        .map((w) => ({ text: w.text, start: t0 + Math.max(0, w.start - s.in), end: t0 + Math.min(s.out, w.end) - s.in }));
      let chunks = captionChunks(mapped, captionMaxChars(canvas));
      if (density === "key_points") chunks = chunks.filter((_, k) => k === 0);
      for (const c of chunks) captions.push({ id: "", start: c.start, end: c.end, text: c.text, style: density === "key_points" ? "emphasis" : "normal", pos: captionPos });
    }
    t0 += s.out - s.in;
  });

  // テロップの重なりをなくし、短すぎるものは次の直前まで延ばす
  const total = r2(t0);
  captions.sort((a, b) => a.start - b.start);
  captions.forEach((c, k) => {
    const next = captions[k + 1];
    c.id = `t${k + 1}`;
    c.start = r2(c.start);
    let end = Math.max(c.end, c.start + 0.6);
    if (next) end = Math.min(end, next.start);
    c.end = r2(Math.min(end, total));
  });
  const validCaptions = captions.filter((c) => c.end - c.start >= 0.1);

  if (vertical && total > 180) notes.push(`長さが${Math.round(total)}秒あり、ショートの上限（3分）を超えています。後で短くする提案を出します`);

  const plan: EditPlan = {
    version: 1,
    canvas,
    clips,
    captions: validCaptions,
    effects: [],
    overlays: [],
    look: { caption_template: "pop", color: "natural", accent: "#facc15" },
    audio: { bgm: null, bgm_gain: -18, ducking: true, sfx: [] },
    meta: { target_sec: total },
  };
  const expressed = addExpressions(plan, {
    platform: input.platform,
    card: ref,
    hookClipId: segs[0]?.hook ? "c1" : null,
    title: input.title,
    memo: input.memo,
    scenes: input.scenes,
  });
  return { plan: expressed.plan, notes: [...notes, ...expressed.notes] };
}
