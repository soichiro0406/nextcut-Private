"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** 下書きを最初から作り直す（前の版は残る） */
export function ReplanButton({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function replan() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/projects/${projectId}/replan`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body?.error?.message ?? "作り直せませんでした");
    router.refresh();
  }

  return (
    <div className="flex items-center justify-end gap-3">
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="button"
        onClick={replan}
        disabled={busy}
        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        {busy ? "予約しています…" : "下書きを作り直す"}
      </button>
    </div>
  );
}
