FROM node:22-bookworm-slim
ENV NODE_ENV=production PYTHONUNBUFFERED=1 PUPPETEER_SKIP_DOWNLOAD=true PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv git chromium ca-certificates fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY integrated-bot/requirements.txt /tmp/bot-requirements.txt
RUN python3 -m venv /app/.python-env && /app/.python-env/bin/pip install --no-cache-dir -r /tmp/bot-requirements.txt
COPY . .
ENV DATA_DIR=/data
EXPOSE 10000
CMD ["node","index.js"]
