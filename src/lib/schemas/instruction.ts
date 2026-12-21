import { z } from "zod";
import { CAPTION_TEMPLATES, COLOR_PRESETS, TRANSITIONS } from "./edit-plan";

/** 指示チャット（F17）の入出力 */

export const INSTRUCTION_CATEGORIES = [
  "tempo",
  "captions",
  "hook",
  "structure",
  "length",
  "zoom",
  "transition",
  "color",
  "audio",
  "overlay",
  "take_choice",
  "other",
] as const;
export const InstructionCategory = z.enum(INSTRUCTION_CATEGORIES);

/** 画面で使う日本語のカテゴリ名（カルテの表示にも使う） */
export const INSTRUCTION_CATEGORY_LABEL: Record<(typeof INSTRUCTION_CATEGORIES)[number], string> = {
  tempo: "テンポ",
  captions: "テロップ",
  hook: "冒頭",
  structure: "構成",
  length: "長さ",
  zoom: "寄り",
  transition: "切り替え",
  color: "色",
  audio: "音",
  overlay: "画面の要素",
  take_choice: "テイク選び",
  other: "その他",
};

export const InstructionTarget = z
  .object({ clip: z.string().max(20).optional(), caption: z.string().max(20).optional() })
  .refine((t) => !(t.clip && t.caption), "場所は1つだけ選べます");

export const CreateInstructionRequest = z.object({
  text: z.string().trim().min(1, "指示を入力してください").max(500, "指示は500字までです"),
  base_version: z.number().int().min(1),
  target: InstructionTarget.optional(),
});

export const InstructionFeedbackRequest = z
  .object({
    outcome: z.enum(["adopted", "undone"]).optional(),
    remember: z.enum(["always", "this_only"]).optional(),
  })
  .refine((b) => b.outcome || b.remember, "outcome か remember のどちらかが必要です");

/** AIが選べる編集操作。Gemini が扱いやすいよう、1つの形に必要な項目だけ入れる */
export const INSTRUCTION_OPS = [
  "delete_clip",
  "move_clip",
  "toggle_zoom",
  "set_transition",
  "set_caption_text",
  "delete_caption",
  "set_caption_style",
  "set_look",
  "set_bgm",
  "clear_sfx",
] as const;

export const InstructionOp = z.object({
  op: z.enum(INSTRUCTION_OPS),
  clip: z.string().optional().describe("対象のクリップid（c1 など）"),
  caption: z.string().optional().describe("対象のテロップid（t1 など）。set_caption_style では all で全部"),
  to: z.number().int().optional().describe("move_clip の移動先（0から数えた位置）"),
  text: z.string().optional().describe("set_caption_text の新しい文"),
  transition: z.enum([...TRANSITIONS, "none"]).optional(),
  style: z.enum(["normal", "emphasis", "subtle"]).optional(),
  pos: z.enum(["top", "center", "bottom"]).optional(),
  highlight: z.string().optional().describe("強調する語（テロップの中の語）。空文字で強調を外す"),
  caption_template: z.enum(CAPTION_TEMPLATES).optional(),
  color: z.enum(COLOR_PRESETS).optional(),
  accent: z.string().optional().describe("強調色 #rrggbb"),
  bgm: z.string().optional().describe("BGMのid。none でBGMなし"),
});
export type InstructionOp = z.infer<typeof InstructionOp>;

export const AiInstructionOutput = z.object({
  understanding: z.string().describe("指示をどう解釈したか（本人に見せる、1〜3文）"),
  categories: z.array(InstructionCategory).max(4),
  ops: z.array(InstructionOp).max(60).describe("行う編集操作（順番に適用する）"),
  question: z
    .object({ text: z.string(), options: z.array(z.string()).min(2).max(4) })
    .nullable()
    .describe("指示があいまいで聞き返すとき。このとき ops は空"),
  cannot: z.string().nullable().describe("できないこと・その理由と代わりにしたこと。なければ null"),
});
export type AiInstructionOutput = z.infer<typeof AiInstructionOutput>;
