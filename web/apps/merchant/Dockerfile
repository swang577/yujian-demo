FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH" \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

FROM base AS pruner
WORKDIR /app
RUN pnpm add --global turbo@2.11.14
COPY . .
RUN turbo prune @aiyundong/merchant --docker

FROM base AS installer
WORKDIR /app
COPY --from=pruner /app/out/json/ .
COPY .npmrc ./.npmrc
RUN pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
RUN pnpm turbo run build --filter=@aiyundong/merchant

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
RUN addgroup -S -g 1001 app && adduser -S -u 1001 -G app app
COPY --from=installer --chown=app:app /app/apps/merchant/.next/standalone ./
COPY --from=installer --chown=app:app /app/apps/merchant/.next/static ./apps/merchant/.next/static
COPY --from=installer --chown=app:app /app/apps/merchant/public ./apps/merchant/public
USER 1001
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "apps/merchant/server.js"]
