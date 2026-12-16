import { z } from "zod";
import { AssetKind, Orientation, Platform } from "./status";

/** POST /api/projects の入力: プロジェクトと、これからアップロードするファイルの一覧 */
export const CreateProjectInput = z.object({
  title: z.string().trim().max(100).optional(),
  platform: Platform.default("short"),
  orientation: Orientation.default("vertical"),
  memo: z.string().trim().max(500).optional(),
  files: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        mime: z.string().max(100),
        size: z.number().int().positive(),
        kind: AssetKind,
      }),
    )
    .min(1)
    .max(60),
});
export type CreateProjectInput = z.infer<typeof CreateProjectInput>;

export const CreateProjectOutput = z.object({
  projectId: z.string().uuid(),
  bucket: z.string(),
  assets: z.array(z.object({ assetId: z.string().uuid(), path: z.string(), name: z.string() })),
});
export type CreateProjectOutput = z.infer<typeof CreateProjectOutput>;

/** POST /api/projects/:id/assets/:assetId/complete の出力 */
export const CompleteAssetOutput = z.object({ ok: z.literal(true), jobId: z.string().uuid() });
