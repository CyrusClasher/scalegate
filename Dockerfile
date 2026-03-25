FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY src/ ./src/
COPY frontend/ ./frontend/

EXPOSE 3000

CMD ["node", "src/server.js"]
