'''
File:   main.py
Brief:  Photo Gallery Application - FastAPI entry point.
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0
'''
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from .config import BASE_DIR, EXTERNAL_HOST, ROOT_PATH, USE_JXL
from .database import init_db, cleanup_expired_sessions
from .middleware import AuthMiddleware, CSRFMiddleware, BasePathMiddleware, SecurityHeadersMiddleware, RateLimitMiddleware
from .infrastructure.services.backup import backup_scheduler
from .infrastructure.services.tag_stats_scheduler import tag_stats_scheduler

# Import routers
from .routes.auth import router as auth_router
from .routes.gallery import router as gallery_router
from .routes.folders import router as folders_router, users_router
from .routes.tags import router as tags_router
from .routes.admin import router as admin_router
from .routes.admin_tags import router as admin_tags_router
from .routes.webauthn import router as webauthn_router
from .routes.user_settings import router as user_settings_router
from .routes.ai_provider_settings import router as ai_provider_settings_router
from .routes.ai_chat import router as ai_chat_router
from .routes.ai_agents import router as ai_agents_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan handler."""
    init_db()
    cleanup_expired_sessions()
    backup_scheduler.start()
    tag_stats_scheduler.start()
    yield
    backup_scheduler.stop()
    tag_stats_scheduler.stop()


app = FastAPI(title="Photo Gallery", lifespan=lifespan, root_path=ROOT_PATH)

app.add_middleware(SecurityHeadersMiddleware)
# BasePathMiddleware redirects root requests before auth check
app.add_middleware(BasePathMiddleware)
app.add_middleware(AuthMiddleware)
app.add_middleware(CSRFMiddleware)
# RateLimit innermost so it rejects abuse before expensive checks
app.add_middleware(RateLimitMiddleware)

# Static files
app.mount("/static", StaticFiles(directory=BASE_DIR / "app" / "static"), name="static")

app.include_router(auth_router)
app.include_router(gallery_router)
app.include_router(folders_router)
app.include_router(users_router)
app.include_router(tags_router)
app.include_router(admin_router)
app.include_router(webauthn_router)
app.include_router(user_settings_router)
app.include_router(admin_tags_router)
app.include_router(ai_provider_settings_router)
app.include_router(ai_chat_router)
app.include_router(ai_agents_router)

# =============================================================================
# SPA serving (Vue build in app/static/dist)
# =============================================================================

DIST_DIR = BASE_DIR / "app" / "static" / "dist"
# API/data prefixes never fall through to the SPA shell.
SPA_EXCLUDED_PREFIXES = ("api/", "files/", "upload-bulk", "upload-album", "static/")


@app.get("/{full_path:path}", include_in_schema=False)
async def spa_fallback(full_path: str) -> HTMLResponse:
    """Serve the SPA shell for client-side routes.

    Asset URLs in the built index.html are relative ('./assets/...'); they are
    rewritten to the absolute static mount so deep links keep working, and the
    runtime base path is injected for the router/API client.
    """
    if full_path.startswith(SPA_EXCLUDED_PREFIXES):
        raise HTTPException(status_code=404, detail="Not Found")

    index_file = DIST_DIR / "index.html"
    if not index_file.is_file():
        # No Vue build present: legacy page routes (registered above) still serve.
        raise HTTPException(status_code=404, detail="Not Found")

    base = (ROOT_PATH + "/") if ROOT_PATH else "/"
    html = index_file.read_text(encoding="utf-8")
    html = html.replace('"./assets/', f'"{base}static/dist/assets/')
    html = html.replace(
        "</head>",
        f'<script>window.__SYNTH_BASE_URL__ = "{base}";'
        f"window.__SYNTH_USE_JXL__ = {str(USE_JXL).lower()};"
        f'window.__SYNTH_EXTERNAL_HOST__ = "{EXTERNAL_HOST}";</script></head>',
    )
    return HTMLResponse(html)
