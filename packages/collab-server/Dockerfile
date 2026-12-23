FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && chmod -R a+rX /app/node_modules

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
RUN chmod -R a+rX /app/package.json /app/src

USER 1000:1000
EXPOSE 8080

CMD ["node", "src/index.mjs"]
