import { AbsoluteFill, Html5Video, Sequence, Series, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { EditPlan } from "@/lib/schemas/edit-plan";

/**
 * 編集計画JSONを、そのまま動画として描く（Remotion）。
 * ブラウザでは Player で下書きを再生し、書き出し（S6）では同じ部品をサーバーで描画する。
 * 表現パック（S3b）で、テロップのテンプレート・寄り・切り替え・色・音をここに足していく。
 */
export type DraftVideoProps = {
  plan: EditPlan;
  /** asset id → 再生できるURL（プレビュー用の720p） */
  sources: Record<string, string>;
};

const toFrames = (sec: number, fps: number) => Math.max(1, Math.round(sec * fps));

export function DraftVideo({ plan, sources }: DraftVideoProps) {
  const { fps } = plan.canvas;
  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      <Series>
        {plan.clips.map((c) => {
          const src = sources[c.asset];
          return (
            <Series.Sequence key={c.id} durationInFrames={toFrames(c.out - c.in, fps)}>
              {src ? (
                <Html5Video
                  src={src}
                  trimBefore={Math.round(c.in * fps)}
                  style={{
                    width: "100%",
                    height: "100%",
                    // 縦の画面に横の素材を入れるときは、真ん中を切り出す（顔の位置に合わせるのは S3b）
                    objectFit: c.crop && c.crop.mode !== "none" ? "cover" : "contain",
                    transform: c.crop?.zoom && c.crop.zoom > 1 ? `scale(${c.crop.zoom})` : undefined,
                  }}
                  pauseWhenBuffering
                />
              ) : (
                <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 48 }}>
                  素材を読み込めませんでした
                </AbsoluteFill>
              )}
            </Series.Sequence>
          );
        })}
      </Series>
      {plan.captions.map((t) => (
        <Sequence key={t.id} from={Math.round(t.start * fps)} durationInFrames={toFrames(t.end - t.start, fps)} layout="none">
          <Caption text={t.text} style={t.style} pos={t.pos} width={plan.canvas.w} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}

function Caption({ text, style, pos, width }: { text: string; style: string; pos: string; width: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // ふわっと大きくなって出る（テンプレートは S3b で10種に増やす）
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 180 }, durationInFrames: 8 });
  // 1行16字が画面幅（左右6%の余白を除く）に収まる大きさ
  const size = Math.round(width * 0.052);
  const top = pos === "top" ? "12%" : pos === "center" ? "45%" : undefined;
  const bottom = pos === "bottom" ? "16%" : undefined;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: "6%",
          right: "6%",
          top,
          bottom,
          textAlign: "center",
          transform: `scale(${0.85 + 0.15 * pop})`,
          opacity: pop,
        }}
      >
        <span
          style={{
            display: "inline-block",
            whiteSpace: "pre",
            fontFamily: '"Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif',
            fontWeight: 800,
            fontSize: size,
            lineHeight: 1.25,
            color: style === "emphasis" ? "#111" : "#fff",
            background: style === "emphasis" ? "#facc15" : "transparent",
            padding: style === "emphasis" ? "0.08em 0.35em" : 0,
            borderRadius: 12,
            WebkitTextStroke: style === "emphasis" ? undefined : `${Math.round(size * 0.12)}px #111`,
            paintOrder: "stroke fill",
            textShadow: style === "emphasis" ? undefined : "0 4px 12px rgba(0,0,0,0.45)",
          }}
        >
          {text}
        </span>
      </div>
    </AbsoluteFill>
  );
}
