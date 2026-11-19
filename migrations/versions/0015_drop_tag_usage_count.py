'''
File:   0015_drop_tag_usage_count.py
Brief:  Alembic revision 0015 - drop tags.usage_count.
Author: Mistress-Lukutar
Date:   2026-11-19
Version: v2.1.0

Drop tags.usage_count — the materialized usage counter.

Revision ID: 0015
Revises: 0014
Create Date: 2026-11-19

The counter drifted upward forever: item_tags rows are cascade-deleted
with their items, but nothing decremented the column, so it only grew.
Every consumer now computes live counts instead:

    SELECT tag_id, COUNT(*) FROM item_tags GROUP BY tag_id

COUNT(*) is exact because item_tags has UNIQUE(item_id, tag_id), and it
runs as an index-only scan over idx_item_tags_tag (~54ms for the whole
table at 100k items; the folder-scoped suggestion counts are cheaper
still because they scale with folder size, not library size).

Note: the rebuild turns ``id INTEGER PRIMARY KEY AUTOINCREMENT`` into a
plain ``INTEGER PRIMARY KEY`` (PRAGMA table_info does not carry the
AUTOINCREMENT flag). Tag ids may now be reused after a table is
emptied; nothing outside the database stores tag ids, so this is
harmless.
'''
from alembic import op

from migrations.migration_utils import column_exists, recreate_table_without_column

# revision identifiers, used by Alembic.
revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    if not column_exists(conn, "tags", "usage_count"):
        return
    recreate_table_without_column(conn, "tags", "usage_count")
    # The rebuild drops table-bound indexes; restore the one the baseline
    # schema defines for tags (same as revision 0008).
    conn.exec_driver_sql(
        "CREATE INDEX IF NOT EXISTS idx_tags_category ON tags(category_id)"
    )
    conn.commit()


def downgrade() -> None:
    conn = op.get_bind()
    if column_exists(conn, "tags", "usage_count"):
        return
    conn.commit()
    conn.exec_driver_sql("PRAGMA foreign_keys = OFF")
    conn.exec_driver_sql(
        "ALTER TABLE tags ADD COLUMN usage_count INTEGER DEFAULT 0"
    )
    # Best-effort backfill so old code (relying on the counter) keeps
    # working after a rollback.
    conn.exec_driver_sql(
        "UPDATE tags SET usage_count = "
        "(SELECT COUNT(*) FROM item_tags WHERE item_tags.tag_id = tags.id)"
    )
    conn.exec_driver_sql("PRAGMA foreign_keys = ON")
    conn.commit()
