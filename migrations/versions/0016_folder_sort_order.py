'''
File:   0016_folder_sort_order.py
Brief:  Alembic revision 0016 - add folders.sort_order for manual tree order.
Author: Mistress-Lukutar
Date:   2026-12-25
Version: v1.0.0

Add folders.sort_order (REAL, default 0) backing the sidebar drag-and-drop
manual order. The tree sorts by (sort_order, name); rows that never moved
keep 0 and stay alphabetical among themselves.

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-25
'''
from alembic import op

from migrations.migration_utils import column_exists

# revision identifiers, used by Alembic.
revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    if column_exists(conn, "folders", "sort_order"):
        return
    conn.exec_driver_sql(
        "ALTER TABLE folders ADD COLUMN sort_order REAL NOT NULL DEFAULT 0"
    )
    conn.commit()


def downgrade() -> None:
    conn = op.get_bind()
    if not column_exists(conn, "folders", "sort_order"):
        return
    conn.exec_driver_sql("ALTER TABLE folders DROP COLUMN sort_order")
    conn.commit()