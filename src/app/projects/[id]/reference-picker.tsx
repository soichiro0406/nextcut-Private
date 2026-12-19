"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { REFERENCE_STRENGTH_LABEL, REFERENCE_STRENGTHS, type ReferenceStrength } from "@/lib/schemas/reference";

type Ref = { id: string; title: string };

/** F16: このプロジェクトで使うお手本と寄せ具合を選ぶ */
export function ReferencePicker({
  projectId,
  references,
  currentId,
  currentStrength,
}: {
  projectId: string;
  references: Ref[];
  currentId: string | null;
  currentStrength: ReferenceStrength;
}) {
  const router = useRouter();
  const [refId, setRefId] = useState(currentId ?? "");
  const [strength, setStrength] = useState<ReferenceStrength>(currentStrength);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const changed = refId !== (currentId ?? "") || strength !== currentStrength;

  async function save() {
    setSaving(true);
    setMessage(null);
    const res = await fetch(`/api/projects/${projectId}/reference`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reference_style_id: refId || null, reference_strength: strength }),
    });
    const body = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return setMessage(body?.error?.message ?? "保存できませんでした");
    setMessage(body.replanning ? "この設定で下書きを作り直しています" : "保存しました");
    router.refresh();
  }

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">お手本</h2>
        <Link href="/references" className="text-sm text-brand">
          お手本を追加・見る
        </Link>
      </div>
      {references.length === 0 ? (
        <p className="text-sm text-slate-500">
          まだお手本がありません。「この人みたいに編集してほしい」YouTube の動画を登録すると、その編集の型に寄せて下書きを作ります。
        </p>
      ) : (
        <>
          <select value={refId} onChange={(e) => setRefId(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="">お手本を使わない</option>
            {references.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
          {refId && (
            <div className="flex gap-2">
              {REFERENCE_STRENGTHS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStrength(s)}
                  className={`flex-1 rounded-lg border px-2 py-2 text-sm ${strength === s ? "border-brand bg-teal-50 text-brand" : "border-slate-200 text-slate-600"}`}
                >
                  {REFERENCE_STRENGTH_LABEL[s]}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            disabled={!changed || saving}
            onClick={save}
            className="w-full rounded-lg bg-brand px-4 py-2 font-semibold text-white disabled:opacity-40"
          >
            {saving ? "保存中…" : "この設定にする"}
          </button>
        </>
      )}
      {message && <p className="text-sm text-slate-600">{message}</p>}
      <p className="text-xs text-slate-400">お手本の内容（セリフ・音楽・映像）はコピーしません。編集のリズムや構成だけを参考にします。</p>
    </section>
  );
}
