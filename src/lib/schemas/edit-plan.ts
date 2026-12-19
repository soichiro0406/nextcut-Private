import { z } from "zod";
import { SFX_NAMES } from "../audio-library";

/**
 * 編集計画JSON（事業計画書 第07章）。
 * AIは動画を直接いじらず、必ずこのJSONを書く。描画はプログラムが行う。
 * AIの出力もアプリの入力も、同じこの型で検証する。
 * S1では型と検証ルールのみ。生成はS3、描画はS3、差分（JSON Patch）はS4で使う。
 * S3b（表現パック）で、テロップの型・切り替え・寄り・色・画面要素を足した（どれも省略可で、昔の計画もそのまま読める）。
 */

/** 時刻は秒・小数2桁 */
const Seconds = z.number().min(0).transform((n) => Math.round(n * 100) / 100);

export const CAPTION_MAX_CHARS_PER_LINE = 16;
export const CAPTION_MAX_LINES = 2;
/** 縦の画面（ショート）は文字を大きく見せるため、1行12字までにする（ルールの上限16字の内側） */
export const CAPTION_MAX_CHARS_VERTICAL = 12;
export const captionMaxChars = (canvas: { w: number; h: number }) =>
  canvas.h > canvas.w ? CAPTION_MAX_CHARS_VERTICAL : CAPTION_MAX_CHARS_PER_LINE;

/** テロップのテンプレート（docs/specs/editing-quality.md「必須の表現」） */
export const CAPTION_TEMPLATES = [
  "simple",
  "pop",
  "beauty",
  "bold_yellow",
  "box_black",
  "pastel",
  "neon",
  "karaoke",
  "typewriter",
  "outline_color",
] as const;
export const CaptionTemplate = z.enum(CAPTION_TEMPLATES);
export type CaptionTemplate = z.infer<typeof CaptionTemplate>;

/** クリップの入り方（切り替え）。前のクリップと重ねないので、全体の長さは変わらない */
export const TRANSITIONS = ["cut", "fade", "flash", "zoom_in", "zoom_out", "slide_left", "slide_up", "whip"] as const;
export const Transition = z.enum(TRANSITIONS);
export type Transition = z.infer<typeof Transition>;

export const COLOR_PRESETS = ["natural", "bright", "warm", "cool", "beauty", "vivid", "mono"] as const;
export const ColorPreset = z.enum(COLOR_PRESETS);
export type ColorPreset = z.infer<typeof ColorPreset>;

export const Clip = z.object({
  id: z.string().min(1),
  asset: z.string().min(1),
  in: Seconds,
  out: Seconds,
  crop: z
    .object({
      mode: z.enum(["face", "center", "product", "none"]),
      zoom: z.number().min(1).max(3).default(1),
      /** 切り出す中心の横位置（0=左端〜1=右端）。顔の位置に合わせる */
      x: z.number().min(0).max(1).optional(),
    })
    .optional(),
  /** このクリップの入り方（秒は切り替えにかける長さ） */
  transition_in: z.object({ type: Transition, dur: z.number().min(0.05).max(1.5).default(0.3) }).optional(),
  /** 素材ごとの明るさの差をそろえる補正（1=そのまま） */
  brightness: z.number().min(0.5).max(1.8).optional(),
});

export const Caption = z.object({
  id: z.string().min(1),
  start: Seconds,
  end: Seconds,
  text: z.string().min(1),
  style: z.enum(["normal", "emphasis", "subtle"]).default("normal"),
  pos: z.enum(["top", "center", "bottom"]).default("bottom"),
  /** 強調する語（text に含まれる部分。差し色で大きく見せる） */
  highlight: z.string().optional(),
});

/**
 * 動きの効果（編集後の時間で指定）。
 * zoom=ぐっと寄ってそのまま保つ（to=倍率）/ push=ゆっくり寄る / shake=揺れ / flash=白く光る
 */
export const Effect = z.object({
  type: z.enum(["zoom", "push", "shake", "flash"]),
  at: Seconds,
  dur: Seconds,
  to: z.number().optional(),
});

/** 画面要素: title=冒頭のタイトル / progress=進行バー / cta=最後の呼びかけ / product=商品名の帯 */
export const Overlay = z.object({
  id: z.string().min(1),
  type: z.enum(["title", "progress", "cta", "product"]),
  start: Seconds,
  end: Seconds,
  text: z.string().optional(),
});

