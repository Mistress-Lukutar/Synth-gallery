'''
File:   test_migration_drop_tag_usage_count.py
Brief:  Regression tests for revision 0015 (drop tags.usage_count).
Author: Mistress-Lukutar
Date:   2026-11-19
Version: v2.1.0

Revision 0015 removes the materialized tags.usage_count column (its
incremental maintenance drifted upward forever: cascade-deleted items
never decremented it; consumers now count live from item_tags). These
tests verify the rebuild keeps tag data, restores the category index
and leaves the item_tags FK — including its ON DELETE CASCADE — intact.
'''
import sqlite3

from alembic import command
from alembic.config import Config

import app.database as db_module
from app.config import BASE_DIR


def _alembic_cfg() -> Config:
    cfg = Config(str(BASE_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(db_module.MIGRATIONS_DIR))
    return cfg


def test_0015_drops_usage_count_and_keeps_rows(tmp_path, monkeypatch):
    db_path = tmp_path / "legacy.db"
    monkeypatch.setattr(db_module, "DATABASE_PATH", db_path)

    cfg = _alembic_cfg()
    command.upgrade(cfg, "0014")

    # Pre-0015 shape: a tag with a materialized counter value and usage.
    conn = sqlite3.connect(db_path)
    conn.execute(
        "INSERT INTO tag_categories (id, slug, name, color, sort_order) "
        "VALUES (1, 'general', 'General', '#6b7280', 1)"
    )
    conn.execute(
        "INSERT INTO tags (name, category_id, usage_count, description) "
        "VALUES ('fox', 1, 42, 'a fox')"
    )
    tag_id = conn.execute("SELECT id FROM tags WHERE name = 'fox'").fetchone()[0]
    conn.execute(
        "INSERT INTO items (id, type) VALUES ('item-1', 'media')"
    )
    conn.execute(
        "INSERT INTO item_tags (item_id, tag_id, is_explicit) "
        "VALUES ('item-1', ?, 1)",
        (tag_id,),
    )
    conn.commit()
    conn.close()

    command.upgrade(cfg, "head")

    try:
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        columns = {row[1] for row in conn.execute("PRAGMA table_info(tags)")}
        assert "usage_count" not in columns

        row = conn.execute("SELECT name, description FROM tags").fetchone()
        assert row["name"] == "fox"
        assert row["description"] == "a fox"

        # The table-bound index is restored after the rebuild.
        assert conn.execute(
            "SELECT 1 FROM sqlite_master "
            "WHERE type = 'index' AND name = 'idx_tags_category'"
        ).fetchone()

        # The item_tags FK survived the rebuild, including its cascade.
        assert conn.execute(
            "SELECT 1 FROM item_tags WHERE item_id = 'item-1'"
        ).fetchone()
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("DELETE FROM tags WHERE id = ?", (tag_id,))
        assert conn.execute(
            "SELECT 1 FROM item_tags WHERE item_id = 'item-1'"
        ).fetchone() is None
        conn.close()
    finally:
        # Release the engine's file handle so tmp_path cleanup works.
        db_module.get_engine().dispose()
