FROM node:24-alpine AS build
WORKDIR /web/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ .
COPY data/sample.json /web/data/sample.json
ARG VITE_API_URL
RUN npm run lint && npm run build

FROM nginx:alpine
COPY --from=build /web/frontend/dist /usr/share/nginx/html
HEALTHCHECK --interval=5s --timeout=3s CMD wget -qO /dev/null http://127.0.0.1/ || exit 1
