'''
File:   test_folders.py
Brief:  Folder management integration tests.
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0

Folder management integration tests.

Verifies:
- Folder CRUD operations
- Permission system (owner, editor, viewer)
- Folder tree structure
- Sharing functionality'''
def json_login(client, username: str, password: str) -> None:
    """Log in through the JSON auth API (the legacy form route is gone)."""
    response = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
    )
    assert response.status_code == 200, "JSON login should succeed"


import pytest
from fastapi.testclient import TestClient
from app.config import CSRF_COOKIE_NAME


class TestFolderCreation:
    """Test creating folders via API."""
    
    def test_create_folder_via_api(
        self,
        authenticated_client: TestClient,
        test_user: dict,
        csrf_token: str
    ):
        """Create folder through API endpoint."""
        response = authenticated_client.post(
            "/api/folders",
            json={"name": "New API Folder"},
            headers={"X-CSRF-Token": csrf_token}
        )
        
        # Note: If endpoint doesn't exist yet, this documents expected behavior
        if response.status_code == 404:
            pytest.skip("Folder creation API not implemented yet")
        
        assert response.status_code == 200
        data = response.json()
        assert "id" in data or "folder" in data
        if "folder" in data:
            assert data["folder"]["name"] == "New API Folder"
    
    def test_folder_tree_returns_user_folders(
        self,
        authenticated_client: TestClient,
        test_folder: str
    ):
        """Folder tree API should return user's folders."""
        response = authenticated_client.get("/api/folders")
        
        assert response.status_code == 200
        folders = response.json()
        
        # Should be a list
        assert isinstance(folders, list)
        # Should contain our test folder
        folder_ids = [f["id"] for f in folders]
        assert test_folder in folder_ids


class TestFolderPermissions:
    """Test folder access control and sharing."""
    
    def test_user_can_access_own_folder(
        self,
        authenticated_client: TestClient,
        test_folder: str
    ):
        """User should access their own folder."""
        response = authenticated_client.get(f"/?folder_id={test_folder}")
        
        # Should not redirect to login or show access denied
        assert response.status_code == 200
    
    def test_user_cannot_access_others_folder_without_permission(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        db_connection
    ):
        """User without permission cannot access another's folder."""
        from app.infrastructure.repositories import FolderRepository
        
        # Second user creates folder
        folder_repo = FolderRepository(db_connection)
        private_folder = folder_repo.create("Private", second_user["id"])
        
        # First user tries to access
        json_login(client, test_user["username"], test_user["password"])

        # The page route is gone; access control lives on the API now.
        response = client.get(f"/api/folders/{private_folder}/content")

        # Should be forbidden
        assert response.status_code == 403
    
    def test_shared_folder_accessible_to_viewer(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        db_connection
    ):
        """Shared folder should be accessible to viewer."""
        from app.infrastructure.repositories import FolderRepository, PermissionRepository
        
        # Second user creates and shares folder
        folder_repo = FolderRepository(db_connection)
        perm_repo = PermissionRepository(db_connection)
        shared_folder = folder_repo.create("Shared", second_user["id"])
        perm_repo.grant(shared_folder, test_user["id"], "viewer", second_user["id"])
        
        # First user accesses
        json_login(client, test_user["username"], test_user["password"])
        
        response = client.get(f"/?folder_id={shared_folder}")
        
        assert response.status_code == 200
    
    def test_viewer_cannot_upload_to_shared_folder(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        test_image_bytes: bytes,
        db_connection
    ):
        """Viewer permission should not allow uploads."""
        from app.infrastructure.repositories import FolderRepository, PermissionRepository

        # Setup: second user shares folder as viewer-only
        folder_repo = FolderRepository(db_connection)
        perm_repo = PermissionRepository(db_connection)
        shared_folder = folder_repo.create("View Only", second_user["id"])
        perm_repo.grant(shared_folder, test_user["id"], "viewer", second_user["id"])
        
        # First user tries to upload
        json_login(client, test_user["username"], test_user["password"])
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")

        response = client.post(
            "/api/uploads",
            data={"folder_id": shared_folder},
            files={"file": ("test.jpg", test_image_bytes, "image/jpeg")},
            headers={"X-CSRF-Token": csrf_token}
        )

        assert response.status_code == 403
    
    def test_editor_can_upload_to_shared_folder(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        test_image_bytes: bytes,
        db_connection
    ):
        """Editor permission should allow uploads."""
        from app.infrastructure.repositories import FolderRepository, PermissionRepository
        
        # Setup: second user shares folder as editor
        folder_repo = FolderRepository(db_connection)
        perm_repo = PermissionRepository(db_connection)
        shared_folder = folder_repo.create("Editable", second_user["id"])
        perm_repo.grant(shared_folder, test_user["id"], "editor", second_user["id"])
        
        # First user uploads - get CSRF token first
        client.get("/api/auth/me")
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        json_login(client, test_user["username"], test_user["password"])
        
        # Get fresh CSRF token after login
        csrf_token = client.cookies.get(CSRF_COOKIE_NAME, "")
        
        response = client.post(
            "/api/uploads",
            data={"folder_id": shared_folder},
            files={"file": ("test.jpg", test_image_bytes, "image/jpeg")},
            headers={"X-CSRF-Token": csrf_token}
        )

        assert response.status_code == 200


