import os
import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "backend_fastapi.asgi:app",
        host="127.0.0.1",
        port=int(os.getenv("ASGI_PORT", "5001")),
        access_log=False,
    )
