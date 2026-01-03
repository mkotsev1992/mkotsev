FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY server.js schema.sql ./
COPY public ./public
RUN mkdir -p uploads
EXPOSE 8080
CMD ["node","server.js"]
