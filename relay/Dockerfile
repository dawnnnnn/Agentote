FROM oven/bun:1-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
ENV RELAY_PORT=8790
EXPOSE 8790
CMD ["bun", "run", "src/server.ts"]
