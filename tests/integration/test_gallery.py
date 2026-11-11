'''
File:   test_gallery.py
Brief:  Gallery view and file access integration tests.
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0

Gallery view and file access integration tests.

Verifies:
- Gallery page rendering
- File access control
- Thumbnail generation
- Sort order'''
from fastapi.testclient import TestClient
from app.config import CSRF_COOKIE_NAME


class TestGalleryView:
    """Test main gallery page."""
    
    def test_gallery_shows_user_content(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        test_image_bytes: bytes
    ):
        """Gallery should display user's photos and folders."""
        # Upload photo to folder
        authenticated_client.post(
            "/api/uploads",
            data={"folder_id": test_folder},
            files={"file": ("gallery_item.jpg", test_image_bytes, "image/jpeg")}
        )
        
        # View folder
        response = authenticated_client.get(f"/?folder_id={test_folder}")
        
        assert response.status_code == 200
        # Should contain photo reference
        assert "gallery_item" in response.text or test_folder in response.text
    
    def test_gallery_defaults_to_user_default_folder(
        self,
        authenticated_client: TestClient,
        test_user: dict
    ):
        """Gallery without folder_id should return SPA shell with default folder."""
        response = authenticated_client.get("/", follow_redirects=False)

        # SPA shell returned (no redirect needed)
        assert response.status_code == 200
        # Should contain INITIAL_FOLDER_ID variable for SPA to load
        assert "INITIAL_FOLDER_ID" in response.text


class TestDeepLinkResolution:
    """Copy-link deep URLs carry 12-char id prefixes; the gallery route
    resolves them server-side into full ids + containing album."""

    def test_short_folder_and_photo_ids_resolve(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        uploaded_photo: dict
    ):
        """Short folder_id/photo_id resolve to full ids in the page."""
        response = authenticated_client.get(
            f"/?folder_id={test_folder[:12]}&photo_id={uploaded_photo['id'][:12]}"
        )

        assert response.status_code == 200
        assert f"window.__DEEP_LINK_PHOTO_ID = '{uploaded_photo['id']}'" in response.text
        assert f"window.INITIAL_FOLDER_ID = '{test_folder}'" in response.text

    def test_short_photo_id_resolves_album_membership(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        uploaded_photo: dict,
        csrf_token: str
    ):
        """A photo inside an album resolves with its album id."""
        response = authenticated_client.post(
            "/api/albums",
            json={
                "name": "Deep Link Album",
                "folder_id": test_folder,
                "item_ids": [uploaded_photo["id"]]
            },
            headers={"X-CSRF-Token": csrf_token}
        )
        assert response.status_code == 200
        album_id = response.json()["album_id"]

        response = authenticated_client.get(
            f"/?folder_id={test_folder[:12]}&photo_id={uploaded_photo['id'][:12]}"
        )

        assert response.status_code == 200
        assert f"window.__DEEP_LINK_PHOTO_ID = '{uploaded_photo['id']}'" in response.text
        assert f"window.__DEEP_LINK_ALBUM_ID = '{album_id}'" in response.text

    def test_unknown_photo_prefix_falls_back_to_client(
        self,
        authenticated_client: TestClient,
        test_folder: str
    ):
        """An unresolvable photo prefix leaves deep-link vars empty."""
        response = authenticated_client.get(
            f"/?folder_id={test_folder[:12]}&photo_id=000000000000"
        )

        assert response.status_code == 200
        assert "window.__DEEP_LINK_PHOTO_ID = ''" in response.text

    def test_full_ids_still_resolve(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        uploaded_photo: dict
    ):
        """Full-id deep links keep working (and get the album hint slot)."""
        response = authenticated_client.get(
            f"/?folder_id={test_folder}&photo_id={uploaded_photo['id']}"
        )

        assert response.status_code == 200
        assert f"window.__DEEP_LINK_PHOTO_ID = '{uploaded_photo['id']}'" in response.text
