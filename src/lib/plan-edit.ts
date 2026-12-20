/**
 * 簡易エディタ（F04）の操作。どれも元の計画を変えず、新しい計画を返す。
 * カットを消したり並べ替えたりしたときは、テロップ・効果・効果音・画面要素の時刻も一緒に動かす。
 */
import type { CaptionTemplate, ColorPreset, EditPlan, Transition } from "./schemas/edit-plan";

const r2 = (n: number) => Math.round(n * 100) / 100;
const clone = (p: EditPlan): EditPlan => structuredClone(p);

/** 各クリップの、編集後の時間での開始位置 */
function starts(clips: EditPlan["clips"]): number[] {
  const out: number[] = [];
  let t = 0;
  for (const c of clips) {
    out.push(t);
    t += c.out - c.in;
  }
  return out;
}

/**
 * クリップの並びを変えたあと（消したあと）、時刻を持つものを新しい位置へ動かす。
 * それぞれ「始まりが入っているクリップ」と一緒に動き、そのクリップが消えたら消える。
 */
function retime(old: EditPlan, next: EditPlan): EditPlan {
  const oldStarts = starts(old.clips);
  const newStart = new Map(starts(next.clips).map((s, i) => [next.clips[i].id, s]));
  const total = r2(next.clips.reduce((s, c) => s + (c.out - c.in), 0));
  const owner = (t: number) => {
    for (let i = old.clips.length - 1; i >= 0; i--) if (t >= oldStarts[i] - 0.001) return i;
    return 0;
  };
  const move = (t: number): { shift: number; end: number } | null => {
    const i = owner(t);
    const ns = newStart.get(old.clips[i].id);
    if (ns === undefined) return null;
    const c = old.clips[i];
    return { shift: ns - oldStarts[i], end: ns + (c.out - c.in) };
  };

  next.captions = next.captions.flatMap((c) => {
    const m = move(c.start);
    if (!m) return [];
    return [{ ...c, start: r2(c.start + m.shift), end: r2(Math.min(c.end + m.shift, m.end)) }];
  });
  next.captions.sort((a, b) => a.start - b.start);
  next.effects = next.effects.flatMap((e) => {
    const m = move(e.at);
    if (!m) return [];
    return [{ ...e, at: r2(e.at + m.shift), dur: r2(Math.min(e.dur, m.end - (e.at + m.shift))) }];
  });
  const hadDing = next.audio.sfx.find((x) => x.name === "ding");
  next.audio.sfx = next.audio.sfx.flatMap((x) => {
    if (x.name === "ding") return []; // 呼びかけの音は、下で呼びかけに合わせて置き直す
    const m = move(x.at);
    return m ? [{ ...x, at: r2(x.at + m.shift) }] : [];
  });
  next.overlays = next.overlays.flatMap((o) => {
    if (o.type === "progress") return [{ ...o, start: 0, end: total }];
    if (o.type === "title") return total >= 1 ? [{ ...o, start: 0, end: r2(Math.min(o.end - o.start, total)) }] : [];
    if (o.type === "cta") {
      const len = Math.min(o.end - o.start, total);
      return [{ ...o, start: r2(total - len), end: total }];
    }
    const m = move(o.start);
    if (!m) return [];
    const start = r2(o.start + m.shift);
    return [{ ...o, start, end: r2(Math.min(total, start + (o.end - o.start))) }];
  });
  // 呼びかけの効果音は呼びかけに合わせる
  const cta = next.overlays.find((o) => o.type === "cta");
  if (cta && hadDing) next.audio.sfx.push({ ...hadDing, at: r2(cta.start + 0.1) });
  next.audio.sfx = next.audio.sfx.filter((x) => x.at <= total);
  next.audio.sfx.sort((a, b) => a.at - b.at);
  next.meta = { ...next.meta, target_sec: total };
  return next;
}

export function deleteClip(plan: EditPlan, clipId: string): EditPlan {
  if (plan.clips.length <= 1) return plan; // 最後の1カットは消せない
  const next = clone(plan);
  next.clips = next.clips.filter((c) => c.id !== clipId);
  // 先頭になったクリップの「入り方」は意味がないので外す
  if (next.clips[0]?.transition_in) delete next.clips[0].transition_in;
  return retime(plan, next);
}