export const EditPlanSchema = z.object({
  version: z.number().int().min(1),
  canvas: z.object({
    w: z.number().int().positive(),
    h: z.number().int().positive(),
    fps: z.number().int().positive().max(60),
  }),
  clips: z.array(Clip).min(1),
  captions: z.array(Caption).default([]),
  effects: z.array(Effect).default([]),
  overlays: z.array(Overlay).default([]),
  look: z
    .object({
      caption_template: CaptionTemplate.default("pop"),
      color: ColorPreset.default("natural"),
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#facc15"),
    })
    .default({ caption_template: "pop", color: "natural", accent: "#facc15" }),
  audio: z
    .object({
      /** BGM の曲の id（src/lib/audio-library.ts）。null=BGMなし。一覧にない id は鳴らさない（曲の追加に備えて文字列のまま） */
      bgm: z.string().nullable().default(null),
      bgm_gain: z.number().max(0).default(-18),
      /** 声がある間は BGM を下げる */
      ducking: z.boolean().default(true),
      /** 効果音（編集後の時間） */
      sfx: z.array(z.object({ at: Seconds, name: z.enum(SFX_NAMES), gain: z.number().max(6).default(-6) })).default([]),
    })
    .default({ bgm: null, bgm_gain: -18, ducking: true, sfx: [] }),
  meta: z
    .object({
      target_sec: z.number().positive().optional(),
      style_card: z.string().optional(),
    })
    .default({}),
});

export type EditPlan = z.infer<typeof EditPlanSchema>;

export type PlanIssue = { path: string; message: string };

/** 素材の長さ（秒）。asset id → duration */
export type AssetDurations = Record<string, number>;

/** 編集後の総尺（clipsの長さの合計） */
export function planDuration(plan: Pick<EditPlan, "clips">): number {
  return Math.round(plan.clips.reduce((sum, c) => sum + (c.out - c.in), 0) * 100) / 100;
}

/**
 * 型だけでは表せないルールの検証（時刻の範囲・重なり・テロップの文字数）。
 * 問題がなければ空配列を返す。AIの出力はこれで検証し、問題があれば差し戻して再生成する。
 */
export function validatePlanRules(plan: EditPlan, assetDurations?: AssetDurations): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const total = planDuration(plan);

  const clipIds = new Set<string>();
  plan.clips.forEach((c, i) => {
    if (clipIds.has(c.id)) issues.push({ path: `clips[${i}].id`, message: `クリップIDが重複しています: ${c.id}` });
    clipIds.add(c.id);
    if (c.out <= c.in) issues.push({ path: `clips[${i}]`, message: "out は in より後でなければなりません" });
    if (assetDurations) {
      const d = assetDurations[c.asset];
      if (d === undefined) issues.push({ path: `clips[${i}].asset`, message: `存在しない素材です: ${c.asset}` });
      else if (c.out > d + 0.01) issues.push({ path: `clips[${i}].out`, message: `素材の長さ（${d}秒）を超えています` });
    }
  });

  const sorted = plan.captions.map((c, i) => ({ c, i })).sort((a, b) => a.c.start - b.c.start);
  sorted.forEach(({ c, i }, k) => {
    if (c.end <= c.start) issues.push({ path: `captions[${i}]`, message: "end は start より後でなければなりません" });
    if (c.end > total + 0.01) issues.push({ path: `captions[${i}].end`, message: `動画の長さ（${total}秒）を超えています` });
    const prev = sorted[k - 1];
    if (prev && prev.c.pos === c.pos && prev.c.end > c.start + 0.001) {
      issues.push({ path: `captions[${i}]`, message: `同じ位置のテロップ ${prev.c.id} と時間が重なっています` });
    }
    const lines = c.text.split("\n");
    if (lines.length > CAPTION_MAX_LINES) {
      issues.push({ path: `captions[${i}].text`, message: `テロップは${CAPTION_MAX_LINES}行までです` });
    }
    lines.forEach((line, li) => {
      if ([...line].length > CAPTION_MAX_CHARS_PER_LINE) {
        issues.push({
          path: `captions[${i}].text`,
          message: `${li + 1}行目が${CAPTION_MAX_CHARS_PER_LINE}字を超えています（${[...line].length}字）`,
        });
      }
    });
  });

  plan.effects.forEach((e, i) => {
    if (e.at + e.dur > total + 0.01) issues.push({ path: `effects[${i}]`, message: "効果が動画の終わりを超えています" });
  });

  plan.clips.forEach((c, i) => {
    if (c.transition_in && c.transition_in.dur > c.out - c.in) {
      issues.push({ path: `clips[${i}].transition_in`, message: "切り替えがクリップより長くなっています" });
    }
  });

  plan.captions.forEach((c, i) => {
    if (c.highlight && !c.text.includes(c.highlight)) issues.push({ path: `captions[${i}].highlight`, message: "強調する語がテロップに含まれていません" });
  });

  plan.audio.sfx.forEach((x, i) => {
    if (x.at > total + 0.01) issues.push({ path: `audio.sfx[${i}].at`, message: "効果音が動画の終わりより後にあります" });
  });

  plan.overlays.forEach((o, i) => {
    if (o.end <= o.start) issues.push({ path: `overlays[${i}]`, message: "end は start より後でなければなりません" });
    if (o.end > total + 0.01) issues.push({ path: `overlays[${i}].end`, message: `動画の長さ（${total}秒）を超えています` });
    if (o.text && [...o.text].length > CAPTION_MAX_CHARS_PER_LINE * CAPTION_MAX_LINES) {
      issues.push({ path: `overlays[${i}].text`, message: `画面要素の文字は${CAPTION_MAX_CHARS_PER_LINE * CAPTION_MAX_LINES}字までです` });
    }
  });

  return issues;
}
