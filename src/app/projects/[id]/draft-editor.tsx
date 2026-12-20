"use client";

import { Player, type PlayerRef } from "@remotion/player";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { BGM_IDS, BGM_TRACKS } from "@/lib/audio-library";
import {
  clearSfx,
  clipHasZoom,
  clipStartSec,
  deleteCaption,
  deleteClip,
  moveClip,
  setBgm,
  setCaptionText,
  setLook,
  toggleClipZoom,
} from "@/lib/plan-edit";
import { CAPTION_TEMPLATES, COLOR_PRESETS, type ColorPreset, type EditPlan, validatePlanRules } from "@/lib/schemas/edit-plan";
import { CAPTION_TEMPLATE_LABEL } from "@/remotion/captions";
import { DraftVideo, totalFrames } from "@/remotion/DraftVideo";

const COLOR_LABEL: Record<ColorPreset, string> = {
  natural: "そのまま",
  bright: "明るく",
  warm: "あたたかい",
  cool: "すっきり",
  beauty: "美肌",
  vivid: "あざやか",
  mono: "モノクロ",
};
const MAX_UNDO = 50;
const SOURCE_LABEL: Record<string, string> = { rules: "自動", ai: "AI", user: "手直し", instruction: "指示" };

type Version = { version: number; source: string; created_at: string };

/**
 * 下書きの再生と、簡易エディタ（F04）。
 * 直すたびに画面の下書きがすぐ変わり、「保存」で新しい版になる。直した内容は記録され、カルテの材料になる。
 */
