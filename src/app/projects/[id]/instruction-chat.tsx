"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

export type Instruction = {
  id: string;
  text: string;
  target: { clip?: string; caption?: string } | null;
  status: "pending" | "running" | "applied" | "question" | "cannot" | "failed";
  understanding: string | null;
  question: { text: string; options: string[] } | null;
  message: string | null;
  outcome: "adopted" | "undone" | "adjusted" | null;
  remember: "always" | "this_only" | null;
  from_version: number;
  to_version: number | null;
  created_at: string;
};

const CHIPS = ["テンポよくして", "テロップを少なめに", "冒頭をもっと強く", "BGMを変えて", "全体を明るく"];
const SLOW_MS = 45_000;

/**
 * 指示チャット（F17）: 言葉で下書きを直す。
 * 送ると処理係がAIで直して新しい版を作り、画面の下書きが切り替わる。採用・元に戻す・「次からも」の答えはカルテの材料になる。
 */
export function InstructionChat({
  projectId,
  version,
  ready,
  initial,
  places,
}: {
  projectId: string;
  version: number;
  ready: boolean;
  initial: Instruction[];
  /** 場所を指して指示するための候補（カット・テロップ） */
  places: { value: string; label: string }[];
}) {
  const router = useRouter();
  const [items, setItems] = useState<Instruction[]>(initial);
  const [text, setText] = useState("");
  const [place, setPlace] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);

  const listRef = useRef<HTMLOListElement>(null);
  const busy = items.some((i) => i.status === "pending" || i.status === "running");
  const ordered = [...items].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const latest = ordered.at(-1);

  // 新しいやりとりが見えるように、一番下までスクロールする
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [items]);

  const reload = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}/instructions`, { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { instructions: Instruction[] };
    setItems(body.instructions);
    return body.instructions;
  }, [projectId]);

  // 処理中は2秒ごとに確かめ、直し終わったら画面の下書きを新しい版にする
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const timer = setInterval(async () => {
      setSlow(Date.now() - started > SLOW_MS);
      const list = await reload();
      const done = list && !list.some((i) => i.status === "pending" || i.status === "running");
      if (done) {
        setSlow(false);
        if (list.some((i) => i.status === "applied" && i.to_version && i.to_version > version)) router.refresh();
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [busy, reload, router, version]);

  async function send(message: string) {
    const value = message.trim();
    if (!value || busy || sending) return;
    setSending(true);
    setError(null);
    const [kind, id] = place.split(":");
    const res = await fetch(`/api/projects/${projectId}/instructions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: value, base_version: version, ...(id && { target: { [kind]: id } }) }),
    });
    const body = await res.json().catch(() => ({}));
    setSending(false);
    if (!res.ok) return setError(body?.error?.message ?? "送れませんでした");
    setText("");
    setPlace("");
    setItems((prev) => [body.instruction as Instruction, ...prev]);
  }

  async function feedback(ins: Instruction, payload: { outcome?: "adopted" | "undone"; remember?: "always" | "this_only" }) {
    setError(null);
    const res = await fetch(`/api/projects/${projectId}/instructions/${ins.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body?.error?.message ?? "記録できませんでした");
    await reload();
    if (payload.outcome === "undone") router.refresh();
  }

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <h2 className="font-semibold">言葉で直す</h2>
        <p className="text-sm text-slate-500">思ったことをそのまま書いてください。AIが下書きを直して、すぐに見られます。</p>
      </div>

      {ordered.length > 0 && (
        <ol ref={listRef} className="max-h-96 space-y-3 overflow-y-auto">
          {ordered.map((ins) => (
            <li key={ins.id} className="space-y-1.5">
              <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-3 py-2 text-sm text-white">
                {ins.target?.clip && <span className="mr-1 opacity-80">［{ins.target.clip}］</span>}
                {ins.target?.caption && <span className="mr-1 opacity-80">［{ins.target.caption}］</span>}
                {ins.text}
              </p>
              <Reply ins={ins} isLatest={ins.id === latest?.id} slow={slow} onAnswer={send} onFeedback={feedback} />
            </li>
          ))}
        </ol>
      )}

      {!ready ? (
        <p className="text-sm text-slate-500">下書きができたら、ここから指示できます。</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                disabled={busy || sending}
                onClick={() => setText(c)}
                className="rounded-full border border-slate-300 px-3 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {c}
              </button>
            ))}
          </div>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={500}
              rows={2}
              disabled={busy}
              placeholder="どう直したい？（例: 最初の3秒で商品を見せて／テロップは黄色で大きめ）"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
            />
            <div className="flex items-center gap-2">
              <select
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                disabled={busy}
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
                aria-label="場所を選ぶ"
              >
                <option value="">場所: 全体</option>
                {places.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy || sending || !text.trim()}
                className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {busy ? "直しています…" : "送る"}
              </button>
            </div>
          </form>
        </>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </section>
  );
}

function Reply({
  ins,
  isLatest,
  slow,
  onAnswer,
  onFeedback,
}: {
  ins: Instruction;
  isLatest: boolean;
  slow: boolean;
  onAnswer: (text: string) => void;
  onFeedback: (ins: Instruction, payload: { outcome?: "adopted" | "undone"; remember?: "always" | "this_only" }) => void;
}) {
  const bubble = "w-fit max-w-[85%] rounded-2xl rounded-bl-sm bg-slate-100 px-3 py-2 text-sm text-slate-800";
  if (ins.status === "pending" || ins.status === "running") {
    return (
      <p className={`${bubble} text-slate-500`}>
        直しています…
        {slow && isLatest && <span className="block text-xs">時間がかかっています。パソコンの処理係（npm run worker）が動いているか確かめてください。</span>}
      </p>
    );
  }
  if (ins.status === "question" && ins.question) {
    return (
      <div className={bubble}>
        <p>{ins.question.text}</p>
        {isLatest && (
          <div className="mt-2 flex flex-wrap gap-2">
            {ins.question.options.map((o) => (
              <button key={o} type="button" onClick={() => onAnswer(o)} className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs hover:bg-slate-50">
                {o}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (ins.status === "cannot" || ins.status === "failed") {
    return <p className={bubble}>{ins.understanding && ins.status === "cannot" ? `${ins.understanding} ` : ""}{ins.message ?? "直せませんでした"}</p>;
  }
  // applied
  return (
    <div className={bubble}>
      <p>{ins.understanding}</p>
      {ins.message && <p className="mt-1 text-xs text-slate-500">{ins.message}</p>}
      {ins.outcome === "undone" && <p className="mt-1 text-xs text-slate-500">元に戻しました</p>}
      {isLatest && !ins.outcome && (
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => onFeedback(ins, { outcome: "adopted" })} className="rounded-lg bg-brand px-3 py-1 text-xs font-medium text-white">
            採用
          </button>
          <button type="button" onClick={() => onFeedback(ins, { outcome: "undone" })} className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs">
            元に戻す
          </button>
        </div>
      )}
      {ins.outcome === "adopted" && !ins.remember && (
        <div className="mt-2">
          <p className="text-xs text-slate-600">次の動画からもこうしますか？</p>
          <div className="mt-1 flex gap-2">
            <button type="button" onClick={() => onFeedback(ins, { remember: "always" })} className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs">
              はい
            </button>
            <button type="button" onClick={() => onFeedback(ins, { remember: "this_only" })} className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs">
              この動画だけ
            </button>
          </div>
        </div>
      )}
      {ins.remember === "always" && <p className="mt-1 text-xs text-slate-500">あなたの好みとして覚えました</p>}
    </div>
  );
}
