# API image (docs/16). `build` stage has dev tools (Prisma CLI, tsx) and is reused by the compose `migrate` job;
# `runtime` ships only compiled JS + production dependencies.
FROM node:24-bookworm-slim AS base
# Prisma's schema engine (migrations) needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
# prisma.config.ts requires DATABASE_URL even for `prisma generate` (which never connects). Placeholder only;
# the compose `migrate` job sets the real URL at runtime.
ENV DATABASE_URL=postgresql://placeholder:placeholder@localhost:5432/placeholder
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
# postinstall runs `prisma generate` (needs the schema above).
RUN npm ci
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
RUN npm prune --omit=dev --ignore-scripts
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
USER node
EXPOSE 3000
CMD ["node", "dist/main"]
