FROM node:22-alpine

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY _shared ./_shared
COPY checkout ./checkout

RUN chown -R node:node /app
USER node

ENV NODE_ENV=production
EXPOSE 8102

CMD ["node", "--expose-gc", "--max-old-space-size=96", "checkout/server.js"]
