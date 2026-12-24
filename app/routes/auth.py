'''
File:   auth.py
Brief:  Authentication routes.
Author: Mistress-Lukutar
Date:   2026-12-24
Version: v2.1.1
'''
import hashlib
from contextlib import contextmanager

from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import RedirectResponse, JSONResponse
from pydantic import BaseModel

from ..application.services import AuthService
from ..config import SESSION_COOKIE, SESSION_MAX_AGE, ROOT_PATH, COOKIE_SECURE
from ..database import create_connection
from ..infrastructure.repositories import UserRepository, SessionRepository
from ..infrastructure.services.encryption import dek_cache
from ..infrastructure.services.audit_log import (
    log_failed_login,
    log_successful_login,
    log_logout,
    log_password_reset,
)


def _generate_fingerprint(request: Request) -> str:
    """Generate browser fingerprint from request headers."""
    user_agent = request.headers.get("user-agent", "")
    accept_lang = request.headers.get("accept-language", "")
    fingerprint_data = f"{user_agent}:{accept_lang}"
    return hashlib.sha256(fingerprint_data.encode()).hexdigest()

router = APIRouter()


@contextmanager
def get_auth_service():
    """Create AuthService with repositories and ensure connection is closed."""
    db = create_connection()
    try:
        yield AuthService(
            user_repository=UserRepository(db),
            session_repository=SessionRepository(db)
        )
    finally:
        db.close()


def _is_safe_redirect(url: str) -> bool:
    """Validate redirect URL to prevent open redirects."""
    return (
        url.startswith("/")
        and not url.startswith("//")
        and not url.startswith("/\\")
    )




@router.get("/logout")
def logout(request: Request):
    """Logout user."""
    session_id = request.cookies.get(SESSION_COOKIE)
    if session_id:
        with get_auth_service() as service:
            # Get user ID before deleting session to clear DEK cache
            session = service.get_session(session_id)
            if session:
                dek_cache.invalidate(session["user_id"])
            service.delete_session(session_id)

    response = RedirectResponse(url=f"{ROOT_PATH}/login", status_code=302)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


# ============================================================================
# Recovery Key Login
# ============================================================================

class RecoveryKeyLoginRequest(BaseModel):
    username: str
    recovery_key: str


class PasswordResetRequest(BaseModel):
    reset_token: str
    new_password: str


@router.post("/api/auth/recover")
def recover_with_key(request: Request, data: RecoveryKeyLoginRequest):
    """Authenticate with recovery key and get reset token."""
    with get_auth_service() as service:
        user, reset_token = service.authenticate_with_recovery_key(
            data.username,
            data.recovery_key
        )
    
    if not user:
        raise HTTPException(status_code=401, detail="Invalid username or recovery key")
    
    return {
        "status": "ok",
        "message": "Recovery successful. Please set a new password.",
        "reset_token": reset_token,
        "username": user["username"]
    }




# ============================================================================
# JSON auth API for the Vue SPA
# ============================================================================

class JsonLoginRequest(BaseModel):
    username: str
    password: str
    next: str = ""


class JsonResetPasswordRequest(BaseModel):
    reset_token: str
    new_password: str
    confirm_password: str


@router.get("/api/auth/me")
def auth_me(request: Request) -> dict:
    """Return the signed-in user for the SPA, plus DEK readiness.

    ``needs_password`` is true when a session exists but the DEK is not
    cached (server restart or cache expiry) — the SPA then shows the login
    form asking for the password again.
    """
    session_id = request.cookies.get(SESSION_COOKIE)
    if not session_id:
        raise HTTPException(status_code=401, detail="Not authenticated")

    with get_auth_service() as service:
        session = service.get_session(session_id)
        if not session:
            raise HTTPException(status_code=401, detail="Not authenticated")
        user_id = session["user_id"]
        enc_keys = service.get_encryption_keys(user_id)
        dek_ready = not enc_keys or service.is_dek_cached(user_id)
        needs_password = bool(enc_keys) and not dek_ready

    db = create_connection()
    try:
        user = UserRepository(db).get_by_id(user_id)
    finally:
        db.close()
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated")

    return {
        "id": user["id"],
        "username": user["username"],
        "display_name": user.get("display_name") or user["username"],
        "is_admin": bool(user.get("is_admin")),
        "dek_ready": dek_ready,
        "needs_password": needs_password,
    }


