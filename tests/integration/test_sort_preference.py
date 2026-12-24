'''
File:   test_sort_preference.py
Brief:  Sort preference persistence tests.
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0

Sort preference persistence tests.

Verifies:
- Sort preference saved per folder
- Sort preference retrieved correctly
- Sort preference defaults to ``'uploaded'``'''

def json_login(client, username: str, password: str) -> None:
    """Log in through the JSON auth API (the legacy form route is gone)."""
    response = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
    )
    assert response.status_code == 200, "JSON login should succeed"


from fastapi.testclient import TestClient
from app.config import CSRF_COOKIE_NAME


class TestSortPreferenceAPI:
    """Test sort preference API endpoints."""
    
    def test_save_sort_preference(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        csrf_token: str
    ):
        """Sort preference can be saved for a folder."""
        response = authenticated_client.put(
            f"/api/folders/{test_folder}/sort",
            json={"sort_by": "taken"},
            headers={"X-CSRF-Token": csrf_token}
        )
        
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "ok"
        assert data["sort_by"] == "taken"
    
    def test_retrieve_saved_sort_preference(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        csrf_token: str
    ):
        """Saved sort preference can be retrieved via dedicated endpoint."""
        # Save preference
        authenticated_client.put(
            f"/api/folders/{test_folder}/sort",
            json={"sort_by": "taken"},
            headers={"X-CSRF-Token": csrf_token}
        )
        
        # Get sort preference via dedicated endpoint
        response = authenticated_client.get(f"/api/folders/{test_folder}/sort")
        
        assert response.status_code == 200
        data = response.json()
        assert data.get("sort_by") == "taken"
    
    def test_default_sort_preference_is_uploaded(
        self,
        authenticated_client: TestClient,
        test_user: dict,
        db_connection
    ):
        """Default sort preference is 'uploaded' when not set."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        folder_id = folder_repo.create("NoPrefFolder", test_user["id"])
        
        # Get sort preference via dedicated endpoint
        response = authenticated_client.get(f"/api/folders/{folder_id}/sort")
        
        assert response.status_code == 200
        data = response.json()
        assert data.get("sort_by") == "uploaded"
    
    def test_sort_preference_is_per_folder(
        self,
        authenticated_client: TestClient,
        test_user: dict,
        db_connection,
        csrf_token: str
    ):
        """Each folder has its own sort preference."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        folder1 = folder_repo.create("Folder1", test_user["id"])
        folder2 = folder_repo.create("Folder2", test_user["id"])
        
        # Set different preferences
        authenticated_client.put(
            f"/api/folders/{folder1}/sort",
            json={"sort_by": "taken"},
            headers={"X-CSRF-Token": csrf_token}
        )
        authenticated_client.put(
            f"/api/folders/{folder2}/sort",
            json={"sort_by": "uploaded"},
            headers={"X-CSRF-Token": csrf_token}
        )
        
        # Verify each folder has correct preference via dedicated endpoint
        resp1 = authenticated_client.get(f"/api/folders/{folder1}/sort")
        resp2 = authenticated_client.get(f"/api/folders/{folder2}/sort")
        
        assert resp1.json().get("sort_by") == "taken"
        assert resp2.json().get("sort_by") == "uploaded"
    
    def test_invalid_sort_option_rejected(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        csrf_token: str
    ):
        """Invalid sort option returns error."""
        response = authenticated_client.put(
            f"/api/folders/{test_folder}/sort",
            json={"sort_by": "invalid_sort"},
            headers={"X-CSRF-Token": csrf_token}
        )
        
        assert response.status_code == 422
    
    def test_sort_preference_requires_access(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        db_connection
    ):
        """Cannot set sort preference for folder without access."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        private_folder = folder_repo.create("PrivateSortFolder", second_user["id"])
        
        # Login as first user
        client.get("/api/auth/me")
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        json_login(client, test_user["username"], test_user["password"])
        
        # Try to set preference on private folder
        response = client.put(
            f"/api/folders/{private_folder}/sort",
            json={"sort_by": "taken"},
            headers={"X-CSRF-Token": client.cookies.get(CSRF_COOKIE_NAME, '')}
        )
        
        assert response.status_code == 403
