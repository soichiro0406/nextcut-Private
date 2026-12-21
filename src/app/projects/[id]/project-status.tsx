"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ASSET_STATUS_LABEL,
  PROJECT_STATUS_LABEL,
  type AssetErrorCode,
  type AssetStatus,
  type ProjectStatus,
} from "@/lib/schemas/status";
import { createClient } from "@/lib/supabase/client";
import { ASSET_ERROR_MESSAGE } from "@/lib/upload/messages";
import { MAX_TOTAL_SECONDS } from "@/lib/upload/rules";

type Project = {
  id: string;
  title: string;
  platform: "short" | "long";
  orientation: string;
  memo: string | null;
  status: ProjectStatus;
};

type Asset = {
  id: string;
  kind: "video" | "photo" | "audio";
  position: number;
  original_name: string;
  status: AssetStatus;
  duration: number | null;
  width: number | null;
  height: number | null;
  has_audio: boolean | null;
  error_code: AssetErrorCode | null;
  preview_path: string | null;
};

const ANALYSIS_STEPS: ProjectStatus[] = ["uploaded", "transcribing", "analyzing", "planning", "draft_ready"];

export function ProjectStatusView({
  initialProject,
  initialAssets,
  children,
}: {
  initialProject: Project;
  initialAssets: Asset[];
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [project, setProject] = useState(initialProject);
  const [assets, setAssets] = useState(initialAssets);
  const lastStatus = useRef(initialProject.status);

  // 状態が変わったら、サーバーから分析結果を読み直す
  useEffect(() => {
    if (project.status !== lastStatus.current) {
      lastStatus.current = project.status;
      router.refresh();
    }
  }, [project.status, router]);

  // 状態の変化を Supabase Realtime で受け取る（ワーカーが検査を終えると自動で表示が変わる）
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`project-${project.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "projects", filter: `id=eq.${project.id}` }, (payload) =>
        setProject((p) => ({ ...p, ...(payload.new as Partial<Project>) })),
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "assets", filter: `project_id=eq.${project.id}` }, (payload) => {
        const row = payload.new as Asset;
        if (!row?.id) return;
        setAssets((list) => {
          const others = list.filter((a) => a.id !== row.id);
          return [...others, row].sort((a, b) => a.position - b.position);
        });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [project.id]);

  // Realtime が届かないこと（通信の切れ・タブの休止）もあるので、処理中は5秒ごとにも確かめる
  const working = ["uploaded", "transcribing", "analyzing", "planning"].includes(project.status) || assets.some((a) => a.status !== "ready" && a.status !== "failed");
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/projects/${project.id}`, { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      const body = (await res.json()) as { project: Project; assets: Asset[] };
      setProject((p) => ({ ...p, ...body.project }));
      setAssets(body.assets);
    }, 5000);
    return () => clearInterval(timer);
  }, [working, project.id]);

  const totalVideoSec = assets.filter((a) => a.kind === "video" && a.status === "ready").reduce((s, a) => s + Number(a.duration ?? 0), 0);
  const limit = MAX_TOTAL_SECONDS[project.platform];
  const allSettled = assets.every((a) => a.status === "ready" || a.status === "failed");
  const readyCount = assets.filter((a) => a.status === "ready").length;
  const noAudio = assets.some((a) => a.kind === "video" && a.status === "ready" && a.has_audio === false);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/projects" className="text-sm text-slate-500">
          ← マイ動画
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{project.title}</h1>
        <p className="text-sm text-slate-500">
          {project.platform === "short" ? "ショート" : "YouTube長尺"}・{project.orientation === "vertical" ? "縦型" : "横型"}
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-sm text-slate-500">状態</p>
        <p className="text-xl font-semibold">
          {PROJECT_STATUS_LABEL[project.status] ?? project.status}
          {(!allSettled || ["transcribing", "analyzing", "planning"].includes(project.status)) && (
            <span className="ml-2 inline-block h-2 w-2 animate-pulse rounded-full bg-brand" />
          )}
        </p>
        {ANALYSIS_STEPS.includes(project.status) && (
          <ol className="mt-3 flex gap-2 text-xs">
            {(["transcribing", "analyzing", "planning", "draft_ready"] as const).map((s, i) => {
              const idx = ANALYSIS_STEPS.indexOf(project.status);
              const done = idx > i + 1 || project.status === "draft_ready";
              const now = idx === i + 1 && project.status !== "draft_ready";
              return (
                <li
                  key={s}
                  className={`flex-1 rounded px-2 py-1 text-center ${done ? "bg-teal-50 text-brand" : now ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-400"}`}
                >
                  {["文字起こし", "映像の分析", "下書き作成", "完成"][i]}
                </li>
              );
            })}
          </ol>
        )}
        {project.status === "planning" && <p className="mt-2 text-sm text-slate-600">素材の分析が終わりました。下書きを作っています。</p>}
        {project.status === "uploaded" && allSettled && readyCount > 0 && (
          <p className="mt-2 text-sm text-slate-600">素材の取り込みが終わりました。まもなく分析を始めます。</p>
        )}
        {totalVideoSec > limit && (
          <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900">
            動画の合計が{Math.round(totalVideoSec)}秒あり、上限（{limit / 60}分）を超えています。使う範囲を切り出すか、長尺を選んでください。
          </p>
        )}
        {noAudio && (
          <p className="mt-2 rounded bg-sky-50 p-2 text-sm text-sky-900">音声が入っていない素材があります。テロップと音楽中心で作ります。</p>
        )}
      </div>

      {children}

      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {assets.map((a, i) => (
          <li key={a.id} className="px-4 py-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate">
                <span className="mr-2 text-slate-400">{i + 1}</span>
                {a.original_name}
              </span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${
                  a.status === "ready" ? "bg-teal-50 text-brand" : a.status === "failed" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"
                }`}
              >
                {ASSET_STATUS_LABEL[a.status]}
              </span>
            </div>
            {a.status === "ready" && (
              <p className="mt-1 text-xs text-slate-500">
                {a.width}×{a.height}
                {a.duration ? `・${Number(a.duration).toFixed(1)}秒` : ""}
              </p>
            )}
            {a.status === "failed" && a.error_code && <p className="mt-1 text-xs text-red-700">{ASSET_ERROR_MESSAGE[a.error_code]}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
