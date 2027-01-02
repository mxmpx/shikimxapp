from fastapi.responses import ORJSONResponse


async def internal_error(request, exc):
    return ORJSONResponse({"error": "Internal Server Error"}, status_code=500)
