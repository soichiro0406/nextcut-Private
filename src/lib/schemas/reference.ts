import { z } from "zod";

/**
 * F16 お手本インプット: お手本の指定と「お手本カード」の型（docs/specs/F16-reference-style.md）。
 * カードには編集の「型」だけを書く。セリフ・テロップの文言・音楽はコピーしない。
 */

export const MAX_REFERENCE_URLS = 5;
export const REFERENCE_STRENGTHS = ["close", "balanced", "self"] as const;
export const ReferenceStrength = z.enum(REFERENCE_STRENGTHS);
export type ReferenceStrength = z.infer<typeof ReferenceStrength>;
export const REFERENCE_STRENGTH_LABEL: Record<ReferenceStrength, string> = {
  close: "お手本そっくり",
  balanced: "半々",
  self: "自分寄り",
};

export type ParsedUrl = { ok: true; url: string; id: string } | { ok: false; reason: string };

/**
 * YouTube の公開動画URLを、Gemini に渡せる形（https://www.youtube.com/watch?v=ID）にそろえる。
 * 対応: youtube.com/watch?v= / youtu.be/ / youtube.com/shorts/ / m.youtube.com / youtube.com/live/
 */
export function parseYouTubeUrl(input: string): ParsedUrl {
  const raw = input.trim();
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false, reason: "URLの形になっていません" };
  }
  const host = u.hostname.replace(/^(www\.|m\.)/, "").toLowerCase();
  if (host.endsWith("tiktok.com")) return { ok: false, reason: "TikTok の動画は、今は読み込めません（公式に読み込む方法がないため）" };
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "music.youtube.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = u.pathname.match(/^\/(shorts|live|embed)\/([^/?#]+)/);
      if (m) id = m[2];
      else if (/^\/(@|channel\/|c\/|user\/)/.test(u.pathname)) {
        return { ok: false, reason: "チャンネルのURLです。今は動画のURLを貼ってください（チャンネル指定は後日対応）" };
      }
    }
  } else return { ok: false, reason: "YouTube の動画URLを貼ってください" };
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return { ok: false, reason: "動画のIDが読み取れませんでした" };
  return { ok: true, url: `https://www.youtube.com/watch?v=${id}`, id };
}

export const CreateReferenceRequest = z.object({
  title: z.string().trim().max(60).optional(),
  urls: z.array(z.string().trim().min(1)).min(1, "URLを1本以上入れてください").max(MAX_REFERENCE_URLS, `URLは${MAX_REFERENCE_URLS}本までです`),
});

export const UpdateProjectReferenceRequest = z.object({
  reference_style_id: z.string().uuid().nullable(),
  reference_strength: ReferenceStrength.default("balanced"),
});

const Sec = z.number().min(0);

/** AI（Gemini）に書いてもらうお手本カード */
export const ReferenceCard = z.object({
  summary: z.string().describe("このお手本の編集の特徴を2〜3文で"),
  hook: z.object({
    seconds: Sec.describe("冒頭のつかみが終わるまでの秒数"),
    description: z.string().describe("冒頭の数秒で何を見せているか（型として）"),
  }),
  structure: z
    .array(
      z.object({
        part: z.enum(["hook", "intro", "problem", "main", "demo", "review", "summary", "cta", "other"]),
        share: z.number().min(0).max(1).describe("全体に占める割合"),
        description: z.string(),
      }),
    )
    .describe("話の構成（順番どおり）"),
  pacing: z.object({
    avg_cut_sec: Sec.describe("カットが切り替わる平均の秒数"),
    silence_trim: z.enum(["tight", "normal", "loose"]).describe("無音・間をどこまで詰めているか"),
    notes: z.string(),
  }),
  captions: z.object({
    density: z.enum(["full", "key_points", "minimal"]).describe("full=ほぼ全文 / key_points=要点だけ / minimal=ほとんどなし"),
    position: z.enum(["top", "center", "bottom"]),
    emphasis: z.string().describe("強調の仕方（色・大きさ・動き）"),
  }),
  visuals: z.object({
    zoom_frequency: z.enum(["none", "low", "mid", "high"]),
    product_shot_ratio: z.number().min(0).max(1).describe("商品・手元が映る時間の割合"),
    face_ratio: z.number().min(0).max(1).describe("顔が映る時間の割合"),
    transitions: z.string(),
  }),
  audio: z.object({
    bgm: z.enum(["none", "quiet", "prominent"]),
    sound_effects: z.enum(["none", "few", "many"]),
  }),
  length: z.object({ total_sec: Sec, format: z.enum(["short", "long"]) }),
  ending: z.string().describe("終わり方（呼びかけの型）"),
  evidence: z
    .array(z.object({ video: z.number().int().min(1), at: Sec, note: z.string() }))
    .describe("根拠の場面（何本目の動画の何秒か）"),
});
export type ReferenceCard = z.infer<typeof ReferenceCard>;
