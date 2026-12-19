import Link from "next/link";
import { redirect } from "next/navigation";
import { PROJECT_STATUS_LABEL, type ProjectStatus } from "@/lib/schemas/status";
import { getUser } from "@/lib/supabase/server";

export default async function ProjectsPage() {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login?next=/projects");

  const { data: projects } = await supabase
    .from("projects")
    .select("id, title, platform, status, created_at")
    .order("created_at", { ascending: false })
    .limit(50);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">マイ動画</h1>
        <div className="flex items-center gap-4">
          <Link href="/references" className="text-sm text-brand">
            お手本
          </Link>
          <form action="/auth/signout" method="post">
            <button className="text-sm text-slate-500 hover:text-foreground">ログアウト</button>
          </form>
        </div>
      </div>

      <Link
        href="/projects/new"
        className="block rounded-xl bg-brand px-5 py-4 text-center text-lg font-semibold text-white"
      >
        ＋ 素材から作る
      </Link>

      {!projects?.length ? (
        <p className="text-center text-sm text-slate-500">まだ動画がありません。素材をアップロードして始めましょう。</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/projects/${p.id}`} className="flex items-center justify-between px-4 py-3 hover:bg-slate-50">
                <div>
                  <p className="font-medium">{p.title}</p>
                  <p className="text-xs text-slate-500">
                    {p.platform === "short" ? "ショート" : "長尺"}・{new Date(p.created_at).toLocaleDateString("ja-JP")}
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700">
                  {PROJECT_STATUS_LABEL[p.status as ProjectStatus] ?? p.status}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
