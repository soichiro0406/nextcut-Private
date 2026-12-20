import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT_FAMILY } from "./looks";

/** 画面要素（S3b）: 冒頭のタイトル・進行バー・最後の呼びかけ・商品名の帯 */
export function OverlayView({
  type,
  text,
  width,
  accent,
  durationInFrames,
  totalFrames,
  startFrame,
}: {
  type: "title" | "progress" | "cta" | "product";
  text?: string;
  width: number;
  accent: string;
  durationInFrames: number;
  totalFrames: number;
  startFrame: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 13, stiffness: 160 }, durationInFrames: 10 });
  const leave = interpolate(frame, [durationInFrames - 6, durationInFrames], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  if (type === "progress") {
    const p = (startFrame + frame) / Math.max(1, totalFrames);
    return (
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        <div style={{ position: "absolute", top: 0, left: 0, height: Math.max(6, width * 0.008), width: `${p * 100}%`, background: accent }} />
      </AbsoluteFill>
    );
  }

  const size = Math.round(width * (type === "title" ? 0.07 : 0.05));
  if (type === "title") {
    return (
      <AbsoluteFill style={{ pointerEvents: "none", alignItems: "center" }}>
        <div
          style={{
            marginTop: "14%",
            maxWidth: "88%",
            transform: `scale(${0.7 + 0.3 * enter})`,
            opacity: enter * leave,
            background: "#111",
            color: "#fff",
            fontFamily: FONT_FAMILY,
            fontWeight: 900,
            fontSize: size,
            lineHeight: 1.25,
            padding: "0.25em 0.6em",
            borderRadius: 16,
            borderBottom: `${Math.round(size * 0.12)}px solid ${accent}`,
            textAlign: "center",
            whiteSpace: "pre-wrap",
          }}
        >
          {text}
        </div>
      </AbsoluteFill>
    );
  }
  if (type === "product") {
    return (
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        <div
          style={{
            position: "absolute",
            left: 0,
            top: "62%",
            transform: `translateX(${(1 - enter) * -100}%)`,
            opacity: leave,
            background: "rgba(255,255,255,0.95)",
            borderLeft: `${Math.round(size * 0.35)}px solid ${accent}`,
            color: "#111",
            fontFamily: FONT_FAMILY,
            fontWeight: 800,
            fontSize: size,
            padding: "0.25em 0.8em 0.25em 0.6em",
            borderRadius: "0 999px 999px 0",
            boxShadow: "0 6px 18px rgba(0,0,0,0.25)",
          }}
        >
          {text}
        </div>
      </AbsoluteFill>
    );
  }
  // cta: 最後の呼びかけ（ぴょんと出て、少し弾む）
  const bounce = 1 + Math.sin(frame / 5) * 0.03;
  return (
    <AbsoluteFill style={{ pointerEvents: "none", alignItems: "center", justifyContent: "flex-end" }}>
      <div
        style={{
          marginBottom: "30%",
          transform: `scale(${(0.5 + 0.5 * enter) * bounce})`,
          opacity: leave,
          background: accent,
          color: "#111",
          fontFamily: FONT_FAMILY,
          fontWeight: 900,
          fontSize: size,
          padding: "0.35em 1em",
          borderRadius: 999,
          boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
        }}
      >
        {text ?? "フォローしてね"}
      </div>
    </AbsoluteFill>
  );
}
