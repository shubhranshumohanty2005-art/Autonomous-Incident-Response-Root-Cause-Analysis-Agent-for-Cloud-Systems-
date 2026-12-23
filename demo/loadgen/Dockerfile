FROM node:22-alpine

WORKDIR /app
COPY loadgen.js ./
RUN chown -R node:node /app
USER node

ENV NODE_ENV=production
CMD ["node", "--max-old-space-size=48", "loadgen.js"]
