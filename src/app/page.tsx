import Link from "next/link";
import { isSupabaseConfigured } from "@/lib/env";

export default function Home() {
  const configured = isSupabaseConfigured();
  return (
    <div className="space-y-8 py-6">
      <section className="space-y-4">
        <p className="text-sm font-semibold text-brand">YouTube・ショート動画の投稿者向け</p>
        <h1 className="text-3xl font-bold leading-tight">
          撮った素材から下書きを作り、
          <br />
          あなたの数字で次の1本を良くする。
        </h1>
        <p className="text-slate-600">
          素材をアップロードするだけで、無音カット・テロップ入りの下書きを作り、伸びるための直し方を提案します。
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/projects/new" className="rounded-lg bg-brand px-5 py-3 font-semibold text-white">
            素材から作る
          </Link>
          <Link href="/login" className="rounded-lg border border-slate-300 bg-white px-5 py-3 font-semibold">
            ログイン
          </Link>
        </div>
      </section>

      {!configured && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">まだ Supabase に接続されていません</p>
          <p className="mt-1">
            リポジトリの <code>docs/SETUP.md</code> の手順で、Supabase の URL とキーを環境変数に設定してください。
          </p>
        </section>
      )}
    </div>
  );
}
