"use client";

import { createBrowserClient } from "@supabase/ssr";
import { publicEnv } from "../env";

/** ブラウザ用の Supabase クライアント。ログイン中の本人の権限で動く */
export function createClient() {
  return createBrowserClient(publicEnv.supabaseUrl(), publicEnv.supabasePublishableKey());
}
