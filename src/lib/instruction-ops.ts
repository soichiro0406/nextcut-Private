/**
 * 指示チャット（F17）: AIが選んだ編集操作を、簡易エディタと同じ操作（plan-edit.ts）で計画に当てる。
 * 時刻のずれ（テロップ・効果の付け替え）は plan-edit が面倒を見るので、AIは id と値だけを選べばよい。
 * 当てられない操作（知らないid・最後の1カットの削除など）は飛ばして、理由を返す。
 */
import { BGM_IDS } from "./audio-library";
import {
  clearSfx,
  deleteCaption,
  deleteClip,
  moveClipTo,
  setBgm,
  setCaptionStyle,
  setCaptionText,
  setLook,
  setTransition,
  toggleClipZoom,
} from "./plan-edit";
import type { EditPlan } from "./schemas/edit-plan";
import type { InstructionOp } from "./schemas/instruction";

export function applyInstructionOps(plan: EditPlan, ops: InstructionOp[]): { plan: EditPlan; applied: number; skipped: string[] } {
  let p = plan;
  let applied = 0;
  const skipped: string[] = [];
  const hasClip = (id?: string) => !!id && p.clips.some((c) => c.id === id);
  const hasCaption = (id?: string) => !!id && p.captions.some((c) => c.id === id);

  for (const op of ops) {
    const before = p;
    switch (op.op) {
      case "delete_clip":
        if (!hasClip(op.clip)) skipped.push(`カット ${op.clip} が見つかりません`);
        else if (p.clips.length <= 1) skipped.push("最後の1カットは消せません");
        else p = deleteClip(p, op.clip!);
        break;
      case "move_clip":
        if (!hasClip(op.clip) || op.to === undefined) skipped.push(`カット ${op.clip} を動かせません`);
        else p = moveClipTo(p, op.clip!, op.to);
        break;
      case "toggle_zoom":
        if (!hasClip(op.clip)) skipped.push(`カット ${op.clip} が見つかりません`);
        else p = toggleClipZoom(p, op.clip!);
        break;
      case "set_transition":
        if (!hasClip(op.clip)) skipped.push(`カット ${op.clip} が見つかりません`);
        else p = setTransition(p, op.clip!, !op.transition || op.transition === "none" ? null : op.transition);
        break;
      case "set_caption_text":
        if (!hasCaption(op.caption) || !op.text?.trim()) skipped.push(`テロップ ${op.caption} を直せません`);
        else p = setCaptionText(p, op.caption!, op.text.trim());
        break;
      case "delete_caption":
        if (!hasCaption(op.caption)) skipped.push(`テロップ ${op.caption} が見つかりません`);
        else p = deleteCaption(p, op.caption!);
        break;
      case "set_caption_style":
        if (op.caption !== "all" && !hasCaption(op.caption)) skipped.push(`テロップ ${op.caption} が見つかりません`);
        else p = setCaptionStyle(p, op.caption!, { style: op.style, pos: op.pos, highlight: op.highlight === "" ? null : op.highlight });
        break;
      case "set_look": {
        const accent = op.accent && /^#[0-9a-fA-F]{6}$/.test(op.accent) ? op.accent : undefined;
        if (!op.caption_template && !op.color && !accent) skipped.push("見た目の指定がありません");
        else p = setLook(p, { ...(op.caption_template && { caption_template: op.caption_template }), ...(op.color && { color: op.color }), ...(accent && { accent }) });
        break;
      }
      case "set_bgm":
        if (op.bgm === "none" || op.bgm === "") p = setBgm(p, null);
        else if (op.bgm && (BGM_IDS as string[]).includes(op.bgm)) p = setBgm(p, op.bgm);
        else skipped.push(`BGM ${op.bgm ?? ""} が見つかりません`);
        break;
      case "clear_sfx":
        p = clearSfx(p);
        break;
    }
    if (p !== before) applied++;
  }
  return { plan: p, applied, skipped };
}
