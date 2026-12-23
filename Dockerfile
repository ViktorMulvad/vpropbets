FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY history ./history
# Mount a persistent disk at /app/data, or every bet and account is lost on the next deploy.
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
