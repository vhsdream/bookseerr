# Dockerfile for fullstack build (frontend + backend)
FROM node:20-alpine as frontend-build
WORKDIR /frontend
# Copy all frontend files (for dependencies and build)
COPY frontend/ ./
RUN npm install && npx babel main.js --out-file main.compiled.js --presets=@babel/preset-react,@babel/preset-env

FROM python:3.11-slim as backend-build
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y build-essential libsqlite3-dev && rm -rf /var/lib/apt/lists/*
COPY backend/app/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app

# Copy all frontend assets (including compiled JS) to /app/frontend
RUN mkdir -p /app/frontend
COPY --from=frontend-build /frontend/index.html /app/frontend/index.html
COPY --from=frontend-build /frontend/favicon.ico /app/frontend/favicon.ico
COPY --from=frontend-build /frontend/style.css /app/frontend/style.css
COPY --from=frontend-build /frontend/placeholder_cover.png /app/frontend/placeholder_cover.png
COPY --from=frontend-build /frontend/main.compiled.js /app/frontend/main.compiled.js

COPY --from=frontend-build /frontend/WallpaperLight.png /app/frontend/WallpaperLight.png
COPY --from=frontend-build /frontend/WallpaperDark.png /app/frontend/WallpaperDark.png

EXPOSE 8000
CMD ["uvicorn", "app.main:APP", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
