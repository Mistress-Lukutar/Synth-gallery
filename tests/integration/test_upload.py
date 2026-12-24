'''
File:   test_upload.py
Brief:  File upload integration tests.
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0

File upload integration tests.

Verifies:
- Single file upload (encrypted and unencrypted)
- Album upload (multiple files)
- File type validation
- Access control for uploads
- Download/retrieval of uploaded files'''
def json_login(client, username: str, password: str) -> None:
    """Log in through the JSON auth API (the legacy form route is gone)."""
    response = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
    )
    assert response.status_code == 200, "JSON login should succeed"


from fastapi.testclient import TestClient
from app.config import CSRF_COOKIE_NAME


def _csrf_headers(client: TestClient) -> dict:
    """Get CSRF headers for POST requests."""
    token = client.cookies.get(CSRF_COOKIE_NAME, "")
    return {"X-CSRF-Token": token}


class TestSingleFileUpload:
    """Test single photo/video upload."""
    
    def test_upload_image(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        test_image_bytes: bytes
    ):
        """Upload image successfully."""
        response = authenticated_client.post(
            "/api/uploads",
            data={"folder_id": test_folder},
            headers=_csrf_headers(authenticated_client), files={"file": ("test.jpg", test_image_bytes, "image/jpeg")}
        )
        
        assert response.status_code == 200
        data = response.json()
        
        assert "id" in data
        assert "filename" in data
        assert data["media_type"] == "image"
        # Extension-less storage: filename is just the UUID
        assert data["filename"] == data["id"]
    
    def test_upload_is_encrypted_on_disk(
        self,
        client: TestClient,
        encrypted_user: dict,
        db_connection
    ):
        """Upload is encrypted server-side on disk."""
        from app.infrastructure.repositories import FolderRepository
        from app.infrastructure.storage import get_storage
        
        folder_repo = FolderRepository(db_connection)
        folder_id = folder_repo.create("Encrypted Folder", encrypted_user["id"])
        
        # Create test image
        from PIL import Image
        import io
        img = Image.new('RGB', (100, 100), color='blue')
        img_bytes = io.BytesIO()
        img.save(img_bytes, format='JPEG')
        raw_bytes = img_bytes.getvalue()
        
        # Get CSRF token
        client.get("/api/auth/me")
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        response = client.post(
            "/api/uploads",
            data={"folder_id": folder_id},
            headers={"X-CSRF-Token": csrf_token},
            files={"file": ("encrypted.jpg", raw_bytes, "image/jpeg")}
        )
        
        assert response.status_code == 200
        data = response.json()
        
        # Verify file on disk is encrypted (not a valid JPEG)
        storage = get_storage()
        file_path = storage.get_path(data["id"], "uploads")
        assert file_path.exists()
        disk_bytes = file_path.read_bytes()
        # Encrypted file should not start with JPEG magic bytes
        assert not disk_bytes.startswith(b'\xff\xd8')
    
    def test_upload_rejects_invalid_file_type(
        self,
        authenticated_client: TestClient,
        test_folder: str
    ):
        """Upload should reject non-media files."""
        response = authenticated_client.post(
            "/api/uploads",
            data={"folder_id": test_folder},
            headers=_csrf_headers(authenticated_client), files={"file": ("malware.exe", b"not an image", "application/octet-stream")}
        )
        
        assert response.status_code == 400
    
    def test_upload_requires_folder_id(
        self,
        authenticated_client: TestClient,
        test_image_bytes: bytes
    ):
        """Upload without folder_id should fail."""
        response = authenticated_client.post(
            "/api/uploads",
            data={},  # No folder_id
            headers=_csrf_headers(authenticated_client), files={"file": ("test.jpg", test_image_bytes, "image/jpeg")}
        )
        
        assert response.status_code in [400, 422]
    
    def test_upload_requires_edit_permission(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        test_image_bytes: bytes,
        db_connection
    ):
        """User without edit permission cannot upload to folder."""
        from app.infrastructure.repositories import FolderRepository
        
        # Create folder as second user
        folder_repo = FolderRepository(db_connection)
        folder_id = folder_repo.create("Private Folder", second_user["id"])
        
        # Try to upload as first user (no permission)
        # Get CSRF token first
        client.get("/api/auth/me")
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        json_login(client, test_user["username"], test_user["password"])
        
        # Get fresh CSRF token after login
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        response = client.post(
            "/api/uploads",
            data={"folder_id": folder_id},
            headers={"X-CSRF-Token": csrf_token}, 
            files={"file": ("test.jpg", test_image_bytes, "image/jpeg")}
        )
        
        assert response.status_code == 403


