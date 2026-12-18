# NextCut 処理ワーカー（Railway などで常時動かす）
# ビルド: リポジトリのルートで `docker build -f worker/Dockerfile -t nextcut-worker .`
# 必要な環境変数: SUPABASE_URL, SUPABASE_SECRET_KEY, GEMINI_API_KEY
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY tsconfig.json ./
COPY src/lib ./src/lib
COPY worker ./worker
CMD ["npx", "tsx", "worker/index.ts"]
