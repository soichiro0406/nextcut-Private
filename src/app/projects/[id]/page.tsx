import { notFound, redirect } from "next/navigation";
import { EditPlanSchema } from "@/lib/schemas/edit-plan";
import { ReferenceStrength } from "@/lib/schemas/reference";
import { getUser } from "@/lib/supabase/server";
import { ASSET_BUCKET } from "@/lib/upload/rules";
import { AnalysisView } from "./analysis-view";
import { DraftPlayer } from "./draft-player";
import { ProjectStatusView } from "./project-status";
import { ReferencePicker } from "./reference-picker";

export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  const { supabase, user } = await getUser();
  if (!user) redirect(`/login?next=/projects/${id}`);

  const { data: project } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (!project) notFound();
  const [{ data: assets }, { data: transcripts }, { data: observations }, { data: analysis }, { data: planRow }, { data: references }] =
    await Promise.all([
      supabase.from("assets").select("*").eq("project_id", id).order("position"),
      supabase.from("transcripts").select("asset_id, text, words, silences, fillers").eq("project_id", id),
      supabase.from("observations").select("asset_id, summary, scenes, issues").eq("project_id", id),
      supabase.from("project_analyses").select("retakes, stats").eq("project_id", id).maybeSingle(),
      supabase.from("edit_plans").select("version, plan, notes").eq("project_id", id).order("version", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("reference_styles").select("id, title").eq("status", "ready").order("created_at", { ascending: false }),
    ]);

  // 下書きの再生用に、使う素材のプレビュー（720p）の一時URLを作る（本人の権限で、1時間有効）
  const parsedPlan = planRow ? EditPlanSchema.safeParse(planRow.plan) : null;
  const plan = parsedPlan?.success ? parsedPlan.data : null;
  let sources: Record<string, string> = {};
  if (plan) {
    const used = new Set(plan.clips.map((c) => c.asset));
    const previews = (assets ?? []).filter((a) => used.has(a.id) && a.preview_path);
    const { data: signed } = await supabase.storage.from(ASSET_BUCKET).createSignedUrls(
      previews.map((a) => a.preview_path as string),
      60 * 60,
    );
    sources = Object.fromEntries(previews.map((a, i) => [a.id, signed?.[i]?.signedUrl ?? ""]).filter(([, u]) => u));
  }

  return (
    // 状態が変わったら作り直して、最新の内容を表示する
    <ProjectStatusView key={project.status} initialProject={project} initialAssets={assets ?? []}>
      {plan && <DraftPlayer plan={plan} sources={sources} notes={(planRow?.notes as string[]) ?? []} />}
      <ReferencePicker
        projectId={project.id}
        references={references ?? []}
        currentId={project.reference_style_id ?? null}
        currentStrength={ReferenceStrength.catch("balanced").parse(project.reference_strength)}
      />
      <AnalysisView
        assets={(assets ?? []).map((a) => ({ id: a.id, name: a.original_name, position: a.position, duration: a.duration }))}
        transcripts={transcripts ?? []}
        observations={observations ?? []}
        analysis={analysis}
      />
    </ProjectStatusView>
  );
}
