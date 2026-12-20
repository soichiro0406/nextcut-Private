import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { diff, summarize } from "@/lib/json-patch";
import type { EditPlan } from "@/lib/schemas/edit-plan";

/**
 * 新しい版の編集計画を保存し、前の版からの差分（JSON Patch）を change_logs に記録する（F04）。
 * admin（シークレットキー）で書くので、呼び出す前に本人のプロジェクトかを確かめておくこと。
 */
export async function saveUserVersion(
  admin: SupabaseClient,
  args: { projectId: string; userId: string; base: { version: number; plan: unknown }; plan: EditPlan; kind: "edit" | "restore"; notes: string[] },
) {
  const { data: last } = await admin
    .from("edit_plans")
    .select("version")
    .eq("project_id", args.projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  const version = (last?.version ?? 0) + 1;
  const plan = { ...args.plan, version };
  const patch = diff({ ...(args.base.plan as object), version }, plan);

  const { error } = await admin
    .from("edit_plans")
    .insert({ project_id: args.projectId, user_id: args.userId, version, source: "user", plan, notes: args.notes });
  if (error) throw new Error(error.code === "23505" ? "同時に保存されました。もう一度保存してください" : error.message);
  await admin.from("projects").update({ current_plan_version: version }).eq("id", args.projectId);
  const { error: logError } = await admin.from("change_logs").insert({
    project_id: args.projectId,
    user_id: args.userId,
    from_version: args.base.version,
    to_version: version,
    kind: args.kind,
    patch,
    summary: summarize(patch),
  });
  if (logError) console.error("[saveUserVersion] change_logs insert failed", logError);
  return { version, changes: patch.length };
}
