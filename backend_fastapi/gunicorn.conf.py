import os

bind = os.getenv("ASGI_BIND", "unix:/tmp/shikimx-asgi.sock")
worker_class = "uvicorn.workers.UvicornWorker"
workers = int(os.getenv("ASGI_WORKERS", "1"))
timeout = 120
graceful_timeout = 45
umask = 0o007
accesslog = None
preload_app = False
