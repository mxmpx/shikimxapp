import asyncio
from urllib.parse import urlsplit

from services.stream_resolver import is_safe_public_url


async def public_url(url):
    try:
        parts = urlsplit(url)
        if not parts.hostname or parts.username or parts.password or "\\" in url:
            return False
        return await asyncio.to_thread(is_safe_public_url, url)
    except (ValueError, UnicodeError):
        return False
