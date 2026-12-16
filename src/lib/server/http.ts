import "server-only";

import { NextResponse } from "next/server";
import type { ZodError } from "zod";

export function jsonError(status: number, code: string, message: string, details?: unknown) {
  return NextResponse.json({ error: { code, message, details } }, { status });
}

export function zodError(err: ZodError) {
  return jsonError(400, "invalid_input", "入力の形式が正しくありません", err.issues);
}

export const unauthorized = () => jsonError(401, "unauthorized", "ログインしてください");
export const notFound = () => jsonError(404, "not_found", "見つかりません");
