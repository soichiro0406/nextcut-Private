# NextCut 処理ワーカー（Cloud Run などで動かす）
# ビルド: リポジトリのルートで `docker build -f worker/Dockerfile -t nextcut-worker .`
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm install --no-save tsx
COPY tsconfig.json ./
COPY src/lib ./src/lib
COPY worker ./worker
ENV NODE_ENV=production
CMD ["npx", "tsx", "worker/index.ts"]
