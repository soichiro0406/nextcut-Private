import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 処理の流れ（事業計画書 第07章）を、プロジェクトの状態と各ジョブの結果から1歩ずつ進める。
 *   uploading →（全素材の検査が終わる）→ uploaded
 *   uploaded → transcribing（音声のある動画ごとに transcribe）
 *   transcribing →（全部終わる）→ analyzing（動画ごとに analyze）
 *   analyzing →（全部終わる）→ analyze_project を1つ → 終わったら planning
 *   planning → plan を1つ → 成功したら draft_ready（下書きはブラウザで Remotion Player が再生する）
 *   書き出し用の描画（rendering）は S6 で追加する。
 * 文字起こしや観察が失敗しても、その素材の情報が欠けるだけで先へ進める（F03の例外対応）。
 */

export type PAsset = { id: string; kind: string; status: string; has_audio: boolean | null };
export type PJob = { type: string; asset_id: string | null; status: string };
export type Step = { from: string; to: string; enqueue: { type: string; asset_id: string | null }[] } | null;

const terminal = (j: PJob) => j.status === "succeeded" || j.status === "failed";
const settled = (a: PAsset) => a.status === "ready" || a.status === "failed";

export function decideNext(status: string, assets: PAsset[], jobs: PJob[]): Step {
  const videos = assets.filter((a) => a.kind === "video" && a.status === "ready");
  const ofType = (t: string) => jobs.filter((j) => j.type === t);

  switch (status) {
    case "uploading": {
      if (!assets.length || !assets.every(settled)) return null;
      return { from: status, to: assets.some((a) => a.status === "ready") ? "uploaded" : "failed", enqueue: [] };
    }
    case "uploaded":
      return {
        from: status,
        to: "transcribing",
        enqueue: videos.filter((v) => v.has_audio).map((v) => ({ type: "transcribe", asset_id: v.id })),
      };
    case "transcribing":
      if (!ofType("transcribe").every(terminal)) return null;
      return { from: status, to: "analyzing", enqueue: videos.map((v) => ({ type: "analyze", asset_id: v.id })) };
    case "analyzing": {
      if (!ofType("analyze").every(terminal)) return null;
      const project = ofType("analyze_project");
      if (project.length === 0) return { from: status, to: status, enqueue: [{ type: "analyze_project", asset_id: null }] };
      if (!project.every(terminal)) return null;
      return { from: status, to: "planning", enqueue: [] };
    }
    case "planning": {
      const plans = ofType("plan");
      if (plans.length === 0) return { from: status, to: status, enqueue: [{ type: "plan", asset_id: null }] };
      if (!plans.every(terminal)) return null;
      return { from: status, to: plans.some((j) => j.status === "succeeded") ? "draft_ready" : "failed", enqueue: [] };
    }
    default:
      return null;
  }
}

/** 状態を進め、次のジョブを登録する。複数のワーカーが同時に呼んでも、状態の更新に勝った1つだけが登録する */
export async function advancePipeline(admin: SupabaseClient, projectId: string, log: (...a: unknown[]) => void = () => {}) {
  for (let i = 0; i < 5; i++) {
    const [{ data: project }, { data: assets }, { data: jobs }] = await Promise.all([
      admin.from("projects").select("id, user_id, status").eq("id", projectId).single(),
      admin.from("assets").select("id, kind, status, has_audio").eq("project_id", projectId),
      admin.from("jobs").select("type, asset_id, status").eq("project_id", projectId),
    ]);
    if (!project) return;
    const step = decideNext(project.status, assets ?? [], jobs ?? []);
    if (!step) return;

    if (step.to !== step.from) {
      const { data: won } = await admin.from("projects").update({ status: step.to }).eq("id", projectId).eq("status", step.from).select("id");
      if (!won?.length) return; // 別のワーカーが先に進めた
      log(`プロジェクト ${projectId}: ${step.from} → ${step.to}`);
    }
    if (step.enqueue.length) {
      const { error } = await admin
        .from("jobs")
        .insert(step.enqueue.map((e) => ({ project_id: projectId, user_id: project.user_id, asset_id: e.asset_id, type: e.type })));
      // analyze_project・plan は1件だけ（一意制約）。重複は無視する
      if (error && error.code !== "23505") throw new Error(`次のジョブを登録できませんでした: ${error.message}`);
      if (error) return;
    }
    // ジョブを登録しなかった遷移（素材がない等）は、続けて次を判断する
    if (step.enqueue.length) return;
  }
}