class TestFolderHierarchy:
    """Test nested folder structure."""
    
    def test_nested_folder_creation(
        self,
        authenticated_client: TestClient,
        test_user: dict,
        db_connection
    ):
        """Create nested folder structure."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        parent = folder_repo.create("Parent", test_user["id"])
        child = folder_repo.create("Child", test_user["id"], parent)
        grandchild = folder_repo.create("Grandchild", test_user["id"], child)
        
        # All should be accessible
        for folder_id in [parent, child, grandchild]:
            response = authenticated_client.get(f"/?folder_id={folder_id}")
            assert response.status_code == 200, f"Failed to access folder {folder_id}"
    
    def test_folder_tree_shows_hierarchy(
        self,
        authenticated_client: TestClient,
        test_user: dict,
        db_connection
    ):
        """Folder tree should reflect parent-child relationships."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        parent = folder_repo.create("TreeParent", test_user["id"])
        child = folder_repo.create("TreeChild", test_user["id"], parent)
        
        response = authenticated_client.get("/api/folders")
        assert response.status_code == 200
        folders = response.json()
        
        # Find child in tree
        child_folder = next((f for f in folders if f["id"] == child), None)
        if child_folder:
            assert child_folder.get("parent_id") == parent


class TestFolderDeletion:
    """Test folder deletion and cleanup."""
    
    def test_delete_folder_removes_contents(
        self,
        authenticated_client: TestClient,
        test_user: dict,
        test_image_bytes: bytes,
        csrf_token: str,
        db_connection
    ):
        """Deleting folder should remove photos from database."""
        from app.infrastructure.repositories import FolderRepository
        from app.database import get_db
        
        # Create folder with photo
        folder_repo = FolderRepository(db_connection)
        folder_id = folder_repo.create("ToDelete", test_user["id"])
        
        response = authenticated_client.post(
            "/api/uploads",
            data={"folder_id": folder_id},
            files={"file": ("delete_me.jpg", test_image_bytes, "image/jpeg")},
            headers={"X-CSRF-Token": csrf_token}
        )
        assert response.status_code == 200, f"Upload failed: {response.text}"
        photo_id = response.json()["id"]
        
        # Verify item exists in database (Phase 5: polymorphic items)
        db = get_db()
        item = db.execute("SELECT * FROM items WHERE id = ?", (photo_id,)).fetchone()
        assert item is not None
        
        # Delete folder
        deleted_files = folder_repo.delete(folder_id)
        
        # Item should be removed from database
        item = db.execute("SELECT * FROM items WHERE id = ?", (photo_id,)).fetchone()
        assert item is None
        
        # deleted_files should contain the filename
        assert len(deleted_files) > 0
    
    def test_only_owner_can_delete_folder(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        db_connection
    ):
        """Only folder owner can delete it."""
        from app.infrastructure.repositories import FolderRepository, PermissionRepository
        
        folder_repo = FolderRepository(db_connection)
        perm_repo = PermissionRepository(db_connection)
        folder_id = folder_repo.create("Protected", second_user["id"])
        perm_repo.grant(folder_id, test_user["id"], "editor", second_user["id"])
        
        # Editor (not owner) tries to delete
        json_login(client, test_user["username"], test_user["password"])
        
        # Assuming API endpoint exists
        response = client.delete(f"/api/folders/{folder_id}")
        
        if response.status_code != 404:  # If endpoint exists
            assert response.status_code == 403


