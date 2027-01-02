import asyncio
import os
from pathlib import Path
from urllib.parse import urlsplit


async def stop(process):
    if process and process.returncode is None:
        try:
            process.terminate()
            await asyncio.wait_for(process.wait(), 3)
        except TimeoutError:
            process.kill()
            await process.wait()
        except ProcessLookupError:
            pass


class Bridge:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.process = None

    async def ready(self):
        from services import manga_bridge as bridge

        async with self.lock:
            if await asyncio.to_thread(bridge._is_bridge_healthy):
                return True
            addr = urlsplit(bridge._BRIDGE_URL)
            jar = Path(os.getenv("MANGA_BRIDGE_JAR", bridge._JAR_PATH))
            java = await asyncio.to_thread(bridge._find_java_executable)
            if (
                addr.hostname not in {"localhost", "127.0.0.1"}
                or not jar.is_file()
                or not java
            ):
                return False
            if not self.process or self.process.returncode is not None:
                self.process = await asyncio.create_subprocess_exec(
                    java,
                    "-Xms64m",
                    "-Xmx512m",
                    "-jar",
                    str(jar),
                    env=dict(os.environ, MANGA_BRIDGE_PORT=str(addr.port or 8091)),
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                )
            async with asyncio.timeout(25):
                while self.process.returncode is None:
                    await asyncio.sleep(0.4)
                    if await asyncio.to_thread(bridge._is_bridge_healthy):
                        return True
            return False


async def ffmpeg(command, progress, timeout=600):
    proc = await asyncio.create_subprocess_exec(
        command[0],
        "-nostdin",
        "-nostats",
        "-progress",
        "pipe:2",
        *command[1:],
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        async with asyncio.timeout(timeout):
            async for line in proc.stderr:
                key, _, value = line.decode(errors="replace").strip().partition("=")
                if key in {"out_time_us", "speed", "total_size", "progress"}:
                    progress(key, value)
            return await proc.wait()
    finally:
        await stop(proc)
