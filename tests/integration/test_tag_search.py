'''
File:   test_tag_search.py
Brief:  Tag search endpoint regression tests.
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0

Tag search endpoint regression tests.

These endpoints power the search-box suggestions and the tag-input
suggestions; a param/placeholder mismatch after the display_name removal
broke all of them at once (500 on every keystroke), so each WHERE variant
is covered here:
- GET /api/tags/search  (repository search(): WHERE + relevance CASE)
- GET /api/tags?q=      (repository list_tags(): LIKE condition + LIMIT/OFFSET)
- GET /api/tags         (unpaginated use by /api/ai/tags, limit=None)'''
import pytest
from fastapi.testclient import TestClient

from app.infrastructure.repositories import (
    FolderRepository,
    ItemMediaRepository,
    ItemRepository,
    ItemTextRepository,
    TagsRepository,
)


@pytest.fixture(scope="function")
def sample_tags(db_connection) -> list[int]:
    db_connection.execute(
        "INSERT OR IGNORE INTO tag_categories (id, slug, name, color, sort_order) "
        "VALUES (1, 'general', 'General', '#6b7280', 1)"
    )
    db_connection.commit()
    repo = TagsRepository(db_connection)
    ids = [repo.create(name, 1) for name in ("fox", "fox_terrier", "wolf", "night_fox")]
    db_connection.commit()
    return ids


def _redirected_to_login(resp) -> bool:
    """The TestClient follows redirects: an unauthenticated GET lands on
    the login page instead of returning a 4xx."""
    return bool(resp.history) and resp.url.path.endswith("/login")


class TestTagSearchEndpoint:

    def test_search_requires_auth(self, client: TestClient, sample_tags):
        resp = client.get("/api/tags/search", params={"q": "fox"})
        assert _redirected_to_login(resp)

    def test_search_returns_matches(self, authenticated_client: TestClient, sample_tags):
        resp = authenticated_client.get("/api/tags/search", params={"q": "fox"})
        assert resp.status_code == 200
        names = [t["name"] for t in resp.json()["tags"]]
        assert set(names) == {"fox", "fox_terrier", "night_fox"}
        # relevance: exact match first
        assert names[0] == "fox"

    def test_search_substring_match(self, authenticated_client: TestClient, sample_tags):
        resp = authenticated_client.get("/api/tags/search", params={"q": "terr"})
        assert resp.status_code == 200
        assert [t["name"] for t in resp.json()["tags"]] == ["fox_terrier"]

    def test_search_no_match(self, authenticated_client: TestClient, sample_tags):
        resp = authenticated_client.get("/api/tags/search", params={"q": "dragon"})
        assert resp.status_code == 200
        assert resp.json()["tags"] == []


class TestTagListEndpoint:

    def test_list_requires_auth(self, client: TestClient, sample_tags):
        resp = client.get("/api/tags", params={"q": "fox"})
        assert _redirected_to_login(resp)

    def test_list_filters_by_query(self, authenticated_client: TestClient, sample_tags):
        resp = authenticated_client.get("/api/tags", params={"q": "fox"})
        assert resp.status_code == 200
        data = resp.json()
        assert {t["name"] for t in data["items"]} == {"fox", "fox_terrier", "night_fox"}
        assert data["total"] == 3  # count_tags() must agree with list_tags()

    def test_list_paginates_with_query(self, authenticated_client: TestClient, sample_tags):
        resp = authenticated_client.get(
            "/api/tags", params={"q": "fox", "limit": 1, "offset": 1})
        assert resp.status_code == 200
        data = resp.json()
        assert len(data["items"]) == 1
        assert data["total"] == 3