export function DraftEditor({
  projectId,
  version,
  plan: initialPlan,
  sources,
  notes,
  assetNames,
  versions,
}: {
  projectId: string;
  version: number;
  plan: EditPlan;
  sources: Record<string, string>;
  notes: string[];
  assetNames: Record<string, string>;
  versions: Version[];
}) {
  const router = useRouter();
  const player = useRef<PlayerRef>(null);
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState<EditPlan[]>([initialPlan]);
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const plan = history[index];
  const dirty = index > 0;

  const { w, h, fps } = plan.canvas;
  const total = totalFrames(plan);
  const vertical = h > w;
  const issues = useMemo(() => validatePlanRules(plan), [plan]);

  function apply(next: EditPlan) {
    if (next === plan) return;
    const kept = history.slice(0, index + 1);
    const trimmed = [...kept, next].slice(-(MAX_UNDO + 1));
    setHistory(trimmed);
    setIndex(trimmed.length - 1);
    setMessage(null);
  }
  const seek = (sec: number) => player.current?.seekTo(Math.round(sec * fps));

  async function post(body: unknown, ok: string) {
    setSaving(true);
    setMessage(null);
    const res = await fetch(`/api/projects/${projectId}/plans`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return setMessage(data?.error?.message ?? "保存できませんでした");
    setMessage(ok.replace("{v}", String(data.version)));
    setEditing(false);
    router.refresh();
  }

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">
          下書き <span className="text-xs font-normal text-slate-500">版{version}</span>
        </h2>
        <p className="text-xs text-slate-500">
          {(total / fps).toFixed(1)}秒・{plan.clips.length}カット・テロップ{plan.captions.length}個
        </p>
      </div>
      <div className={vertical ? "mx-auto w-full max-w-[360px]" : "w-full"}>
        <Player
          ref={player}
          component={DraftVideo}
          inputProps={{ plan, sources }}
          durationInFrames={total}
          compositionWidth={w}
          compositionHeight={h}
          fps={fps}
          controls
          clickToPlay
          style={{ width: "100%", aspectRatio: `${w} / ${h}`, borderRadius: 12, overflow: "hidden" }}
          acknowledgeRemotionLicense
        />
      </div>

      {!editing ? (
        <>
          {notes.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
              {notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <button type="button" onClick={() => setEditing(true)} className="w-full rounded-lg border border-brand px-4 py-2 font-semibold text-brand">
            自分で直す
          </button>
          {message && <p className="text-sm text-slate-600">{message}</p>}
          {versions.length > 1 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-slate-500">前の版（{versions.length}）</summary>
              <ul className="mt-2 divide-y divide-slate-100">
                {versions.map((v) => (
                  <li key={v.version} className="flex items-center justify-between py-1.5">
                    <span>
                      版{v.version}・{SOURCE_LABEL[v.source] ?? v.source}
                      <span className="ml-2 text-xs text-slate-400">{new Date(v.created_at).toLocaleString("ja-JP")}</span>
                    </span>
                    {v.version === version ? (
                      <span className="text-xs text-brand">表示中</span>
                    ) : (
                      <button type="button" disabled={saving} onClick={() => post({ action: "restore", version: v.version }, "版{v}として戻しました")} className="text-xs text-brand underline">
                        この版に戻す
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="text-xs text-slate-400">
            今はAIを使わない自動の下書きです（話している部分をつなぎ、テロップ・寄り・切り替え・タイトル・BGM・効果音を付けています）。話の流れでの並べ替えは、AI版で入ります。
          </p>
        </>
      ) : (
        <div className="space-y-4">
          <div className="sticky top-0 z-10 flex gap-2 bg-white py-1">
            <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)} className="rounded-lg border px-3 py-1.5 text-sm disabled:opacity-30">
              ↶ 戻す
            </button>
            <button type="button" disabled={index === history.length - 1} onClick={() => setIndex(index + 1)} className="rounded-lg border px-3 py-1.5 text-sm disabled:opacity-30">
              ↷ やり直す
            </button>
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => {
                setHistory([initialPlan]);
                setIndex(0);
                setEditing(false);
              }}
              className="rounded-lg px-3 py-1.5 text-sm text-slate-500"
            >
              やめる
            </button>
            <button
              type="button"
              disabled={!dirty || saving || issues.length > 0}
              onClick={() => post({ action: "save", base_version: version, plan }, "版{v}として保存しました")}
              className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
          {issues.length > 0 && <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">{issues[0].message}</p>}
          {message && <p className="text-sm text-red-700">{message}</p>}

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">見た目</legend>
            <label className="flex items-center gap-2 text-sm">
              <span className="w-20 text-slate-500">テロップ</span>
              <select
                value={plan.look.caption_template}
                onChange={(e) => apply(setLook(plan, { caption_template: e.target.value as (typeof CAPTION_TEMPLATES)[number] }))}
                className="flex-1 rounded border border-slate-300 px-2 py-1"
              >
                {CAPTION_TEMPLATES.map((t) => (
                  <option key={t} value={t}>
                    {CAPTION_TEMPLATE_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="w-20 text-slate-500">色</span>
              <select value={plan.look.color} onChange={(e) => apply(setLook(plan, { color: e.target.value as ColorPreset }))} className="flex-1 rounded border border-slate-300 px-2 py-1">
                {COLOR_PRESETS.map((c) => (
                  <option key={c} value={c}>
                    {COLOR_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="w-20 text-slate-500">BGM</span>
              <select value={plan.audio.bgm ?? ""} onChange={(e) => apply(setBgm(plan, e.target.value || null))} className="flex-1 rounded border border-slate-300 px-2 py-1">
                <option value="">なし</option>
                {BGM_IDS.map((b) => (
                  <option key={b} value={b}>
                    {BGM_TRACKS[b].label}
                  </option>
                ))}
              </select>
            </label>
            {plan.audio.sfx.length > 0 && (
              <button type="button" onClick={() => apply(clearSfx(plan))} className="text-sm text-slate-600 underline">
                効果音をすべて消す（{plan.audio.sfx.length}か所）
              </button>
            )}
          </fieldset>

          <fieldset className="space-y-1">
            <legend className="text-sm font-semibold">カット（再生順）</legend>
            <ul className="divide-y divide-slate-100 rounded border border-slate-200">
              {plan.clips.map((c, i) => (
                <li key={c.id} className="flex items-center gap-2 px-2 py-1.5 text-sm">
                  <button type="button" onClick={() => seek(clipStartSec(plan, c.id))} className="min-w-0 flex-1 truncate text-left">
                    <span className="mr-1 text-slate-400">{i + 1}</span>
                    {assetNames[c.asset] ?? "素材"} {c.in.toFixed(1)}〜{c.out.toFixed(1)}秒
                  </button>
                  <button type="button" title="寄り" onClick={() => apply(toggleClipZoom(plan, c.id))} className={`rounded px-1.5 text-xs ${clipHasZoom(plan, c.id) ? "bg-teal-50 text-brand" : "text-slate-400"}`}>
                    寄り
                  </button>
                  <button type="button" aria-label="上へ" disabled={i === 0} onClick={() => apply(moveClip(plan, c.id, -1))} className="px-1 disabled:opacity-20">
                    ↑
                  </button>
                  <button type="button" aria-label="下へ" disabled={i === plan.clips.length - 1} onClick={() => apply(moveClip(plan, c.id, 1))} className="px-1 disabled:opacity-20">
                    ↓
                  </button>
                  <button type="button" disabled={plan.clips.length <= 1} onClick={() => apply(deleteClip(plan, c.id))} className="px-1 text-xs text-red-600 disabled:opacity-20">
                    削除
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>

          <fieldset className="space-y-1">
            <legend className="text-sm font-semibold">テロップ</legend>
            <ul className="space-y-1">
              {plan.captions.map((c) => (
                <li key={`${c.id}-${index}`} className="flex items-center gap-2 text-sm">
                  <button type="button" onClick={() => seek(c.start)} className="w-12 shrink-0 text-left text-xs text-slate-400">
                    {c.start.toFixed(1)}秒
                  </button>
                  <input
                    defaultValue={c.text}
                    onBlur={(e) => e.target.value !== c.text && apply(setCaptionText(plan, c.id, e.target.value))}
                    className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1"
                  />
                  <button type="button" onClick={() => apply(deleteCaption(plan, c.id))} className="text-xs text-red-600">
                    削除
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-xs text-slate-400">文字を直したら、ほかの場所を押すと反映されます。直した内容は、次からの下書きに活かします。</p>
          </fieldset>
        </div>
      )}
    </section>
  );
}
