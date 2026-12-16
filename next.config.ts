import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components はS1では使わない（ログイン状態で毎回変わる画面が中心のため）。
  // 静的に配信したいページが増えた段階で有効化を検討する。
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
