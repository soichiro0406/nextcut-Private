import Link from "next/link";
import { redirect } from "next/navigation";
import { ReferenceCard } from "@/lib/schemas/reference";
import { getUser } from "@/lib/supabase/server";
import { AddReferenceForm } from "./add-form";
import { ReferenceCardView } from "./card-view";
import { AutoRefresh, DeleteReferenceButton } from "./controls";

/** F16 お手本ライブラリ: 登録したお手本と、AIが作ったお手本カード */
export default async function ReferencesPage() {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login?next=/references");

  const { data: refs } = await supabase
    .from("reference_styles")
    .select("id, title, source_urls, status, card, error, created_at")
    .order("created_at", { ascending: false })
    .limit(50);
  const busy = (refs ?? []).some((r) => r.status === "queued" || r.status === "analyzing");

  return (
    <div className="space-y-6">
      <div>
        <Link href="/projects" className="text-sm text-slate-500">
          ← マイ動画
        </Link>
        <h1 className="mt-2 text-2xl font-bold">お手本</h1>
        <p className="text-sm text-slate-500">「この人みたいに編集してほしい」YouTube の動画を登録すると、AIが編集の型をカードにまとめます。</p>
      </div>

      <AddReferenceForm />
      {busy && <AutoRefresh />}

      {(refs ?? []).map((r) => {
        const card = r.card ? ReferenceCard.safeParse(r.card) : null;
        return (
          <section key={r.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-semibold">{r.title}</h2>
                <ul className="mt-1 space-y-0.5 text-xs text-slate-500">
                  {(r.source_urls as string[]).map((u, i) => (
                    <li key={u} className="truncate">
                      {i + 1}.{" "}
                      <a href={u} target="_blank" rel="noreferrer" className="underline">
                        {u.replace("https://www.", "")}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
              <DeleteReferenceButton id={r.id} />
            </div>
            {r.status === "queued" || r.status === "analyzing" ? (
              <p className="text-sm text-slate-600">
                分析中です…（1〜3分ほど。パソコンで処理係が動いている必要があります）
                <span className="ml-2 inline-block h-2 w-2 animate-pulse rounded-full bg-brand" />
              </p>
            ) : r.status === "failed" ? (
              <p className="rounded bg-red-50 p-2 text-sm text-red-700">{r.error ?? "分析に失敗しました"}</p>
            ) : card?.success ? (
              <ReferenceCardView card={card.data} urls={r.source_urls as string[]} />
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
