/**
 * 編集計画を、AIが読みやすい短い文字にする（指示チャット F17 用）。
 * 全部の値を渡すと長いので、id・時刻・内容だけにする。
 */
import { BGM_TRACKS } from "../../src/lib/audio-library";
import { CAPTION_TEMPLATES, COLOR_PRESETS, TRANSITIONS, type EditPlan } from "../../src/lib/schemas/edit-plan";

const f1 = (n: number) => n.toFixed(1);

export function describePlan(plan: EditPlan, assetNo: (id: string) => number): string {
  const lines: string[] = [];
  const total = plan.clips.reduce((s, c) => s + (c.out - c.in), 0);
  lines.push(`全体 ${f1(total)}秒、${plan.canvas.w > plan.canvas.h ? "横" : "縦"}、カット${plan.clips.length}個、テロップ${plan.captions.length}個`);
  lines.push(`見た目: テロップのデザイン=${plan.look.caption_template}、色味=${plan.look.color}、強調色=${plan.look.accent}、BGM=${plan.audio.bgm ?? "なし"}、効果音${plan.audio.sfx.length}個`);
  lines.push("カット（再生順。id [編集後の開始〜終了] 素材と区間 / 寄り / 入り方）:");
  let t = 0;
  for (const c of plan.clips) {
    const len = c.out - c.in;
    const zoom = plan.effects.some((e) => e.type === "zoom" && Math.abs(e.at - t) < 0.02) ? " / 寄りあり" : "";
    const tr = c.transition_in ? ` / 入り方=${c.transition_in.type}` : "";
    const said = plan.captions.filter((x) => x.start >= t - 0.01 && x.start < t + len).map((x) => x.text).join("");
    lines.push(`${c.id} [${f1(t)}〜${f1(t + len)}] 素材${assetNo(c.asset)} ${f1(c.in)}〜${f1(c.out)}${zoom}${tr}${said ? ` 「${said.slice(0, 60)}」` : ""}`);
    t += len;
  }
  lines.push("テロップ（id [開始〜終了] 強さ 位置 文 / 強調語）:");
  for (const c of plan.captions) {
    lines.push(`${c.id} [${f1(c.start)}〜${f1(c.end)}] ${c.style} ${c.pos} 「${c.text}」${c.highlight ? ` / 強調=${c.highlight}` : ""}`);
  }
  if (plan.overlays.length) lines.push(`画面の要素: ${plan.overlays.map((o) => o.type).join("、")}`);
  return lines.join("\n");
}

export function describeOptions(): string {
  return [
    `テロップのデザイン: ${CAPTION_TEMPLATES.join(", ")}`,
    `色味: ${COLOR_PRESETS.join(", ")}（beauty=肌がきれいに見える、vivid=鮮やか、mono=白黒）`,
    `切り替え: ${TRANSITIONS.join(", ")}, none`,
    `BGM: ${Object.entries(BGM_TRACKS).map(([id, t]) => `${id}（${t.label}）`).join(", ")}, none`,
  ].join("\n");
}
