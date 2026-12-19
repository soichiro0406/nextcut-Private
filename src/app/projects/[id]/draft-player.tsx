"use client";

import { Player } from "@remotion/player";
import type { EditPlan } from "@/lib/schemas/edit-plan";
import { DraftVideo, totalFrames } from "@/remotion/DraftVideo";

/** 下書きの再生（F03）。編集計画JSONを、その場で Remotion Player が描く */
export function DraftPlayer({ plan, sources, notes }: { plan: EditPlan; sources: Record<string, string>; notes: string[] }) {
  const { w, h, fps } = plan.canvas;
  const total = totalFrames(plan);
  const vertical = h > w;
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">下書き</h2>
        <p className="text-xs text-slate-500">
          {(total / fps).toFixed(1)}秒・{plan.clips.length}カット・テロップ{plan.captions.length}個
        </p>
      </div>
      <div className={vertical ? "mx-auto w-full max-w-[360px]" : "w-full"}>
        <Player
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
      {notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-400">
        今はAIを使わない自動の下書きです（話している部分をつなぎ、テロップ・寄り・切り替え・タイトル・BGM・効果音を付けています）。話の流れでの並べ替えは、AI版で入ります。声のノイズ除去は、この更新の後にアップロードした素材から効きます。
      </p>
    </section>
  );
}
