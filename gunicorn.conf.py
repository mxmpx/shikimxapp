"""
Gunicorn production server configuration.
"""
import os

bind = f"0.0.0.0:{os.getenv('PORT', '5000')}"
# Default to a single gthread worker so SQLite WAL writes, ShikimoriRateLimiter,
# InboundRateLimiter, and in-memory LRU caches stay coherent in one process.
workers = int(os.getenv("WEB_CONCURRENCY", "1"))
worker_class = "gthread"
threads = int(os.getenv("GUNICORN_THREADS", "16"))
timeout = 120
keepalive = 5
max_requests = 1000
max_requests_jitter = 50

# Logging
accesslog = "-"
errorlog = "-"
loglevel = os.getenv("LOG_LEVEL", "info").lower()
access_log_format = '%(h)s %(l)s %(u)s %(t)s "%(r)s" %(s)s %(b)s "%(f)s" "%(a)s" (%(D)s µs)'
