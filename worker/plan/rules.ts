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
/** silences: ffmpeg で実際の音声から測った無音の区間。あればカット位置をここに合わせる */
export type PlanTranscript = { words: TranscriptWord[]; fillers: Filler[]; silences?: TimeRange[] };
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

/**
 * 実際の音声で「声が出ているかたまり」を求める（無音の区間の間）。
 * 文字起こしの時刻はAIの推定で0.5秒以上ずれることがあり、それだけで切ると語頭・語尾が欠ける。
 * 無音は ffmpeg が音の大きさから測るので正確。カットは必ず無音の中に置く（2026-12-21 本人の指摘「つなぎ目がおかしい」への根本対策）。
 */
export function speechIslands(silences: TimeRange[], duration: number): TimeRange[] {
  const sorted = [...silences].filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  const out: TimeRange[] = [];
  let cur = 0;
  for (const s of sorted) {
    if (s.start - cur >= 0.08) out.push({ start: r2(cur), end: r2(Math.min(s.start, duration)) });
    cur = Math.max(cur, s.end);
  }
  if (duration - cur >= 0.08) out.push({ start: r2(cur), end: r2(duration) });
  return out;
}

const overlapLen = (a: TimeRange, b: TimeRange) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/** カットの位置を、両どなりの無音の真ん中より外に出さない（隣の声を拾わない）範囲で余白を付ける */
function padIsland(islands: TimeRange[], first: number, last: number, pad: number, duration: number) {
  const prevEnd = first > 0 ? islands[first - 1].end : 0;
  const nextStart = last < islands.length - 1 ? islands[last + 1].start : duration;
  const a = islands[first];
  const b = islands[last];
  const lo = first > 0 ? (prevEnd + a.start) / 2 : 0;
  const hi = last < islands.length - 1 ? (b.end + nextStart) / 2 : duration;
  return { in: r2(Math.max(lo, a.start - pad)), out: r2(Math.min(hi, b.end + pad)) };
}

/**
 * 1つの素材の、話している区間（言いよどみ・撮り直しの前のテイクを除く）。
 * 無音の記録があれば、声のかたまり単位で残す・消すを決め、カットは無音の中だけに置く。
 * 言いよどみが話の途中に続けて入っている（間がない）ときは、切ると不自然になるので残す。
 */
export function speechSegments(asset: PlanAsset, t: PlanTranscript, drops: TimeRange[], trim: { pad: number; joinGap: number }): Seg[] {
  if (!t.silences || !t.silences.length) return wordSegments(asset, t, drops, trim);
  const islands = speechIslands(t.silences, asset.duration);
  if (!islands.length) return [];
  // 文節を、いちばん重なる声のかたまりに割り当てる（重ならなければ一番近いもの）
  const words: TranscriptWord[][] = islands.map(() => []);
  for (const w of t.words) {
    if (!(w.end > w.start) || !w.text.trim()) continue;
    let best = 0;
    let score = -Infinity;
    islands.forEach((isl, i) => {
      const ov = overlapLen(isl, w);
      const sc = ov > 0 ? ov : -Math.min(Math.abs(isl.start - w.end), Math.abs(w.start - isl.end));
      if (sc > score) {
        score = sc;
        best = i;
      }
    });
    words[best].push(w);
  }
  const keep = islands.map((isl, i) => {
    const content = words[i].filter((w) => !isFiller(w.text));
    if (!content.length) return false; // 言いよどみだけ・物音だけ
    const dropped = drops.reduce((s, d) => s + overlapLen(isl, d), 0);
    return dropped < (isl.end - isl.start) * 0.5; // 半分以上が撮り直しの前のテイクなら消す
  });

  const segs: Seg[] = [];
  let i = 0;
  while (i < islands.length) {
    if (!keep[i]) {
      i++;
      continue;
    }
    let j = i;
    // 次のかたまりも残し、間が短ければ切らずにつなげたままにする
    while (j + 1 < islands.length && keep[j + 1] && islands[j + 1].start - islands[j].end < trim.joinGap) j++;
    const { in: a, out: b } = padIsland(islands, i, j, trim.pad, asset.duration);
    const ws = words.slice(i, j + 1).flat().filter((w) => !isFiller(w.text));
    segs.push({ asset: asset.id, in: a, out: b, words: ws });
    i = j + 1;
  }
  return segs;
}

/** 区間を、声のかたまりの切れ目（無音）に合わせる。話の途中で切れてしまうなら null */
export function snapToSpeech(seg: Seg, silences: TimeRange[] | undefined, duration: number, pad: number, maxLen = 4.5): Seg | null {
  if (!silences || !silences.length) return seg;
  const islands = speechIslands(silences, duration);
  // 見せ場の始まりを含む（または1.5秒以内に始まる）声のかたまり
  const k = islands.findIndex((x) => x.end > seg.in && x.start <= seg.in + 1.5);
  if (k < 0) return seg.out - seg.in >= 0.8 ? seg : null; // 声がない場面（映像だけ）はそのまま使う
  let last = k;
  while (last + 1 < islands.length && islands[last + 1].start - islands[last].end < 0.35 && islands[last + 1].end - islands[k].start <= maxLen) last++;
  if (islands[last].end - islands[k].start > maxLen) return null;
  const { in: a, out: b } = padIsland(islands, k, last, pad, duration);
  if (b - a < 0.8) return null;
  return { ...seg, in: a, out: b };
}

/** 無音の記録がない素材（古いデータなど）は、文字起こしの時刻だけで区切る */
function wordSegments(asset: PlanAsset, t: PlanTranscript, drops: TimeRange[], trim: { pad: number; joinGap: number }): Seg[] {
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
  /** 区切りの余白（秒） */
  pad: number;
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
  let snapped = false;
  for (const a of videos) {
    const t = input.transcripts[a.id];
    if (t && t.words.length) {
      const mine = speechSegments(a, t, drops[a.id] ?? [], trim);
      // 実際に消えた言いよどみだけを数える（話の途中にあって残したものは数えない）
      fillerCount += t.fillers.filter((f) => !mine.some((s) => s.in <= f.start && f.end <= s.out)).length;
      snapped ||= !!t.silences?.length;
      segs.push(...mine);
    } else segs.push(...visualSegments(a, input.scenes[a.id] ?? []));
  }
  segs = segs.filter((s) => s.out - s.in >= 0.2);
  if (fillerCount) notes.push(`言いよどみ（えー・あの 等）を${fillerCount}か所カットしました`);
  if (snapped) notes.push("カットは声の切れ目（無音）だけに置き、言葉の途中で切れないようにしました");
  return { input, notes, ref, density, captionPos, vertical, canvas, videos, segs, pad: trim.pad };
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
  return snapHook(ctx, { asset: best.a.id, in: r2(best.s.start), out: r2(best.s.start + len), words: [], hook: true, label: best.s.description.slice(0, 20) });
}

/** 冒頭の見せ場を、話の途中で切れない長さに合わせる（合わなければ使わない） */
export function snapHook(ctx: PlanContext, seg: Seg): Seg | null {
  const asset = ctx.videos.find((a) => a.id === seg.asset);
  if (!asset) return null;
  const t = ctx.input.transcripts[seg.asset];
  const snapped = snapToSpeech(seg, t?.silences, asset.duration, ctx.pad);
  if (!snapped) return null;
  // テロップ用に、その区間の言葉を付ける
  const words = (t?.words ?? []).filter((w) => !isFiller(w.text) && w.start >= snapped.in - 0.3 && w.end <= snapped.out + 0.3);
  return { ...snapped, words };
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
