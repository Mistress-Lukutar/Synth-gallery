'''
File:   test_auth_json.py
Brief:  JSON auth API integration tests for the Vue SPA.
Author: Mistress-Lukutar
Date:   2026-12-24
Version: v2.1.1

Verifies the JSON auth endpoints added for the SPA rewrite:
- GET  /api/auth/me (session info + DEK readiness)
- POST /api/auth/login / /api/auth/logout
- GET  /api/auth/reset-status
- POST /api/auth/reset-password validation
'''
from fastapi.testclient import TestClient

from app.config import CSRF_COOKIE_NAME, SESSION_COOKIE


def _csrf(client: TestClient) -> dict:
    """Headers carrying the double-submit CSRF token for mutations."""
    client.get("/api/auth/me")  # ensures the CSRF cookie exists
    return {"X-CSRF-Token": client.cookies.get(CSRF_COOKIE_NAME, "")}


class TestAuthMe:
    """GET /api/auth/me session introspection."""

    def test_me_unauthenticated_returns_401(self, client: TestClient):
        response = client.get("/api/auth/me")
        assert response.status_code == 401

    def test_me_returns_user_with_dek_state(self, authenticated_client: TestClient):
        response = authenticated_client.get("/api/auth/me")
        assert response.status_code == 200
        data = response.json()
        assert data["username"] == "testuser"
        assert data["dek_ready"] is True
        assert data["needs_password"] is False
        assert "is_admin" in data


class TestJsonLogin:
    """POST /api/auth/login JSON variant of the form login."""

    def test_login_success_sets_session_cookie(self, client: TestClient, test_user: dict):
        response = client.post(
            "/api/auth/login",
            json={"username": test_user["username"], "password": test_user["password"]},
            headers=_csrf(client),
        )
        assert response.status_code == 200
        assert response.json()["redirect"] == "/"
        assert SESSION_COOKIE in response.cookies

    def test_login_rejects_unsafe_next(self, client: TestClient, test_user: dict):
        response = client.post(
            "/api/auth/login",
            json={
                "username": test_user["username"],
                "password": test_user["password"],
                "next": "//evil.example.com",
            },
            headers=_csrf(client),
        )
        assert response.status_code == 200
        assert response.json()["redirect"] == "/"

    def test_login_invalid_credentials_returns_401(self, client: TestClient, test_user: dict):
        response = client.post(
            "/api/auth/login",
            json={"username": test_user["username"], "password": "wrong-password"},
            headers=_csrf(client),
        )
        assert response.status_code == 401
        assert response.json()["detail"] == "Invalid username or password"

    def test_login_without_csrf_header_is_allowed(self, client: TestClient, test_user: dict):
        # Parity with the legacy form login: /api/auth/login is a public
        # path, so the CSRF middleware skips it (login-CSRF is out of scope).
        response = client.post(
            "/api/auth/login",
            json={"username": test_user["username"], "password": test_user["password"]},
        )
        assert response.status_code == 200


class TestJsonLogout:
    """POST /api/auth/logout invalidates session and DEK cache."""

    def test_logout_clears_session(self, authenticated_client: TestClient):
        response = authenticated_client.post("/api/auth/logout", headers=_csrf(authenticated_client))
        assert response.status_code == 200
        assert authenticated_client.get("/api/auth/me").status_code == 401


class TestResetFlow:
    """Reset-status validation and reset-password guards."""

    def test_reset_status_without_token_is_invalid(self, client: TestClient):
        response = client.get("/api/auth/reset-status")
        assert response.status_code == 200
        assert response.json()["valid_token"] is False

    def test_reset_status_with_garbage_token_is_invalid(self, client: TestClient):
        response = client.get("/api/auth/reset-status?token=not-a-real-token")
        assert response.status_code == 200
        assert response.json()["valid_token"] is False

    def test_reset_password_rejects_mismatch(self, client: TestClient):
        response = client.post(
            "/api/auth/reset-password",
            json={
                "reset_token": "whatever",
                "new_password": "NewPassword123!",
                "confirm_password": "DifferentPassword123!",
            },
            headers=_csrf(client),
        )
        assert response.status_code == 400
        assert response.json()["detail"] == "Passwords do not match"

    def test_reset_password_rejects_short_password(self, client: TestClient):
        response = client.post(
            "/api/auth/reset-password",
            json={
                "reset_token": "whatever",
                "new_password": "short",
                "confirm_password": "short",
            },
            headers=_csrf(client),
        )
        assert response.status_code == 400
        assert "12 characters" in response.json()["detail"]

    def test_reset_password_requires_csrf(self, client: TestClient):
        response = client.post(
            "/api/auth/reset-password",
            json={
                "reset_token": "whatever",
                "new_password": "NewPassword123!",
                "confirm_password": "NewPassword123!",
            },
        )
        assert response.status_code == 403