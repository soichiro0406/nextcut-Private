import { describe, expect, it } from "vitest";
import { decideNext, type PAsset, type PJob } from "../worker/pipeline";

const v = (id: string, status = "ready", has_audio: boolean | null = true): PAsset => ({ id, kind: "video", status, has_audio });
const j = (type: string, asset_id: string | null, status = "succeeded"): PJob => ({ type, asset_id, status });

describe("処理の流れ", () => {
  it("全素材の検査が終わるまで待ち、終わったら取り込み完了", () => {
    expect(decideNext("uploading", [v("a"), v("b", "processing")], [])).toBeNull();
    expect(decideNext("uploading", [v("a"), v("b", "failed")], [])).toMatchObject({ to: "uploaded" });
    expect(decideNext("uploading", [v("a", "failed")], [])).toMatchObject({ to: "failed" });
  });

  it("音声のある動画だけ文字起こしする", () => {
    const step = decideNext("uploaded", [v("a"), v("b", "ready", false), v("c", "failed"), { id: "p", kind: "photo", status: "ready", has_audio: false }], []);
    expect(step).toEqual({ from: "uploaded", to: "transcribing", enqueue: [{ type: "transcribe", asset_id: "a" }] });
  });

  it("文字起こしが全部終わったら（失敗を含む）、動画ごとに観察する", () => {
    const assets = [v("a"), v("b")];
    expect(decideNext("transcribing", assets, [j("transcribe", "a"), j("transcribe", "b", "running")])).toBeNull();
    expect(decideNext("transcribing", assets, [j("transcribe", "a"), j("transcribe", "b", "failed")])).toEqual({
      from: "transcribing",
      to: "analyzing",
      enqueue: [
        { type: "analyze", asset_id: "a" },
        { type: "analyze", asset_id: "b" },
      ],
    });
  });

  it("観察が終わったら全体の分析を1回だけ行い、終わったら分析完了", () => {
    const assets = [v("a")];
    expect(decideNext("analyzing", assets, [j("analyze", "a", "queued")])).toBeNull();
    expect(decideNext("analyzing", assets, [j("analyze", "a")])).toEqual({
      from: "analyzing",
      to: "analyzing",
      enqueue: [{ type: "analyze_project", asset_id: null }],
    });
    expect(decideNext("analyzing", assets, [j("analyze", "a"), j("analyze_project", null, "running")])).toBeNull();
    expect(decideNext("analyzing", assets, [j("analyze", "a"), j("analyze_project", null)])).toMatchObject({ to: "planning" });
  });

  it("写真だけ・音声なしでも止まらずに進む", () => {
    expect(decideNext("uploaded", [v("a", "ready", false)], [])).toMatchObject({ to: "transcribing", enqueue: [] });
    expect(decideNext("transcribing", [v("a", "ready", false)], [])).toMatchObject({ to: "analyzing" });
  });

  it("分析が終わったら下書きを1つ作り、できたら下書き完成（失敗なら失敗）", () => {
    const assets = [v("a")];
    expect(decideNext("planning", assets, [j("analyze_project", null)])).toEqual({
      from: "planning",
      to: "planning",
      enqueue: [{ type: "plan", asset_id: null }],
    });
    expect(decideNext("planning", assets, [j("plan", null, "running")])).toBeNull();
    expect(decideNext("planning", assets, [j("plan", null)])).toMatchObject({ to: "draft_ready" });
    expect(decideNext("planning", assets, [j("plan", null, "failed")])).toMatchObject({ to: "failed" });
    // お手本を変えて作り直すときは、前の成功があっても新しいジョブが終わるまで待つ
    expect(decideNext("planning", assets, [j("plan", null), j("plan", null, "queued")])).toBeNull();
  });
});