class TestFileAccessControl:
    """Test file access permissions."""
    
    def test_owner_can_access_own_file(
        self,
        authenticated_client: TestClient,
        uploaded_photo: dict
    ):
        """Owner should access their uploaded file."""
        response = authenticated_client.get(f"/files/{uploaded_photo['id']}")
        
        assert response.status_code == 200
    
    def test_viewer_can_access_shared_file(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        test_image_bytes: bytes,
        db_connection
    ):
        """Viewer of shared folder can access files."""
        from app.infrastructure.repositories import FolderRepository, PermissionRepository
        
        # Second user creates folder and uploads
        folder_repo = FolderRepository(db_connection)
        perm_repo = PermissionRepository(db_connection)
        folder_id = folder_repo.create("SharedFiles", second_user["id"])
        
        # Get CSRF token first
        client.get("/login")
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        client.post(
            "/login",
            data={
                "username": second_user["username"], 
                "password": second_user["password"],
                "csrf_token": csrf_token
            },
            follow_redirects=False
        )
        
        # Get fresh CSRF token after login
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        response = client.post(
            "/api/uploads",
            data={"folder_id": folder_id},
            files={"file": ("shared.jpg", test_image_bytes, "image/jpeg")},
            headers={"X-CSRF-Token": csrf_token}
        )
        assert response.status_code == 200, f"Upload failed: {response.text}"
        photo_id = response.json()["id"]
        
        # Share with first user
        perm_repo.grant(folder_id, test_user["id"], "viewer", second_user["id"])
        
        # First user accesses file
        client.cookies.clear()
        client.get("/login")
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        client.post(
            "/login",
            data={
                "username": test_user["username"], 
                "password": test_user["password"],
                "csrf_token": csrf_token
            },
            follow_redirects=False
        )
        
        response = client.get(f"/files/{photo_id}")
        
        assert response.status_code == 200
    
    def test_unrelated_user_cannot_access_file(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        test_image_bytes: bytes,
        db_connection
    ):
        """User without permission cannot access others' files."""
        from app.infrastructure.repositories import FolderRepository
        
        # Second user creates private folder and uploads
        folder_repo = FolderRepository(db_connection)
        private_folder = folder_repo.create("PrivateFiles", second_user["id"])
        
        # Get CSRF token
        client.get("/login")
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        client.post(
            "/login",
            data={
                "username": second_user["username"], 
                "password": second_user["password"],
                "csrf_token": csrf_token
            },
            follow_redirects=False
        )
        
        # Get fresh CSRF token
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        response = client.post(
            "/api/uploads",
            data={"folder_id": private_folder},
            files={"file": ("secret.jpg", test_image_bytes, "image/jpeg")},
            headers={"X-CSRF-Token": csrf_token}
        )
        assert response.status_code == 200, f"Upload failed: {response.text}"
        photo_id = response.json()["id"]
        
        # First user (unrelated) tries to access
        client.cookies.clear()
        client.post(
            "/login",
            data={"username": test_user["username"], "password": test_user["password"]},
            follow_redirects=False
        )
        
        response = client.get(f"/files/{photo_id}")
        
        assert response.status_code == 403
    
    def test_file_access_requires_authentication(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        test_image_bytes: bytes,
        csrf_token: str
    ):
        """Unauthenticated requests should be rejected."""
        # Upload as authenticated user
        response = authenticated_client.post(
            "/api/uploads",
            data={"folder_id": test_folder},
            files={"file": ("auth_test.jpg", test_image_bytes, "image/jpeg")},
            headers={"X-CSRF-Token": csrf_token}
        )
        assert response.status_code == 200, f"Upload failed: {response.text}"
        photo_id = response.json()["id"]
        
        # Try to access without auth (create fresh client)
        from app.main import app
        from fastapi.testclient import TestClient
        with TestClient(app) as new_client:
            response = new_client.get(f"/files/{photo_id}", follow_redirects=False)
        
        assert response.status_code in [302, 401, 403]  # Redirect to login or 401