export function moveClip(plan: EditPlan, clipId: string, dir: -1 | 1): EditPlan {
  const i = plan.clips.findIndex((c) => c.id === clipId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= plan.clips.length) return plan;
  const next = clone(plan);
  [next.clips[i], next.clips[j]] = [next.clips[j], next.clips[i]];
  if (next.clips[0]?.transition_in) delete next.clips[0].transition_in;
  return retime(plan, next);
}

export function setCaptionText(plan: EditPlan, captionId: string, text: string): EditPlan {
  const next = clone(plan);
  const c = next.captions.find((x) => x.id === captionId);
  if (!c) return plan;
  c.text = text;
  if (c.highlight && !text.includes(c.highlight)) delete c.highlight;
  return next;
}

export function deleteCaption(plan: EditPlan, captionId: string): EditPlan {
  const next = clone(plan);
  next.captions = next.captions.filter((c) => c.id !== captionId);
  return next;
}

export function setLook(plan: EditPlan, look: Partial<{ caption_template: CaptionTemplate; color: ColorPreset; accent: string }>): EditPlan {
  const next = clone(plan);
  next.look = { ...next.look, ...look };
  return next;
}

export function setBgm(plan: EditPlan, bgm: string | null): EditPlan {
  const next = clone(plan);
  next.audio = { ...next.audio, bgm };
  return next;
}

export function clearSfx(plan: EditPlan): EditPlan {
  const next = clone(plan);
  next.audio = { ...next.audio, sfx: [] };
  return next;
}

/** クリップの寄り（zoom）を外す／付ける */
export function toggleClipZoom(plan: EditPlan, clipId: string): EditPlan {
  const i = plan.clips.findIndex((c) => c.id === clipId);
  if (i < 0) return plan;
  const at = r2(starts(plan.clips)[i]);
  const dur = r2(plan.clips[i].out - plan.clips[i].in);
  const next = clone(plan);
  const has = next.effects.findIndex((e) => e.type === "zoom" && Math.abs(e.at - at) < 0.02);
  if (has >= 0) next.effects.splice(has, 1);
  else next.effects.push({ type: "zoom", at, dur, to: 1.12 });
  next.effects.sort((a, b) => a.at - b.at);
  return next;
}

export function clipHasZoom(plan: EditPlan, clipId: string): boolean {
  const i = plan.clips.findIndex((c) => c.id === clipId);
  if (i < 0) return false;
  const at = starts(plan.clips)[i];
  return plan.effects.some((e) => e.type === "zoom" && Math.abs(e.at - at) < 0.02);
}

export function clipStartSec(plan: EditPlan, clipId: string): number {
  const i = plan.clips.findIndex((c) => c.id === clipId);
  return i < 0 ? 0 : starts(plan.clips)[i];
}

/** クリップを、指定した位置（0から数える）へ動かす */
export function moveClipTo(plan: EditPlan, clipId: string, index: number): EditPlan {
  const i = plan.clips.findIndex((c) => c.id === clipId);
  if (i < 0) return plan;
  const to = Math.max(0, Math.min(plan.clips.length - 1, Math.round(index)));
  if (to === i) return plan;
  const next = clone(plan);
  const [c] = next.clips.splice(i, 1);
  next.clips.splice(to, 0, c);
  if (next.clips[0]?.transition_in) delete next.clips[0].transition_in;
  return retime(plan, next);
}

/** テロップの強さ・位置・強調する語を変える。captionId="all" なら全部 */
export function setCaptionStyle(
  plan: EditPlan,
  captionId: string,
  style: Partial<{ style: EditPlan["captions"][number]["style"]; pos: EditPlan["captions"][number]["pos"]; highlight: string | null }>,
): EditPlan {
  const next = clone(plan);
  for (const c of next.captions) {
    if (captionId !== "all" && c.id !== captionId) continue;
    if (style.style) c.style = style.style;
    if (style.pos) c.pos = style.pos;
    if (style.highlight === null) delete c.highlight;
    else if (style.highlight && c.text.includes(style.highlight)) c.highlight = style.highlight;
  }
  return next;
}

/** クリップの入り方（切り替え効果）を変える。null で外す。先頭のクリップには付けない */
export function setTransition(plan: EditPlan, clipId: string, transition: Transition | null): EditPlan {
  const i = plan.clips.findIndex((c) => c.id === clipId);
  if (i <= 0) return plan;
  const next = clone(plan);
  if (!transition || transition === "cut") delete next.clips[i].transition_in;
  else next.clips[i].transition_in = { type: transition, dur: next.clips[i].transition_in?.dur ?? 0.3 };
  return next;
}
