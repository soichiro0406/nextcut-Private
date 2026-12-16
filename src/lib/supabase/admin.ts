import "server-only";

import { createClient } from "@supabase/supabase-js";
import { publicEnv, serverEnv } from "../env";

/**
 * シークレットキーで動く管理用クライアント。RLSを無視するため、
 * 必ず呼び出し側で「本人のデータか」を確かめてから使う。サーバー専用。
 */
export function createAdminClient() {
  return createClient(publicEnv.supabaseUrl(), serverEnv.supabaseSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
