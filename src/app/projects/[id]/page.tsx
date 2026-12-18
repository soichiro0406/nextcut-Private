import { notFound, redirect } from "next/navigation";
import { getUser } from "@/lib/supabase/server";
import { AnalysisView } from "./analysis-view";
import { ProjectStatusView } from "./project-status";

export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  const { supabase, user } = await getUser();
  if (!user) redirect(`/login?next=/projects/${id}`);

  const { data: project } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (!project) notFound();
  const [{ data: assets }, { data: transcripts }, { data: observations }, { data: analysis }] = await Promise.all([
    supabase.from("assets").select("*").eq("project_id", id).order("position"),
    supabase.from("transcripts").select("asset_id, text, words, silences, fillers").eq("project_id", id),
    supabase.from("observations").select("asset_id, summary, scenes, issues").eq("project_id", id),
    supabase.from("project_analyses").select("retakes, stats").eq("project_id", id).maybeSingle(),
  ]);

  return (
    // 状態が変わったら作り直して、最新の内容を表示する
    <ProjectStatusView key={project.status} initialProject={project} initialAssets={assets ?? []}>
      <AnalysisView
        assets={(assets ?? []).map((a) => ({ id: a.id, name: a.original_name, position: a.position, duration: a.duration }))}
        transcripts={transcripts ?? []}
        observations={observations ?? []}
        analysis={analysis}
      />
    </ProjectStatusView>
  );
}