class TestFolderContentAPI:
    """Test folder content retrieval via API."""
    
    def test_folder_content_returns_photos_albums(
        self,
        authenticated_client: TestClient,
        test_folder: str,
        test_image_bytes: bytes,
        csrf_token: str
    ):
        """Folder content API should list photos and albums."""
        # Upload a photo first
        authenticated_client.post(
            "/api/uploads",
            data={"folder_id": test_folder},
            files={"file": ("content_test.jpg", test_image_bytes, "image/jpeg")},
            headers={"X-CSRF-Token": csrf_token}
        )
        
        response = authenticated_client.get(f"/api/folders/{test_folder}/content")
        
        if response.status_code == 404:
            pytest.skip("Folder content API not implemented")
        
        assert response.status_code == 200
        data = response.json()
        
        # Should have expected structure
        assert "items" in data
    
    def test_breadcrumbs_returned_for_folder(
        self,
        authenticated_client: TestClient,
        test_user: dict,
        db_connection
    ):
        """Breadcrumbs should show path from root."""
        from app.infrastructure.repositories import FolderRepository
        
        folder_repo = FolderRepository(db_connection)
        level1 = folder_repo.create("Level1", test_user["id"])
        level2 = folder_repo.create("Level2", test_user["id"], level1)
        level3 = folder_repo.create("Level3", test_user["id"], level2)
        
        response = authenticated_client.get(f"/api/folders/{level3}/breadcrumbs")
        
        if response.status_code == 404:
            pytest.skip("Breadcrumbs API not implemented")
        
        assert response.status_code == 200
        breadcrumbs = response.json()
        
        # Should contain hierarchy
        names = [b["name"] for b in breadcrumbs]
        assert "Level1" in names
        assert "Level2" in names
        assert "Level3" in names


class TestFolderTreeItemCounts:
    """Subtree item counts in GET /api/folders (single-pass aggregation).

    Regression guard for the rewrite of FolderRepository.list_with_metadata:
    counts must stay subtree sums, exclude note covers, and resolve for
    shared folders the same way as for owned ones.
    """

    @staticmethod
    def _insert_item(db_connection, item_id: str, folder_id: str, user_id: int) -> None:
        db_connection.execute(
            "INSERT INTO items (id, type, folder_id, user_id) VALUES (?, 'media', ?, ?)",
            (item_id, folder_id, user_id),
        )
        db_connection.execute(
            "INSERT INTO item_media (item_id, media_type) VALUES (?, 'image')",
            (item_id,),
        )
        db_connection.commit()

    def test_counts_are_subtree_sums_and_exclude_note_covers(
        self,
        authenticated_client: TestClient,
        test_user: dict,
        db_connection,
    ):
        from app.infrastructure.repositories import FolderRepository

        repo = FolderRepository(db_connection)
        root = repo.create("Counts Root", test_user["id"])
        child = repo.create("Counts Child", test_user["id"], root)
        grandchild = repo.create("Counts Grandchild", test_user["id"], child)

        self._insert_item(db_connection, "count-item-1", root, test_user["id"])
        self._insert_item(db_connection, "count-item-2", root, test_user["id"])
        self._insert_item(db_connection, "count-item-3", child, test_user["id"])
        self._insert_item(db_connection, "count-item-4", grandchild, test_user["id"])
        self._insert_item(db_connection, "count-item-5", grandchild, test_user["id"])
        # A real note item whose cover is count-item-5: the cover never
        # counts toward folder totals, the note itself does.
        db_connection.execute(
            "INSERT INTO items (id, type, folder_id, user_id) "
            "VALUES ('count-note-1', 'note', ?, ?)",
            (grandchild, test_user["id"]),
        )
        db_connection.execute(
            "INSERT INTO item_texts (item_id, content_type, encoding, "
            "char_count, line_count, cover_item_id) "
            "VALUES ('count-note-1', 'text/markdown', 'utf-8', 1, 1, 'count-item-5')",
        )
        db_connection.commit()

        response = authenticated_client.get("/api/folders")
        assert response.status_code == 200
        by_id = {f["id"]: f for f in response.json()}

        assert by_id[root]["item_count"] == 5   # 2 own + 1 child + 2 grandchild (cover excluded)
        assert by_id[child]["item_count"] == 3  # 1 own + 2 grandchild
        assert by_id[grandchild]["item_count"] == 2  # item-4 + the note; the cover is excluded

    def test_shared_folder_sees_subtree_counts(
        self,
        client: TestClient,
        test_user: dict,
        second_user: dict,
        db_connection,
    ):
        from app.infrastructure.repositories import (
            FolderRepository,
            PermissionRepository,
        )

        repo = FolderRepository(db_connection)
        perm_repo = PermissionRepository(db_connection)
        # Owner shares a folder that has its own subfolder with items.
        shared = repo.create("Shared Counts", second_user["id"])
        inner = repo.create("Shared Inner", second_user["id"], shared)
        self._insert_item(db_connection, "shared-item-1", shared, second_user["id"])
        self._insert_item(db_connection, "shared-item-2", inner, second_user["id"])
        perm_repo.grant(shared, test_user["id"], "viewer", second_user["id"])

        json_login(client, test_user["username"], test_user["password"])
        response = client.get("/api/folders")
        assert response.status_code == 200
        by_id = {f["id"]: f for f in response.json()}

        # The subtree count includes the inner folder's item even though
        # only the directly-shared folder is listed for the viewer.
        assert by_id[shared]["item_count"] == 2
        assert by_id[shared]["permission"] == "viewer"
