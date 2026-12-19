import type { ReferenceCard } from "@/lib/schemas/reference";

/** テスト用のお手本カード */
export const sampleCard: ReferenceCard = {
  summary: "冒頭1秒で使用後の顔を見せ、テンポよく3色を塗り比べる",
  hook: { seconds: 1.5, description: "仕上がりのアップを先に見せる" },
  structure: [
    { part: "hook", share: 0.1, description: "仕上がり" },
    { part: "demo", share: 0.7, description: "塗り比べ" },
    { part: "cta", share: 0.2, description: "保存を促す" },
  ],
  pacing: { avg_cut_sec: 1.8, silence_trim: "tight", notes: "間はほぼ残さない" },
  captions: { density: "full", position: "center", emphasis: "色名を黄色で大きく" },
  visuals: { zoom_frequency: "high", product_shot_ratio: 0.4, face_ratio: 0.6, transitions: "ほぼカットのみ" },
  audio: { bgm: "quiet", sound_effects: "few" },
  length: { total_sec: 35, format: "short" },
  ending: "保存してね、で終わる",
  evidence: [{ video: 1, at: 0.5, note: "仕上がりのアップ" }],
};
