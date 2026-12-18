import type { SupabaseClient } from "@supabase/supabase-js";
import type { Filler, TimeRange, TranscriptWord } from "../../src/lib/schemas/analysis";
import { detectRetakes } from "../analysis/cuts";

/**
 * analyze_project ジョブ: 素材をまたいだ分析（撮り直しの重複候補と、全体の数字）をまとめる。AIは使わない。
 */
export async function analyzeProject(admin: SupabaseClient, projectId: string) {
  const [{ data: project }, { data: assets }, { data: transcripts }, { data: observations }] = await Promise.all([
    admin.from("projects").select("id, user_id").eq("id", projectId).single(),
    admin.from("assets").select("id, kind, status, duration, position").eq("project_id", projectId).order("position"),
    admin.from("transcripts").select("asset_id, words, silences, fillers").eq("project_id", projectId),
    admin.from("observations").select("asset_id, scenes").eq("project_id", projectId),
  ]);
  if (!project) throw new Error("プロジェクトが見つかりません");

  const order = new Map((assets ?? []).map((a) => [a.id, a.position as number]));
  const sorted = [...(transcripts ?? [])].sort((a, b) => (order.get(a.asset_id) ?? 0) - (order.get(b.asset_id) ?? 0));
  const retakes = detectRetakes(sorted.map((t) => ({ asset: t.asset_id, words: t.words as TranscriptWord[] })));

  const sum = (xs: TimeRange[]) => xs.reduce((s, x) => s + (x.end - x.start), 0);
  const ready = (assets ?? []).filter((a) => a.status === "ready");
  const stats = {
    videos: ready.filter((a) => a.kind === "video").length,
    photos: ready.filter((a) => a.kind === "photo").length,
    total_sec: Math.round(ready.reduce((s, a) => s + Number(a.duration ?? 0), 0) * 10) / 10,
    silence_sec: Math.round((transcripts ?? []).reduce((s, t) => s + sum(t.silences as TimeRange[]), 0) * 10) / 10,
    fillers: (transcripts ?? []).reduce((s, t) => s + (t.fillers as Filler[]).length, 0),
    retakes: retakes.length,
    highlights: (observations ?? []).reduce((s, o) => s + (o.scenes as { highlight: boolean }[]).filter((x) => x.highlight).length, 0),
    transcribed_assets: (transcripts ?? []).length,
    observed_assets: (observations ?? []).length,
  };

  const { error } = await admin
    .from("project_analyses")
    .upsert({ project_id: projectId, user_id: project.user_id, retakes, stats }, { onConflict: "project_id" });
  if (error) throw new Error(`分析結果を保存できませんでした: ${error.message}`);
  return stats;
}
