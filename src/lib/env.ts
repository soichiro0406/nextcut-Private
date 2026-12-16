/**
 * 環境変数の読み出し。値は .env.local（手元）または Vercel の環境変数に設定する。
 * キーをコードやチャットに書かないこと。
 */
function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`環境変数 ${name} が設定されていません。docs/SETUP.md の手順で .env.local に設定してください。`);
  }
  return value;
}

// NEXT_PUBLIC_ の値はブラウザに埋め込まれるため、process.env.XXX と直接書く必要がある
export const publicEnv = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabasePublishableKey: () =>
    required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
};

/** サーバー専用。ブラウザから読むコードで使わない */
export const serverEnv = {
  supabaseSecretKey: () => required("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY),
};

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}
