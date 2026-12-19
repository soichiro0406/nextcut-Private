import type { ColorPreset } from "@/lib/schemas/edit-plan";

/** 色のプリセット（CSS の filter）。書き出し（S6）でも同じ見た目になる */
export const COLOR_FILTERS: Record<ColorPreset, string> = {
  natural: "none",
  bright: "brightness(1.08) contrast(1.03)",
  warm: "sepia(0.12) saturate(1.12) brightness(1.03)",
  cool: "hue-rotate(-8deg) saturate(1.05) brightness(1.02)",
  // 肌がきれいに見える: 少し明るく、コントラストを弱め、色をのせる
  beauty: "brightness(1.07) contrast(0.95) saturate(1.1)",
  vivid: "saturate(1.3) contrast(1.06)",
  mono: "grayscale(1) contrast(1.1)",
};

export const FONT_FAMILY = '"Hiragino Sans", "Noto Sans JP", "Yu Gothic", "Meiryo", sans-serif';