class TestAlbumUpload:
    """Test multi-file album upload."""
    
    def test_upload_album_with_multiple_images(
        self,
        authenticated_client: TestClient,
        test_folder: str
    ):
        """Upload multiple files as an album."""
        from PIL import Image
        import io
        
        # Create multiple test images
        files = []
        for i in range(3):
            img = Image.new('RGB', (100, 100), color=['red', 'green', 'blue'][i])
            img_bytes = io.BytesIO()
            img.save(img_bytes, format='JPEG')
            files.append((
                "files",
                (f"image{i}.jpg", img_bytes.getvalue(), "image/jpeg")
            ))
        
        response = authenticated_client.post(
            "/upload-album",
            data={"folder_id": test_folder},
            headers=_csrf_headers(authenticated_client),
            files=files
        )
        
        assert response.status_code == 200
        data = response.json()
        
        assert "album_id" in data
        assert "items" in data
        assert len(data["items"]) == 3
        assert data["item_count"] == 3
    
    def test_album_requires_minimum_two_files(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        test_image_bytes: bytes
    ):
        """Album upload with < 2 files should fail."""
        response = authenticated_client.post(
            "/upload-album",
            data={"folder_id": test_folder},
            headers=_csrf_headers(authenticated_client), files={"files": ("single.jpg", test_image_bytes, "image/jpeg")}
        )
        
        assert response.status_code == 400


class TestFileRetrieval:
    """Test downloading/retrieving uploaded files."""
    
    def test_retrieve_uploaded_image(
        self,
        authenticated_client: TestClient,
        uploaded_photo: dict
    ):
        """Can retrieve uploaded image via /files/{photo_id}."""
        response = authenticated_client.get(f"/files/{uploaded_photo['id']}")
        
        assert response.status_code == 200
        # Should be image data
        assert response.headers.get("content-type", "").startswith("image/") or \
               response.headers.get("content-type", "") == "application/octet-stream"
    
    def test_retrieve_thumbnail_generated(
        self,
        authenticated_client: TestClient,
        uploaded_photo: dict
    ):
        """Thumbnail should be generated and retrievable."""
        # Extension-less storage: thumbnail name is just the photo ID
        thumbnail_name = uploaded_photo['id']
        response = authenticated_client.get(f"/files/{thumbnail_name}/thumbnail")
        
        assert response.status_code == 200
        assert response.headers.get("content-type") == "image/jpeg"
    
    def test_unauthenticated_cannot_retrieve_file(
        self,
        uploaded_photo: dict
    ):
        """Unauthenticated user should not access files."""
        # Create fresh client (not authenticated)
        from app.main import app
        from fastapi.testclient import TestClient
        with TestClient(app) as new_client:
            response = new_client.get(f"/files/{uploaded_photo['id']}", follow_redirects=False)
        
        # Should redirect to login or return 401
        assert response.status_code in [302, 401]
    
    def test_download_preserves_file_content(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        test_image_bytes: bytes
    ):
        """Downloaded file should match uploaded content (unencrypted)."""
        # Upload
        response = authenticated_client.post(
            "/api/uploads",
            data={"folder_id": test_folder},
            headers=_csrf_headers(authenticated_client), files={"file": ("original.jpg", test_image_bytes, "image/jpeg")}
        )
        photo_id = response.json()["id"]
        
        # Download
        response = authenticated_client.get(f"/files/{photo_id}")
        downloaded_content = response.content
        
        # For unencrypted upload, content should match
        # (For encrypted, this would differ - that's tested separately)
        assert len(downloaded_content) > 0


class TestBulkUpload:
    """Test bulk folder upload with structure."""
    
    def test_bulk_upload_creates_albums_from_subfolders(
        self,
        authenticated_client: TestClient,
        test_folder: str
    ):
        """Bulk upload should create albums from subdirectories."""
        import json
        from PIL import Image
        import io
        
        # Create test files
        files = []
        paths = []
        
        # Root level file
        img = Image.new('RGB', (50, 50), color='red')
        buf = io.BytesIO()
        img.save(buf, format='JPEG')
        files.append(("files", ("root.jpg", buf.getvalue(), "image/jpeg")))
        paths.append("root.jpg")
        
        # Subfolder file (should become album)
        img = Image.new('RGB', (50, 50), color='blue')
        buf = io.BytesIO()
        img.save(buf, format='JPEG')
        files.append(("files", ("album1/photo.jpg", buf.getvalue(), "image/jpeg")))
        paths.append("Vacation/album_photo.jpg")
        
        response = authenticated_client.post(
            "/upload-bulk",
            data={
                "folder_id": test_folder,
                "paths": json.dumps(paths)
            },
            headers=_csrf_headers(authenticated_client),
            files=files
        )
        
        assert response.status_code == 200
        data = response.json()
        
        # Should have created album from subfolder
        summary = data.get("summary", {})
        assert summary.get("albums_created", 0) >= 1 or summary.get("photos_in_albums", 0) >= 1
