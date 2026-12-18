"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const DISMISS_KEY = "nextcut:install-hint-dismissed";

/**
 * スマホのブラウザで開いたときに「ホーム画面に追加」を案内する。
 * Android（Chrome）はボタン1つで追加でき、iPhone（Safari）は共有ボタンからの手順を示す。
 */
export function InstallHint() {
  const [mode, setMode] = useState<"none" | "android" | "ios">("none");
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone || localStorage.getItem(DISMISS_KEY)) return;

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      setMode("android");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);

    const ua = navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Mac") && "ontouchend" in document);
    // 表示の判定は、描画が終わってから行う（サーバーの描画と食い違わないように）
    const timer = setTimeout(() => {
      if (isIos) setMode("ios");
    }, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", onPrompt);
    };
  }, []);

  if (mode === "none") return null;

  const close = () => {
    localStorage.setItem(DISMISS_KEY, "1");
    setMode("none");
  };

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-lg">
      <div className="flex items-start gap-3">
        <Image src="/icon-192.png" alt="" width={40} height={40} className="rounded-lg" />
        <div className="flex-1">
          <p className="font-semibold">ホーム画面に追加すると、アプリのように使えます</p>
          {mode === "ios" ? (
            <p className="mt-1 text-slate-600">
              画面下の共有ボタン（□に↑）→「ホーム画面に追加」を押してください。
            </p>
          ) : (
            <button
              type="button"
              onClick={async () => {
                await deferred?.prompt();
                close();
              }}
              className="mt-2 rounded-lg bg-brand px-4 py-2 font-semibold text-white"
            >
              ホーム画面に追加
            </button>
          )}
        </div>
        <button type="button" onClick={close} className="text-slate-400" aria-label="閉じる">
          ×
        </button>
      </div>
    </div>
  );
}
