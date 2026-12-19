import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { CaptionTemplate } from "@/lib/schemas/edit-plan";
import { FONT_FAMILY } from "./looks";

/**
 * テロップのテンプレート10種（S3b）。どれも1行16字が画面幅に収まる大きさで描く。
 * highlight（強調する語）は差し色で大きく見せる。
 */
export type CaptionProps = {
  text: string;
  style: "normal" | "emphasis" | "subtle";
  pos: "top" | "center" | "bottom";
  highlight?: string;
  template: CaptionTemplate;
  accent: string;
  width: number;
  /** 1行の最大文字数（縦の画面は12字、横は16字）。この字数が画面幅に収まる大きさで描く */
  maxChars: number;
  durationInFrames: number;
};

export const CAPTION_TEMPLATE_LABEL: Record<CaptionTemplate, string> = {
  simple: "シンプル",
  pop: "ポップ",
  beauty: "ビューティー",
  bold_yellow: "黄色太字",
  box_black: "黒帯",
  pastel: "パステル",
  neon: "ネオン",
  karaoke: "カラオケ",
  typewriter: "タイプ",
  outline_color: "カラー縁取り",
};

function splitHighlight(text: string, highlight?: string): { t: string; hl: boolean }[] {
  if (!highlight || !text.includes(highlight)) return [{ t: text, hl: false }];
  const i = text.indexOf(highlight);
  return [
    { t: text.slice(0, i), hl: false },
    { t: highlight, hl: true },
    { t: text.slice(i + highlight.length), hl: false },
  ].filter((p) => p.t);
}

export function Caption(props: CaptionProps) {
  const { text, style, pos, highlight, template, accent, width, maxChars, durationInFrames } = props;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const size = Math.round(((width * 0.86) / (maxChars + 1)) * (style === "subtle" ? 0.85 : 1));
  const enter = spring({ frame, fps, config: { damping: 14, stiffness: 180 }, durationInFrames: 8 });
  const fadeIn = interpolate(frame, [0, 4], [0, 1], { extrapolateRight: "clamp" });
  const chars = [...text];
  const progress = interpolate(frame, [0, Math.max(1, durationInFrames * 0.85)], [0, 1], { extrapolateRight: "clamp" });

  const stroke = (color: string, ratio = 0.12): CSSProperties => ({
    WebkitTextStroke: `${Math.max(2, Math.round(size * ratio))}px ${color}`,
    paintOrder: "stroke fill",
  });
  const base: CSSProperties = { fontFamily: FONT_FAMILY, fontWeight: 800, fontSize: size, lineHeight: 1.3, whiteSpace: "pre" };
  const emphasisScale = style === "emphasis" ? 1.12 : 1;

  let box: CSSProperties = {};
  let textStyle: CSSProperties = {};
  let hlStyle: CSSProperties = { color: accent, fontSize: size * 1.15 };
  let transform = "";
  let opacity = fadeIn;
  let content: ReactNode = null;

  switch (template) {
    case "simple":
      textStyle = { color: "#fff", textShadow: "0 2px 8px rgba(0,0,0,0.75)", fontWeight: 700 };
      break;
    case "pop":
      textStyle = { color: "#fff", ...stroke("#111"), textShadow: "0 4px 12px rgba(0,0,0,0.45)" };
      transform = `scale(${(0.8 + 0.2 * enter) * emphasisScale})`;
      opacity = enter;
      break;
    case "beauty":
      box = { background: "rgba(255,255,255,0.92)", borderRadius: size, padding: "0.12em 0.6em", boxShadow: "0 6px 20px rgba(236,72,153,0.25)" };
      textStyle = { color: "#9d174d", fontWeight: 700 };
      hlStyle = { color: "#db2777", fontSize: size * 1.12 };
      transform = `translateY(${(1 - enter) * size * 0.4}px)`;
      opacity = enter;
      break;
    case "bold_yellow":
      textStyle = { color: "#fde047", ...stroke("#111", 0.14), fontWeight: 900 };
      hlStyle = { color: "#fff", fontSize: size * 1.15 };
      transform = `scale(${(0.9 + 0.1 * enter) * emphasisScale})`;
      break;
    case "box_black":
      box = { background: "rgba(0,0,0,0.82)", borderRadius: 8, padding: "0.1em 0.45em" };
      textStyle = { color: "#fff", fontWeight: 700 };
      transform = `translateX(${(1 - enter) * -size * 0.5}px)`;
      opacity = enter;
      break;
    case "pastel":
      textStyle = { color: "#fff", ...stroke("#a78bfa", 0.14), textShadow: "0 3px 0 #f9a8d4" };
      transform = `scale(${0.85 + 0.15 * enter}) rotate(${(1 - enter) * -3}deg)`;
      opacity = enter;
      break;
    case "neon":
      textStyle = { color: "#ecfeff", textShadow: `0 0 6px ${accent}, 0 0 16px ${accent}, 0 0 32px ${accent}` };
      hlStyle = { color: "#fff", fontSize: size * 1.15 };
      opacity = fadeIn * (0.85 + 0.15 * Math.sin(frame / 3));
      break;
    case "karaoke": {
      // 話す速さに合わせて、左から色が変わっていく
      const shown = Math.round(chars.length * progress);
      textStyle = { ...stroke("#111") };
      content = chars.map((c, i) => (
        <span key={i} style={{ color: i < shown ? accent : "#fff" }}>
          {c}
        </span>
      ));
      break;
    }
    case "typewriter": {
      const shown = Math.max(1, Math.ceil(chars.length * Math.min(1, progress * 1.6)));
      box = { background: "rgba(255,255,255,0.95)", borderRadius: 6, padding: "0.1em 0.4em" };
      textStyle = { color: "#111", fontWeight: 700 };
      content = (
        <>
          {chars.slice(0, shown).join("")}
          <span style={{ opacity: 0 }}>{chars.slice(shown).join("")}</span>
        </>
      );
      break;
    }
    case "outline_color":
      textStyle = { color: "#fff", ...stroke(accent, 0.16), textShadow: "0 4px 0 rgba(0,0,0,0.35)" };
      hlStyle = { color: accent, ...stroke("#fff", 0.14), fontSize: size * 1.15 };
      transform = `translateY(${Math.sin(Math.min(1, frame / 8) * Math.PI) * -size * 0.15}px) scale(${emphasisScale})`;
      break;
  }

  if (!content) {
    content = splitHighlight(text, highlight).map((p, i) =>
      p.hl ? (
        <span key={i} style={hlStyle}>
          {p.t}
        </span>
      ) : (
        <span key={i}>{p.t}</span>
      ),
    );
  }

  const top = pos === "top" ? "12%" : pos === "center" ? "44%" : undefined;
  const bottom = pos === "bottom" ? "16%" : undefined;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={{ position: "absolute", left: "6%", right: "6%", top, bottom, textAlign: "center", opacity, transform }}>
        <span style={{ display: "inline-block", ...base, ...box, ...textStyle }}>{content}</span>
      </div>
    </AbsoluteFill>
  );
}
