import { z } from "zod";

/**
 * 編集計画JSON（事業計画書 第07章）。
 * AIは動画を直接いじらず、必ずこのJSONを書く。描画はプログラムが行う。
 * AIの出力もアプリの入力も、同じこの型で検証する。
 * S1では型と検証ルールのみ。生成はS3、描画はS3、差分（JSON Patch）はS4で使う。
 */

/** 時刻は秒・小数2桁 */
const Seconds = z.number().min(0).transform((n) => Math.round(n * 100) / 100);

export const CAPTION_MAX_CHARS_PER_LINE = 16;
export const CAPTION_MAX_LINES = 2;

export const Clip = z.object({
  id: z.string().min(1),
  asset: z.string().min(1),
  in: Seconds,
  out: Seconds,
  crop: z
    .object({
      mode: z.enum(["face", "center", "product", "none"]),
      zoom: z.number().min(1).max(3).default(1),
    })
    .optional(),
});

export const Caption = z.object({
  id: z.string().min(1),
  start: Seconds,
  end: Seconds,
  text: z.string().min(1),
  style: z.enum(["normal", "emphasis", "subtle"]).default("normal"),
  pos: z.enum(["top", "center", "bottom"]).default("bottom"),
});

export const Effect = z.object({
  type: z.enum(["zoom", "shake", "flash"]),
  at: Seconds,
  dur: Seconds,
  to: z.number().optional(),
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
  audio: z
    .object({
      bgm: z.string().nullable().default(null),
      bgm_gain: z.number().max(0).default(-18),
      ducking: z.boolean().default(true),
    })
    .default({ bgm: null, bgm_gain: -18, ducking: true }),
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

  return issues;
}