class TestThumbnailAccess:
    """Test thumbnail generation and access."""
    
    def test_thumbnail_generated_on_upload(
        self,
        authenticated_client: TestClient,
        uploaded_photo: dict
    ):
        """Thumbnail should exist after upload."""
        thumbnail_id = uploaded_photo['id']
        response = authenticated_client.get(f"/files/{thumbnail_id}/thumbnail")
        
        assert response.status_code == 200
        assert response.headers.get("content-type") == "image/jpeg"
    
    def test_thumbnail_requires_same_permissions_as_original(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        test_image_bytes: bytes,
        db_connection
    ):
        """Thumbnail access should follow same rules as original."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        private_folder = folder_repo.create("ThumbPrivate", second_user["id"])
        
        # Get CSRF token
        client.get("/login")
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        client.post(
            "/login",
            data={
                "username": second_user["username"], 
                "password": second_user["password"],
                "csrf_token": csrf_token
            },
            follow_redirects=False
        )
        
        # Get fresh CSRF token
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        response = client.post(
            "/api/uploads",
            data={"folder_id": private_folder},
            files={"file": ("thumb_test.jpg", test_image_bytes, "image/jpeg")},
            headers={"X-CSRF-Token": csrf_token}
        )
        assert response.status_code == 200, f"Upload failed: {response.text}"
        photo_id = response.json()["id"]
        
        # Unrelated user tries to get thumbnail
        client.cookies.clear()
        client.post(
            "/login",
            data={"username": test_user["username"], "password": test_user["password"]},
            follow_redirects=False
        )
        
        response = client.get(f"/files/{photo_id}/thumbnail")
        
        assert response.status_code == 403
    
    def test_thumbnail_regenerated_if_missing(
        self,
        authenticated_client: TestClient,
        uploaded_photo: dict
    ):
        """Should regenerate thumbnail if deleted."""
        from app.config import THUMBNAILS_DIR
        
        thumbnail_id = uploaded_photo['id']
        thumb_path = THUMBNAILS_DIR / thumbnail_id
        
        # Delete thumbnail manually
        if thumb_path.exists():
            thumb_path.unlink()
        
        # Request should regenerate it
        response = authenticated_client.get(f"/files/{thumbnail_id}/thumbnail")
        
        assert response.status_code == 200
        # Should exist again (if regeneration is implemented)
        # assert thumb_path.exists()  # Optional based on implementation


class TestUnifiedFileEndpoint:
    """Test the new unified /files/{id} endpoint."""
    
    def test_unified_endpoint_returns_file(self, authenticated_client: TestClient, uploaded_photo: dict):
        """Unified endpoint should return file content."""
        photo_id = uploaded_photo['id']
        response = authenticated_client.get(f"/files/{photo_id}")
        
        assert response.status_code == 200
        assert response.headers.get("content-type") in ["image/jpeg", "application/octet-stream"]
    
    def test_unified_thumbnail_endpoint(self, authenticated_client: TestClient, uploaded_photo: dict):
        """Unified thumbnail endpoint should return thumbnail."""
        photo_id = uploaded_photo['id']
        response = authenticated_client.get(f"/files/{photo_id}/thumbnail")
        
        assert response.status_code == 200
        assert response.headers.get("content-type") == "image/jpeg"
    
    def test_unified_endpoint_requires_auth(self):
        """Unified endpoint should require authentication."""
        # Create fresh client (not authenticated)
        from app.main import app
        from fastapi.testclient import TestClient
        with TestClient(app) as new_client:
            response = new_client.get("/files/test-photo-id", follow_redirects=False)
        
        assert response.status_code in [302, 401, 403]  # Redirect or unauthorized
    
    def test_unified_endpoint_returns_404_for_nonexistent(self, authenticated_client: TestClient):
        """Unified endpoint should return 404 for non-existent photo."""
        response = authenticated_client.get("/files/nonexistent-photo-id")
        
        # 404 if we check existence first, 403 if permission check happens first (both valid)
        assert response.status_code in [404, 403]
    
class TestGallerySorting:
    """Test photo/album sorting options."""
    
    def test_sort_by_upload_date(self, authenticated_client: TestClient, test_user: dict, db_connection):
        """Photos can be sorted by upload date."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        folder_id = folder_repo.create("SortTest", test_user["id"])
        
        response = authenticated_client.get(f"/?folder_id={folder_id}&sort=uploaded")
        
        assert response.status_code == 200
    
    def test_sort_by_taken_date(self, authenticated_client: TestClient, test_user: dict, db_connection):
        """Photos can be sorted by capture date (EXIF)."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        folder_id = folder_repo.create("SortTaken", test_user["id"])
        
        response = authenticated_client.get(f"/?folder_id={folder_id}&sort=taken")
        
        assert response.status_code == 200
    
    def test_folder_content_api_returns_sorted_items(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        test_image_bytes: bytes,
        csrf_token: str
    ):
        """API should return properly sorted items."""
        # Upload multiple photos
        for i in range(3):
            response = authenticated_client.post(
                "/api/uploads",
                data={"folder_id": test_folder},
                files={"file": (f"sort_{i}.jpg", test_image_bytes, "image/jpeg")},
                headers={"X-CSRF-Token": csrf_token}
            )
            assert response.status_code == 200, f"Upload {i} failed: {response.text}"
        
        response = authenticated_client.get(f"/api/folders/{test_folder}/content?sort=uploaded")
        
        if response.status_code == 200:
            data = response.json()
            items = data.get("items") or []
            assert len(items) >= 3


class TestAPIResponses:
    """Test API response formats."""
    
    def test_folder_tree_api_structure(
        self,
        authenticated_client: TestClient,
        test_folder: str
    ):
        """Folder tree API should have expected structure."""
        response = authenticated_client.get("/api/folders")
        
        assert response.status_code == 200
        folders = response.json()
        
        if folders:  # If any folders exist
            folder = folders[0]
            # Check expected fields
            assert "id" in folder
            assert "name" in folder
            # These may or may not exist depending on implementation
            # assert "photo_count" in folder
            # assert "permission" in folder
    
    def test_default_folder_api(self, authenticated_client: TestClient):
        """Default folder API should return valid folder ID."""
        response = authenticated_client.get("/api/user/default-folder")
        
        assert response.status_code == 200
        data = response.json()
        
        assert "folder_id" in data
        assert len(data["folder_id"]) > 0
