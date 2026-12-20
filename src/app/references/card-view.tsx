import type { ReferenceCard } from "@/lib/schemas/reference";

const PART: Record<string, string> = {
  hook: "つかみ",
  intro: "あいさつ・前置き",
  problem: "悩み",
  main: "本題",
  demo: "実演",
  review: "使用感",
  summary: "まとめ",
  cta: "呼びかけ",
  other: "その他",
};
const LEVEL: Record<string, string> = {
  tight: "強め",
  normal: "ふつう",
  loose: "ゆったり",
  full: "ほぼ全文",
  key_points: "要点だけ",
  minimal: "最小限",
  none: "なし",
  low: "少なめ",
  mid: "ふつう",
  high: "多め",
  quiet: "控えめ",
  prominent: "目立つ",
  few: "少し",
  many: "多い",
  top: "上",
  center: "中央",
  bottom: "下",
};
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** お手本カードの表示。根拠の場面は YouTube のその秒へのリンクにする */
export function ReferenceCardView({ card, urls }: { card: ReferenceCard; urls: string[] }) {
  const rows: [string, string][] = [
    ["冒頭のつかみ", `${card.hook.seconds}秒・${card.hook.description}`],
    ["テンポ", `平均${card.pacing.avg_cut_sec}秒でカット・間の詰め方は${LEVEL[card.pacing.silence_trim]}`],
    ["テロップ", `${LEVEL[card.captions.density]}・${LEVEL[card.captions.position]}・${card.captions.emphasis}`],
    ["寄り（ズーム）", LEVEL[card.visuals.zoom_frequency]],
    ["映っているもの", `商品・手元 ${pct(card.visuals.product_shot_ratio)}・顔 ${pct(card.visuals.face_ratio)}`],
    ["切り替え", card.visuals.transitions],
    ["音", `BGM ${LEVEL[card.audio.bgm]}・効果音 ${LEVEL[card.audio.sound_effects]}`],
    ["長さ", `約${Math.round(card.length.total_sec)}秒（${card.length.format === "short" ? "ショート" : "長尺"}）`],
    ["終わり方", card.ending],
  ];
  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-700">{card.summary}</p>
      <div>
        <p className="mb-1 text-xs text-slate-500">構成</p>
        <div className="flex h-6 overflow-hidden rounded">
          {card.structure.map((s, i) => (
            <div
              key={i}
              title={s.description}
              style={{ width: pct(Math.max(0.04, s.share)) }}
              className={`flex items-center justify-center truncate px-1 text-[10px] text-white ${["bg-slate-800", "bg-slate-600", "bg-teal-700", "bg-teal-500", "bg-slate-500"][i % 5]}`}
            >
              {PART[s.part]}
            </div>
          ))}
        </div>
      </div>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-500">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {card.evidence.length > 0 && (
        <div>
          <p className="mb-1 text-xs text-slate-500">根拠の場面</p>
          <ul className="space-y-0.5">
            {card.evidence.map((e, i) => {
              const url = urls[e.video - 1];
              const label = `${e.video}本目 ${Math.floor(e.at / 60)}:${String(Math.floor(e.at % 60)).padStart(2, "0")}`;
              return (
                <li key={i}>
                  {url ? (
                    <a href={`${url}&t=${Math.floor(e.at)}s`} target="_blank" rel="noreferrer" className="text-brand underline">
                      {label}
                    </a>
                  ) : (
                    label
                  )}{" "}
                  {e.note}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
