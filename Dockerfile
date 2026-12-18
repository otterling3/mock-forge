# syntax=docker/dockerfile:1

FROM node:26-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
COPY templates ./templates
COPY prisma7.config.ts tsconfig.json tsup.config.ts ./
COPY src ./src

RUN npx prisma generate && npm run build

FROM node:26-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
  && PRISMA_VERSION="$(node -e "const lock = JSON.parse(require('fs').readFileSync('package-lock.json', 'utf8')); console.log(lock.packages['node_modules/prisma'].version)")" \
  && npm install --no-save --no-audit --no-fund "prisma@${PRISMA_VERSION}" \
  && npm cache clean --force

COPY prisma ./prisma
COPY templates ./templates
COPY prisma7.config.ts ./
COPY --from=builder /app/dist ./dist

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/_mockforge/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/bin/mockforge.js start"]
