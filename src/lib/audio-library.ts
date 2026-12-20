/**
 * BGM・効果音の一覧（S3b）。音はすべて scripts/make-audio-library.py で一から作った自作の音（ライセンスの心配なし）。
 * 公開前に、商用で使える音源サービスの曲を足すか検討する（docs/specs/editing-quality.md）。
 */
export const BGM_TRACKS = {
  light_pop: { label: "明るいポップ", file: "/audio/bgm/light_pop.m4a", mood: "bright" },
  chill: { label: "ゆったりチル", file: "/audio/bgm/chill.m4a", mood: "calm" },
  bright: { label: "はずむ", file: "/audio/bgm/bright.m4a", mood: "bright" },
  calm: { label: "落ち着いた", file: "/audio/bgm/calm.m4a", mood: "calm" },
} as const;
export type BgmId = keyof typeof BGM_TRACKS;
export const BGM_IDS = Object.keys(BGM_TRACKS) as BgmId[];

export const SFX = {
  pop: "/audio/sfx/pop.m4a",
  sparkle: "/audio/sfx/sparkle.m4a",
  whoosh: "/audio/sfx/whoosh.m4a",
  ding: "/audio/sfx/ding.m4a",
  click: "/audio/sfx/click.m4a",
} as const;
export const SFX_NAMES = ["pop", "sparkle", "whoosh", "ding", "click"] as const;
export type SfxName = (typeof SFX_NAMES)[number];

export const dbToGain = (db: number) => Math.pow(10, db / 20);