class TestTagSearchFolderScope:
    """With folder_id the suggestion counts are live-computed for media
    items in that folder — the same scope a tag search in it operates on —
    instead of the materialized usage_count (which drifts upward because
    cascade-deleted items never decrement it)."""

    def _seed_media(self, db_connection, folder_id, user_id, title, tag_ids):
        item_id = ItemRepository(db_connection).create(
            item_type="media",
            folder_id=folder_id,
            user_id=user_id,
            title=title,
        )
        ItemMediaRepository(db_connection).create(
            item_id,
            media_type="image",
            original_name=f"{title}.jpg",
            content_type="image/jpeg",
            width=100,
            height=100,
            thumb_width=280,
            thumb_height=100,
        )
        for tid in tag_ids:
            db_connection.execute(
                "INSERT OR IGNORE INTO item_tags (item_id, tag_id, is_explicit) "
                "VALUES (?, ?, 1)",
                (item_id, tid),
            )
        db_connection.commit()
        return item_id

    def _tag_ids_by_name(self, db_connection) -> dict:
        rows = db_connection.execute("SELECT id, name FROM tags").fetchall()
        return {row["name"]: row["id"] for row in rows}

    def test_counts_scoped_to_folder(
        self, authenticated_client, db_connection, test_user, test_folder, sample_tags
    ):
        tag_ids = self._tag_ids_by_name(db_connection)
        other_folder = FolderRepository(db_connection).create("Other", test_user["id"])

        # test_folder: two fox, one wolf; other folder: one fox.
        self._seed_media(db_connection, test_folder, test_user["id"], "a1", [tag_ids["fox"]])
        self._seed_media(db_connection, test_folder, test_user["id"], "a2", [tag_ids["fox"]])
        self._seed_media(db_connection, test_folder, test_user["id"], "a3", [tag_ids["wolf"]])
        self._seed_media(db_connection, other_folder, test_user["id"], "b1", [tag_ids["fox"]])

        resp = authenticated_client.get(
            "/api/tags/search", params={"q": "fo", "folder_id": test_folder})
        assert resp.status_code == 200
        counts = {t["name"]: t["count"] for t in resp.json()["tags"]}
        assert counts["fox"] == 2
        # zero-match tags stay listed (usable for negative searches)
        assert counts["fox_terrier"] == 0
        assert counts["night_fox"] == 0

        resp = authenticated_client.get(
            "/api/tags/search", params={"q": "wo", "folder_id": test_folder})
        counts = {t["name"]: t["count"] for t in resp.json()["tags"]}
        assert counts["wolf"] == 1

        resp = authenticated_client.get(
            "/api/tags/search", params={"q": "fox", "folder_id": other_folder})
        counts = {t["name"]: t["count"] for t in resp.json()["tags"]}
        assert counts["fox"] == 1

    def test_results_sorted_by_folder_count(
        self, authenticated_client, db_connection, test_user, test_folder, sample_tags
    ):
        tag_ids = self._tag_ids_by_name(db_connection)
        self._seed_media(db_connection, test_folder, test_user["id"], "a1", [tag_ids["fox"]])
        self._seed_media(db_connection, test_folder, test_user["id"], "a2", [tag_ids["fox"]])
        self._seed_media(db_connection, test_folder, test_user["id"], "a3", [tag_ids["wolf"]])

        resp = authenticated_client.get(
            "/api/tags/search", params={"q": "fo", "folder_id": test_folder})
        names = [t["name"] for t in resp.json()["tags"]]
        # count desc, ties alphabetical
        assert names == ["fox", "fox_terrier", "night_fox"]

    def test_notes_and_note_covers_not_counted(
        self, authenticated_client, db_connection, test_user, test_folder, sample_tags
    ):
        tag_ids = self._tag_ids_by_name(db_connection)
        # A tagged media item serving as a note cover is excluded, like the
        # search itself excludes it.
        cover_id = self._seed_media(
            db_connection, test_folder, test_user["id"], "cover", [tag_ids["fox"]])
        note_id = ItemRepository(db_connection).create(
            item_type="note", folder_id=test_folder,
            user_id=test_user["id"], title="note.txt",
        )
        ItemTextRepository(db_connection).create(
            note_id, content_type="text/plain",
            original_name="note.txt", char_count=4, line_count=1,
        )
        db_connection.execute(
            "UPDATE item_texts SET cover_item_id = ? WHERE item_id = ?",
            (cover_id, note_id),
        )
        # Notes are not media — tagging one must not inflate the count.
        tagged_note = ItemRepository(db_connection).create(
            item_type="note", folder_id=test_folder,
            user_id=test_user["id"], title="tagged.txt",
        )
        ItemTextRepository(db_connection).create(
            tagged_note, content_type="text/plain",
            original_name="tagged.txt", char_count=4, line_count=1,
        )
        db_connection.execute(
            "INSERT INTO item_tags (item_id, tag_id, is_explicit) VALUES (?, ?, 1)",
            (tagged_note, tag_ids["fox"]),
        )
        db_connection.commit()

        resp = authenticated_client.get(
            "/api/tags/search", params={"q": "fox", "folder_id": test_folder})
        counts = {t["name"]: t["count"] for t in resp.json()["tags"]}
        assert counts["fox"] == 0

    def test_without_folder_id_keeps_materialized_counts(
        self, authenticated_client, db_connection, test_user, test_folder, sample_tags
    ):
        tag_ids = self._tag_ids_by_name(db_connection)
        self._seed_media(db_connection, test_folder, test_user["id"], "a1", [tag_ids["fox"]])
        # Simulate the drift: the materialized counter says 99 while the
        # folder actually holds one tagged item.
        db_connection.execute("UPDATE tags SET usage_count = 99 WHERE name = 'fox'")
        db_connection.commit()

        resp = authenticated_client.get("/api/tags/search", params={"q": "fox"})
        assert resp.json()["tags"][0]["count"] == 99

        resp = authenticated_client.get(
            "/api/tags/search", params={"q": "fox", "folder_id": test_folder})
        assert resp.json()["tags"][0]["count"] == 1
