"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** 分析中のお手本があるあいだ、5秒ごとに読み直す */
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}

export function DeleteReferenceButton({ id }: { id: string }) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  async function remove() {
    if (!armed) return setArmed(true);
    await fetch(`/api/references/${id}`, { method: "DELETE" });
    router.refresh();
  }
  return (
    <button type="button" onClick={remove} onBlur={() => setArmed(false)} className="shrink-0 text-xs text-slate-400 hover:text-red-700">
      {armed ? "もう一度押すと削除" : "削除"}
    </button>
  );
}
