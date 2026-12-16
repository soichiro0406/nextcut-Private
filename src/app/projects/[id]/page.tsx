import { notFound, redirect } from "next/navigation";
import { getUser } from "@/lib/supabase/server";
import { ProjectStatusView } from "./project-status";

export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  const { supabase, user } = await getUser();
  if (!user) redirect(`/login?next=/projects/${id}`);

  const { data: project } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (!project) notFound();
  const { data: assets } = await supabase.from("assets").select("*").eq("project_id", id).order("position");

  return <ProjectStatusView initialProject={project} initialAssets={assets ?? []} />;
}
