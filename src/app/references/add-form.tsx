"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MAX_REFERENCE_URLS, parseYouTubeUrl } from "@/lib/schemas/reference";

export function AddReferenceForm() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const lines = text.split(/\s+/).filter(Boolean);
  const problems = lines.map((l, i) => ({ i, r: parseYouTubeUrl(l) })).filter((x) => !x.r.ok);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!lines.length) return setError("YouTube の動画URLを貼ってください");
    if (lines.length > MAX_REFERENCE_URLS) return setError(`URLは${MAX_REFERENCE_URLS}本までです`);
    if (problems.length) {
      const p = problems[0];
      return setError(`${p.i + 1}本目: ${p.r.ok ? "" : p.r.reason}`);
    }
    setSending(true);
    const res = await fetch("/api/references", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: title || undefined, urls: lines }),
    });
    const body = await res.json().catch(() => ({}));
    setSending(false);
    if (!res.ok) return setError(body?.error?.message ?? "登録できませんでした");
    setTitle("");
    setText("");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-semibold">お手本を追加</h2>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="名前（例: ○○さん風・テンポ速め）"
        maxLength={60}
        className="w-full rounded-lg border border-slate-300 px-3 py-2"
      />
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder={"YouTube の動画URL（1行に1本、5本まで）\nhttps://youtube.com/shorts/…"}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
      />
      <p className="text-xs text-slate-500">
        公開されている動画だけ読み込めます（限定公開・非公開・TikTok は不可）。同じ人の動画を3本ほど入れると、その人の型がはっきりします。
      </p>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button disabled={sending} className="w-full rounded-lg bg-brand px-4 py-2 font-semibold text-white disabled:opacity-40">
        {sending ? "登録中…" : "登録して分析する"}
      </button>
    </form>
  );
}
