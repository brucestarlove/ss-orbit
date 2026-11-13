# syntax=docker/dockerfile:1
# Build the web app and the server first, as npm pack does:
#   node build.mjs --edition=full && npx tsc -p tsconfig.build.json
# The image installs only Orbit's runtime libraries (package.json dependencies).

FROM node:24-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=13701 \
    DATA_DIR=/data

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --prod --frozen-lockfile --ignore-scripts
COPY docs ./docs
COPY lib ./lib
COPY dist/full ./dist/full

VOLUME ["/data"]
EXPOSE 13701

ENTRYPOINT ["node", "/app/lib/cli/orbit.js"]
CMD ["run"]
