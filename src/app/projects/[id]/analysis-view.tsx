import type { Filler, Retake, Scene, TimeRange, TranscriptWord } from "@/lib/schemas/analysis";

type A = { id: string; name: string; position: number; duration: number | null };
type T = { asset_id: string; text: string; words: TranscriptWord[]; silences: TimeRange[]; fillers: Filler[] };
type O = { asset_id: string; summary: string | null; scenes: Scene[]; issues: { start: number; end: number; kind: string; note: string }[] };
type P = { retakes: Retake[]; stats: Record<string, number> } | null;

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** スプリント2の分析結果（文字起こし・カット候補・見せ場・撮り直し候補）を表示する */
export function AnalysisView({ assets, transcripts, observations, analysis }: { assets: A[]; transcripts: T[]; observations: O[]; analysis: P }) {
  if (!transcripts.length && !observations.length && !analysis) return null;
  const nameOf = (id: string) => {
    const a = assets.find((x) => x.id === id);
    return a ? `${a.position + 1}. ${a.name}` : "素材";
  };
  const sorted = [...assets].sort((a, b) => a.position - b.position);

  return (
    <section className="space-y-4">
      {analysis && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["素材の合計", fmt(analysis.stats.total_sec ?? 0)],
            ["無音（カット候補）", `${analysis.stats.silence_sec ?? 0}秒`],
            ["言いよどみ", `${analysis.stats.fillers ?? 0}か所`],
            ["撮り直しの重複", `${analysis.stats.retakes ?? 0}か所`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-xs text-slate-500">{k}</p>
              <p className="text-lg font-semibold">{v}</p>
            </div>
          ))}
        </div>
      )}

      {analysis && analysis.retakes.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-semibold">撮り直しの重複（最後のテイクを残す候補）</h2>
          <ul className="mt-2 space-y-2 text-sm">
            {analysis.retakes.slice(0, 10).map((r, i) => (
              <li key={i} className="rounded bg-slate-50 p-2">
                <p>
                  <span className="mr-1 rounded bg-teal-50 px-1 text-xs text-brand">残す</span>
                  {r.keep.text}
                  <span className="ml-1 text-xs text-slate-400">
                    {nameOf(r.keep.asset)} {fmt(r.keep.start)}
                  </span>
                </p>
                {r.drop.map((d, j) => (
                  <p key={j} className="text-slate-400 line-through">
                    {d.text}
                    <span className="ml-1 text-xs no-underline">
                      {nameOf(d.asset)} {fmt(d.start)}
                    </span>
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}

      {sorted.map((a) => {
        const t = transcripts.find((x) => x.asset_id === a.id);
        const o = observations.find((x) => x.asset_id === a.id);
        if (!t && !o) return null;
        const highlights = o?.scenes.filter((s) => s.highlight) ?? [];
        return (
          <details key={a.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer font-semibold">
              {nameOf(a.id)}
              <span className="ml-2 text-xs font-normal text-slate-500">
                {t ? `無音${t.silences.length}・言いよどみ${t.fillers.length}` : "音声なし"}
                {o ? `・見せ場${highlights.length}` : ""}
              </span>
            </summary>
            {o?.summary && <p className="mt-2 text-sm text-slate-600">{o.summary}</p>}
            {highlights.length > 0 && (
              <ul className="mt-2 space-y-1 text-sm">
                {highlights.map((s, i) => (
                  <li key={i}>
                    <span className="mr-1 rounded bg-amber-50 px-1 text-xs text-amber-800">見せ場 {fmt(s.start)}</span>
                    {s.description}
                  </li>
                ))}
              </ul>
            )}
            {t && (
              <p className="mt-3 text-sm leading-7">
                {t.words.map((w, i) => {
                  const filler = t.fillers.some((f) => f.start === w.start && f.text === w.text);
                  return (
                    <span
                      key={i}
                      title={fmt(w.start)}
                      className={filler ? "text-slate-300 line-through" : w.conf < 0.6 ? "bg-yellow-100" : undefined}
                    >
                      {w.text}
                    </span>
                  );
                })}
              </p>
            )}
            {t && <p className="mt-2 text-xs text-slate-400">取り消し線は言いよどみ（カット候補）、黄色は聞き取りに自信がない部分です。</p>}
          </details>
        );
      })}
    </section>
  );
}
