import { describe, expect, it } from "vitest";
import { normalizeSupabaseUrl } from "../src/lib/env";

describe("normalizeSupabaseUrl", () => {
  it("末尾の /rest/v1/ やスラッシュ・空白・引用符を取り除く", () => {
    expect(normalizeSupabaseUrl("https://abc123.supabase.co")).toBe("https://abc123.supabase.co");
    expect(normalizeSupabaseUrl("https://abc123.supabase.co/")).toBe("https://abc123.supabase.co");
    expect(normalizeSupabaseUrl("https://abc123.supabase.co/rest/v1/")).toBe("https://abc123.supabase.co");
    expect(normalizeSupabaseUrl('  "https://abc123.supabase.co/rest/v1" ')).toBe("https://abc123.supabase.co");
  });
  it("ダッシュボードの URL からプロジェクトの URL を作る", () => {
    expect(normalizeSupabaseUrl("https://supabase.com/dashboard/project/abc123/settings/api")).toBe(
      "https://abc123.supabase.co",
    );
  });
  it("URL でないものは日本語のエラー", () => {
    expect(() => normalizeSupabaseUrl("abc123")).toThrow(/supabase\.co の形/);
  });
});