@router.post("/api/auth/login")
def json_login(request: Request, data: JsonLoginRequest) -> dict:
    """JSON login for the SPA: same DEK flow as the form route.

    Returns the safe redirect target; the session cookie is set on the
    response so the SPA can navigate client-side afterwards.
    """
    with get_auth_service() as service:
        user = service.authenticate(data.username, data.password)

    if not user:
        log_failed_login(
            username=data.username,
            ip=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent")
        )
        raise HTTPException(status_code=401, detail="Invalid username or password")

    log_successful_login(
        user_id=user["id"],
        username=user["username"],
        ip=request.client.host if request.client else None
    )

    fingerprint = _generate_fingerprint(request)
    with get_auth_service() as service:
        session_id = service.create_session(
            user["id"],
            fingerprint=fingerprint,
            ip_address=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent")
        )
        enc_keys = service.get_encryption_keys(user["id"])
        if enc_keys:
            # User has encryption set up - decrypt DEK and cache it
            service.decrypt_and_cache_dek(
                user["id"], data.password,
                session_id=session_id, ttl_seconds=SESSION_MAX_AGE
            )
        else:
            # New user or encryption not set up yet - generate DEK
            dek, _salt = service.setup_encryption(user["id"], data.password)
            service.store_dek_in_session(session_id, dek)

    redirect_url = data.next if _is_safe_redirect(data.next) else "/"
    response = JSONResponse({"redirect": redirect_url})
    response.set_cookie(
        key=SESSION_COOKIE,
        value=session_id,
        httponly=True,
        samesite="lax",
        secure=COOKIE_SECURE,
        max_age=SESSION_MAX_AGE,
        path="/"
    )
    return response


@router.post("/api/auth/logout")
def json_logout(request: Request) -> dict:
    """JSON logout for the SPA: invalidates the session and DEK cache."""
    session_id = request.cookies.get(SESSION_COOKIE)
    if session_id:
        with get_auth_service() as service:
            session = service.get_session(session_id)
            if session:
                dek_cache.invalidate(session["user_id"])
            service.delete_session(session_id)

    response = JSONResponse({"status": "ok"})
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


@router.get("/api/auth/reset-status")
def reset_status(token: str = "") -> dict:
    """Validate a password-reset token for the SPA reset view (public)."""
    if not token:
        return {"valid_token": False}

    with get_auth_service() as service:
        user_id = service.validate_reset_token(token)
    return {"valid_token": bool(user_id)}


@router.post("/api/auth/reset-password")
def json_reset_password(request: Request, data: JsonResetPasswordRequest) -> dict:
    """Complete a password reset and open a session (SPA variant).

    The path is public (CSRF middleware skips it), so the double-submit
    token is validated here — same posture as the legacy form route.
    """
    expected_token = getattr(request.state, "csrf_token", "")
    if not expected_token or request.headers.get("X-CSRF-Token", "") != expected_token:
        raise HTTPException(status_code=403, detail="Invalid CSRF token")

    if data.new_password != data.confirm_password:
        raise HTTPException(status_code=400, detail="Passwords do not match")
    if len(data.new_password) < 12:
        raise HTTPException(status_code=400, detail="Password must be at least 12 characters")

    with get_auth_service() as service:
        try:
            user, session_id = service.complete_password_reset(
                data.reset_token,
                data.new_password,
                fingerprint=_generate_fingerprint(request),
                ip_address=request.client.host if request.client else None,
                user_agent=request.headers.get("user-agent")
            )
        except HTTPException as e:
            raise HTTPException(status_code=400, detail=str(e.detail)) from e

    log_password_reset(
        user_id=user["id"],
        ip=request.client.host if request.client else None
    )

    response = JSONResponse({"redirect": "/"})
    response.set_cookie(
        key=SESSION_COOKIE,
        value=session_id,
        httponly=True,
        samesite="lax",
        secure=COOKIE_SECURE,
        max_age=SESSION_MAX_AGE,
        path="/"
    )
    return response
