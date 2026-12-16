"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function LoginForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");

  const redirectTo = () => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    const { error } = await createClient().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: redirectTo() },
    });
    if (error) {
      setState("error");
      setMessage(error.message);
    } else {
      setState("sent");
    }
  }

  async function signInWithGoogle() {
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: redirectTo() },
    });
    if (error) {
      // ソーシャルログインの失敗時はメールでの登録を案内する（F01の例外対応）
      setState("error");
      setMessage("Googleでのログインに失敗しました。メールでのログインをお試しください。");
    }
  }

  if (state === "sent") {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm">
        <p className="font-semibold">メールを送りました</p>
        <p className="mt-1 text-slate-600">{email} に届いたリンクを開くとログインできます。</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={signInWithGoogle}
        className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 font-semibold"
      >
        Googleで続ける
      </button>
      <div className="text-center text-xs text-slate-400">または</div>
      <form onSubmit={sendLink} className="space-y-3">
        <label className="block text-sm font-medium">
          メールアドレス
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-3"
            placeholder="you@example.com"
            autoComplete="email"
          />
        </label>
        <button
          type="submit"
          disabled={state === "sending"}
          className="w-full rounded-lg bg-brand px-4 py-3 font-semibold text-white disabled:opacity-60"
        >
          {state === "sending" ? "送信中…" : "ログイン用のリンクを送る"}
        </button>
      </form>
      {state === "error" && <p className="text-sm text-red-600">{message}</p>}
    </div>
  );
}
