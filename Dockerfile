# ── Multi-Stage Dockerfile for Shiki MX App ──

# Stage 1: Build React Frontend (aligned with CI Node 24)
FROM node:24-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Build Kotlin JVM Manga Bridge (Java 21)
FROM eclipse-temurin:21-jdk AS manga-bridge-builder
WORKDIR /app/manga-bridge
COPY manga-bridge/gradlew manga-bridge/build.gradle.kts manga-bridge/settings.gradle.kts ./
COPY manga-bridge/gradle ./gradle
COPY manga-bridge/src ./src
RUN chmod +x ./gradlew && ./gradlew --no-daemon shadowJar

# Stage 3: Python WSGI Application + FFmpeg + Java 21 JRE
FROM python:3.13-slim AS runner

WORKDIR /app

# Copy official Java 21 JRE for manga-bridge
COPY --from=eclipse-temurin:21-jre /opt/java/openjdk /opt/java/openjdk

# Set production environment flags
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=5000 \
    FLASK_ENV=production \
    DB_PATH=/app/data/app.db \
    JAVA_HOME=/opt/java/openjdk \
    PATH="/opt/java/openjdk/bin:${PATH}"

# Install system dependencies (curl for healthcheck, ffmpeg for HLS->MP4 remuxing)
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Install python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend application source
COPY . .

# Copy built frontend assets from stage 1 into static/dist
COPY --from=frontend-builder /app/static/dist ./static/dist

# Copy prebuilt manga-bridge fat JAR from stage 2
COPY --from=manga-bridge-builder /app/manga-bridge/build/libs/manga-bridge-all.jar ./manga-bridge/build/libs/manga-bridge-all.jar

# Create non-root user and setup directories with correct permissions
RUN groupadd -g 1000 appuser && \
    useradd -u 1000 -g appuser -s /bin/sh -m appuser && \
    mkdir -p /app/data /app/logs /app/static/img_cache && \
    chown -R appuser:appuser /app

USER appuser

# Expose port
EXPOSE 5000

# Health check probe
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD curl -f http://127.0.0.1:5000/health || exit 1

# Start production server with Gunicorn
CMD ["gunicorn", "-c", "gunicorn.conf.py", "wsgi:app"]
