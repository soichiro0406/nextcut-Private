/**
 * 表現パック（S3b）を下書きに入れる（AIなし）。docs/specs/editing-quality.md の「必須の表現」のうち、
 * テロップの型・寄り・切り替え・明るさの補正・画面要素（タイトル・進行バー・呼びかけ・商品名）を決める。
 * BGM（声の間は下げる）と効果音も決める。声のノイズ除去・音量はプレビュー作成時に処理済み（worker/probe.ts）。
 * お手本カードがあれば、その量や雰囲気に寄せる。
 */
import type { Scene } from "../../src/lib/schemas/analysis";
import type { CaptionTemplate, EditPlan, Transition } from "../../src/lib/schemas/edit-plan";
import type { ReferenceCard } from "../../src/lib/schemas/reference";
import type { BgmId, SfxName } from "../../src/lib/audio-library";

export type ExpressionContext = {
  platform: "short" | "long";
  card: ReferenceCard | null; // 寄せ具合が「自分寄り」のときは null
  hookClipId: string | null;
  title?: string | null;
  memo?: string | null;
  scenes: Record<string, Scene[]>;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function chooseTemplate(card: ReferenceCard | null, platform: "short" | "long"): CaptionTemplate {
  const e = card ? `${card.captions.emphasis} ${card.summary}` : "";
  if (/カラオケ|一文字ずつ色|色が変わ/.test(e)) return "karaoke";
  if (/タイプ|一文字ずつ出/.test(e)) return "typewriter";
  if (/ネオン|光る|発光/.test(e)) return "neon";
  if (/黒い?帯|黒背景|黒い?ボックス|黒い?枠/.test(e)) return "box_black";
  if (/白い?帯|白背景|吹き出し|ピンク/.test(e)) return "beauty";
  if (/パステル|かわいい|可愛い/.test(e)) return "pastel";
  if (/黄色|イエロー/.test(e)) return "bold_yellow";
  if (/縁取り|フチ|ふち/.test(e)) return "outline_color";
  if (card?.captions.density === "minimal") return "simple";
  return platform === "short" ? "pop" : "simple";
}

const ACCENT: Partial<Record<CaptionTemplate, string>> = {
  pastel: "#f9a8d4",
  neon: "#22d3ee",
  outline_color: "#ec4899",
  beauty: "#f472b6",
};

export function chooseTransition(card: ReferenceCard | null, platform: "short" | "long"): Transition {
  const t = card?.visuals.transitions ?? "";
  if (/ほぼカット|カットのみ|切り替え(効果)?なし/.test(t)) return "cut";
  if (/フェード|ふわっ/.test(t)) return "fade";
  if (/スライド/.test(t)) return "slide_left";
  if (/ズーム/.test(t)) return "zoom_in";
  if (/フラッシュ|白く|ホワイト/.test(t)) return "flash";
  if (/ブレ|ウィップ|素早/.test(t)) return "whip";
  // 指定がなければ切り替え効果は入れない（つなぎ目を目立たせない。2026-12-21 本人の指摘）
  void platform;
  return "cut";
}

/** テロップの中の、強調すると効く語（数字＋単位、カタカナの語） */
export function pickHighlight(text: string): string | undefined {
  const num = text.match(/[0-9０-９]+(?:[.,][0-9]+)?(?:円|色|個|本|分|秒|日|回|%|％|倍|kg|g|ml|万|千)/);
  if (num) return num[0];
  const kata = text.match(/[ァ-ヴー]{3,}/);
  return kata?.[0];
}

function ctaText(card: ReferenceCard | null, platform: "short" | "long"): string {
  const e = card?.ending ?? "";
  if (/保存/.test(e)) return "保存してね";
  if (/コメント/.test(e)) return "コメントしてね";
  if (/いいね/.test(e)) return "いいねしてね";
  return platform === "short" ? "フォローしてね" : "チャンネル登録してね";
}

export function chooseBgm(card: ReferenceCard | null, platform: "short" | "long"): { bgm: BgmId | null; gain: number } {
  if (card?.audio.bgm === "none") return { bgm: null, gain: -18 };
  const text = card ? `${card.summary} ${card.pacing.notes}` : "";
  const calm = /落ち着|ゆったり|しっとり|チル/.test(text);
  const lively = /テンポ(が)?(速|よ)|元気|はずむ|勢い/.test(text);
  const bgm: BgmId = platform === "long" ? (lively ? "light_pop" : "calm") : calm ? "chill" : lively ? "bright" : "light_pop";
  // 声より十分小さく（下げたときにさらに -9dB 程度になる）
  const gain = card?.audio.bgm === "prominent" ? -16 : card?.audio.bgm === "quiet" ? -26 : platform === "long" ? -26 : -22;
  return { bgm, gain };
}

export function addExpressions(plan: EditPlan, ctx: ExpressionContext): { plan: EditPlan; notes: string[] } {
  const notes: string[] = [];
  const { platform, card } = ctx;
  const total = r2(plan.clips.reduce((s, c) => s + (c.out - c.in), 0));
  const template = chooseTemplate(card, platform);
  plan.look = { caption_template: template, color: "natural", accent: ACCENT[template] ?? "#facc15" };

  // 素材ごとの明るさをそろえる（観察で暗い場面が多い素材は明るく）
  const brightnessOf = (asset: string) => {
    const sc = ctx.scenes[asset] ?? [];
    if (!sc.length) return undefined;
    const dark = sc.filter((s) => s.brightness === "dark").length / sc.length;
    const bright = sc.filter((s) => s.brightness === "bright").length / sc.length;
    return dark > 0.5 ? 1.15 : bright > 0.6 ? 0.95 : undefined;
  };
  let corrected = 0;
  for (const c of plan.clips) {
    const b = brightnessOf(c.asset);
    if (b) {
      c.brightness = b;
      corrected++;
    }
  }
  if (corrected) notes.push(`暗い素材を明るく補正しました（${corrected}カット）`);

  // 寄り: 同じ素材が続く「ジャンプカット」に交互に寄りを入れて、つなぎ目を自然に見せる
  const freq = card?.visuals.zoom_frequency ?? (platform === "short" ? "mid" : "low");
  const every = { none: 0, low: 4, mid: 2, high: 1 }[freq];
  // 寄りは控えめに（大きく寄るとつなぎ目が目立つ）
  const zoomTo = freq === "high" ? 1.14 : 1.08;
  const effects: EditPlan["effects"] = [];
  let t = 0;
  let jump = 0;
  let zooms = 0;
  let transitions = 0;
  let lastTransitionAt = -Infinity;
  const transition = chooseTransition(card, platform);
  plan.clips.forEach((c, i) => {
    const dur = r2(c.out - c.in);
    const prev = plan.clips[i - 1];
    if (c.id === ctx.hookClipId) {
      effects.push({ type: "push", at: r2(t), dur, to: 1.08 });
    } else if (prev && prev.asset === c.asset && prev.id !== ctx.hookClipId) {
      jump++;
      if (every && jump % every === 0 && dur >= 0.6) {
        effects.push({ type: "zoom", at: r2(t), dur, to: zoomTo });
        zooms++;
      }
    } else if (prev) {
      // 素材が変わるところ・冒頭の見せ場の後は、切り替えを入れる（多用しない: 5秒に1回まで）
      const type: Transition = transition;
      if (type !== "cut" && t - lastTransitionAt >= 5 && dur >= 0.6) {
        c.transition_in = { type, dur: r2(Math.min(0.35, dur / 2)) };
        lastTransitionAt = t;
        transitions++;
      }
    }
    t += dur;
  });
  plan.effects = effects;
  if (zooms) notes.push(`つなぎ目に寄りを${zooms}か所入れました`);
  if (transitions) notes.push(`素材の切り替わりに効果を${transitions}か所入れました`);

  // 強調する語
  for (const cap of plan.captions) {
    const h = pickHighlight(cap.text);
    if (h) cap.highlight = h;
  }

  // 画面要素
  const overlays: EditPlan["overlays"] = [];
  const title = ctx.title?.trim();
  if (title && title !== "無題の動画" && [...title].length <= 32 && total >= 3) {
    overlays.push({ id: "o-title", type: "title", start: 0, end: r2(Math.min(2.5, total)), text: title });
  }
  if (platform === "short") overlays.push({ id: "o-progress", type: "progress", start: 0, end: total });
  const product = ctx.memo?.split(/\r?\n/)[0]?.trim();
  if (product && [...product].length <= 20) {
    // 商品が映る最初のカットで、商品名の帯を出す
    let at = 0;
    for (const c of plan.clips) {
      const hit = (ctx.scenes[c.asset] ?? []).some((s) => s.subject === "product" && s.end > c.in && s.start < c.out);
      if (hit && c.id !== ctx.hookClipId) break;
      at += c.out - c.in;
    }
    if (at < total - 1) overlays.push({ id: "o-product", type: "product", start: r2(at), end: r2(Math.min(total, at + 3)), text: product });
  }
  // 最後の呼びかけ（フォローしてね等）は、お手本が呼びかけで終わるときだけ入れる（2026-12-21 本人「いらない」）
  if (total >= 6 && card && /フォロー|登録|保存|コメント|いいね/.test(card.ending)) {
    overlays.push({ id: "o-cta", type: "cta", start: r2(total - 2.5), end: total, text: ctaText(card, platform) });
  }
  plan.overlays = overlays;

  // BGM と効果音（効果音は多用しない: 量はお手本に合わせ、標準はショート「少し」・長尺「なし」）
  const { bgm, gain } = chooseBgm(card, platform);
  const amount = card?.audio.sound_effects ?? (platform === "short" ? "few" : "none");
  const gap = { none: Infinity, few: 5, many: 2.5 }[amount];
  const sfx: EditPlan["audio"]["sfx"] = [];
  const add = (at: number, name: SfxName, g = -6) => {
    if (gap === Infinity || at < 0 || at > total - 0.1) return;
    if (sfx.some((x) => Math.abs(x.at - at) < gap && x.name !== "ding")) return;
    sfx.push({ at: r2(at), name, gain: g });
  };
  if (gap !== Infinity) {
    let at = 0;
    for (const c of plan.clips) {
      if (c.transition_in) add(at, c.transition_in.type === "flash" ? "sparkle" : "whoosh", -8);
      at += c.out - c.in;
    }
    for (const cap of plan.captions) if (cap.highlight) add(cap.start, "pop", -10);
    const title = overlays.find((o) => o.type === "title");
    if (title) add(0.05, "pop", -8);
    const cta = overlays.find((o) => o.type === "cta");
    if (cta) sfx.push({ at: r2(cta.start + 0.1), name: "ding", gain: -10 });
  }
  sfx.sort((a, b) => a.at - b.at);
  plan.audio = { bgm, bgm_gain: gain, ducking: true, sfx };
  if (bgm) notes.push(`BGMを入れ、話している間は小さくしました${sfx.length ? `。効果音は${sfx.length}か所` : ""}`);

  const label: Record<CaptionTemplate, string> = {
    simple: "シンプル",
    pop: "ポップ",
    beauty: "ビューティー",
    bold_yellow: "黄色太字",
    box_black: "黒帯",
    pastel: "パステル",
    neon: "ネオン",
    karaoke: "カラオケ",
    typewriter: "タイプ",
    outline_color: "カラー縁取り",
  };
  notes.push(`テロップは「${label[template]}」にしました`);
  return { plan, notes };
}
