import type { CSSProperties } from "react";
import { AbsoluteFill, Html5Video, interpolate, Sequence, Series, useCurrentFrame, useVideoConfig } from "remotion";
import { captionMaxChars, type EditPlan, type Transition } from "@/lib/schemas/edit-plan";
import { AudioLayer } from "./audio";
import { Caption } from "./captions";
import { COLOR_FILTERS } from "./looks";
import { OverlayView } from "./overlays";

/**
 * 編集計画JSONを、そのまま動画として描く（Remotion）。
 * ブラウザでは Player で下書きを再生し、書き出し（S6）では同じ部品をサーバーで描画する。
 * 表現（S3b）: テロップのテンプレート・切り替え・寄り・色・画面要素・BGM・効果音。
 */
export type DraftVideoProps = {
  plan: EditPlan;
  /** asset id → 再生できるURL（プレビュー用の720p） */
  sources: Record<string, string>;
};

const toFrames = (sec: number, fps: number) => Math.max(1, Math.round(sec * fps));

export function totalFrames(plan: EditPlan) {
  return plan.clips.reduce((s, c) => s + toFrames(c.out - c.in, plan.canvas.fps), 0);
}

export function DraftVideo({ plan, sources }: DraftVideoProps) {
  const { fps, w } = plan.canvas;
  const total = totalFrames(plan);
  const look = plan.look;
  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      <AudioLayer plan={plan} totalFrames={total} />
      <CameraLayer plan={plan}>
        <AbsoluteFill style={{ filter: COLOR_FILTERS[look.color] }}>
          <Series>
            {plan.clips.map((c) => (
              // 次のカットの動画を1秒前から読み込んでおく（つなぎ目で一瞬止まる・黒くなるのを防ぐ）
              <Series.Sequence key={c.id} durationInFrames={toFrames(c.out - c.in, fps)} premountFor={fps}>
                <ClipView clip={c} src={sources[c.asset]} fps={fps} />
              </Series.Sequence>
            ))}
          </Series>
        </AbsoluteFill>
      </CameraLayer>
      {plan.effects
        .filter((e) => e.type === "flash")
        .map((e, i) => (
          <Sequence key={`f${i}`} from={Math.round(e.at * fps)} durationInFrames={toFrames(e.dur, fps)} layout="none">
            <Flash dur={toFrames(e.dur, fps)} />
          </Sequence>
        ))}
      {plan.captions.map((t) => (
        <Sequence key={t.id} from={Math.round(t.start * fps)} durationInFrames={toFrames(t.end - t.start, fps)} layout="none">
          <Caption
            text={t.text}
            style={t.style}
            pos={t.pos}
            highlight={t.highlight}
            template={look.caption_template}
            accent={look.accent}
            width={w}
            maxChars={captionMaxChars(plan.canvas)}
            durationInFrames={toFrames(t.end - t.start, fps)}
          />
        </Sequence>
      ))}
      {plan.overlays.map((o) => (
        <Sequence key={o.id} from={Math.round(o.start * fps)} durationInFrames={toFrames(o.end - o.start, fps)} layout="none">
          <OverlayView
            type={o.type}
            text={o.text}
            width={w}
            accent={look.accent}
            durationInFrames={toFrames(o.end - o.start, fps)}
            totalFrames={total}
            startFrame={Math.round(o.start * fps)}
          />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}

/** 寄り（zoom・push）と揺れ（shake）を、映像全体にかける。テロップには影響しない */
function CameraLayer({ plan, children }: { plan: EditPlan; children: React.ReactNode }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  let scale = 1;
  let dx = 0;
  let dy = 0;
  for (const e of plan.effects) {
    if (t < e.at || t > e.at + e.dur) continue;
    const local = t - e.at;
    if (e.type === "zoom") {
      // 0.15秒でぐっと寄って、そのまま保つ
      scale *= interpolate(local, [0, Math.min(0.15, e.dur)], [1, e.to ?? 1.15], { extrapolateRight: "clamp" });
    } else if (e.type === "push") {
      scale *= interpolate(local, [0, e.dur], [1, e.to ?? 1.08]);
    } else if (e.type === "shake") {
      const amp = interpolate(local, [0, e.dur], [14, 0]);
      dx += Math.sin(frame * 2.1) * amp;
      dy += Math.cos(frame * 1.7) * amp;
    }
  }
  return <AbsoluteFill style={{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }}>{children}</AbsoluteFill>;
}

function Flash({ dur }: { dur: number }) {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [0, 2, dur], [0, 0.85, 0], { extrapolateRight: "clamp" });
  return <AbsoluteFill style={{ background: "white", opacity: o, pointerEvents: "none" }} />;
}

/** クリップの入り方。前のクリップと重ねず、入ってくるクリップ側だけを動かす */
function enterStyle(type: Transition, p: number): CSSProperties {
  // p: 0（入り始め）→ 1（入り終わり）
  const e = 1 - Math.pow(1 - p, 3);
  switch (type) {
    case "fade":
      return { opacity: e };
    case "zoom_in":
      return { transform: `scale(${1.25 - 0.25 * e})` };
    case "zoom_out":
      return { transform: `scale(${0.85 + 0.15 * e})` };
    case "slide_left":
      return { transform: `translateX(${(1 - e) * 100}%)` };
    case "slide_up":
      return { transform: `translateY(${(1 - e) * 100}%)` };
    case "whip":
      return { transform: `translateX(${(1 - e) * 60}%)`, filter: `blur(${(1 - e) * 24}px)` };
    default:
      return {};
  }
}

/**
 * カットのつなぎ目で音がプツッと切れないよう、各カットの声の頭と終わりを短くフェードする（約0.08秒）。
 * 映像はそのまま切り替わるので、見た目のテンポは変わらない。
 */
export function clipVolumeAt(frame: number, clipFrames: number, fps: number): number {
  const fade = Math.max(1, Math.round(fps * 0.08));
  if (clipFrames <= fade * 2) return 1;
  const fromStart = frame / fade;
  const toEnd = (clipFrames - 1 - frame) / fade;
  return Math.max(0, Math.min(1, fromStart, toEnd));
}

function ClipView({ clip, src, fps }: { clip: EditPlan["clips"][number]; src: string | undefined; fps: number }) {
  const frame = useCurrentFrame();
  const tr = clip.transition_in;
  const trFrames = tr ? toFrames(tr.dur, fps) : 0;
  const p = trFrames ? Math.min(1, frame / trFrames) : 1;
  const enter = tr && tr.type !== "cut" && tr.type !== "flash" ? enterStyle(tr.type, p) : {};
  const brightness = clip.brightness && clip.brightness !== 1 ? `brightness(${clip.brightness})` : undefined;
  const flash = tr?.type === "flash" ? interpolate(frame, [0, 2, trFrames], [0, 0.85, 0], { extrapolateRight: "clamp" }) : 0;

  if (!src) {
    return (
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 48 }}>素材を読み込めませんでした</AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ ...enter, overflow: "hidden" }}>
      <Html5Video
        src={src}
        trimBefore={Math.round(clip.in * fps)}
        volume={(f) => clipVolumeAt(f, Math.round((clip.out - clip.in) * fps), fps)}
        style={{
          width: "100%",
          height: "100%",
          // 縦の画面に横の素材を入れるときは切り出す
          objectFit: clip.crop && clip.crop.mode !== "none" ? "cover" : "contain",
          // 顔（主役）の位置に合わせて切り出す
          objectPosition: clip.crop?.x !== undefined ? `${clip.crop.x * 100}% 50%` : undefined,
          transform: clip.crop?.zoom && clip.crop.zoom > 1 ? `scale(${clip.crop.zoom})` : undefined,
          filter: brightness,
        }}
        pauseWhenBuffering
      />
      {flash > 0 && <AbsoluteFill style={{ background: "white", opacity: flash }} />}
    </AbsoluteFill>
  );
}
