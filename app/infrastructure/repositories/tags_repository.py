'''
File:   tags_repository.py
Brief:  Tags repository - flat tag management with implication support.
Author: Mistress-Lukutar
Date:   2027-01-01
Version: v2.2.0
'''
from typing import Optional, List, Dict, Tuple

from .base import Repository

# Sort orders accepted by the tag listings. 'implications' is a generality
# ranking: every tag a tag transitively implies is one of its parents, so the
# fewer parents a tag has the more general the concept it names - those come
# first.
TAG_SORT_USAGE = "usage"
TAG_SORT_NAME = "name"
TAG_SORT_IMPLICATIONS = "implications"
TAG_SORT_ORDERS = (TAG_SORT_USAGE, TAG_SORT_NAME, TAG_SORT_IMPLICATIONS)

# Recursive closure of the implication graph: one (tag_id, ancestor_id) row
# per tag for every tag it transitively implies. UNION dedupes rows, so the
# walk terminates on any graph.
_ANCESTORS_CTE = (
    "ancestors(tag_id, ancestor_id) AS ("
    " SELECT tag_id, implies_tag_id FROM tag_implications"
    " UNION"
    " SELECT a.tag_id, ti.implies_tag_id FROM ancestors a"
    " JOIN tag_implications ti ON ti.tag_id = a.ancestor_id"
    ")"
)

# Descendants of one tag with their distance (1 = direct child); the two ?
# bind parent_id and max_depth, so they come first in the parameter list.
_DESCENDANTS_CTE = (
    "descendants(tag_id, depth) AS ("
    " SELECT tag_id, 1 FROM tag_implications WHERE implies_tag_id = ?"
    " UNION"
    " SELECT ti.tag_id, d.depth + 1 FROM descendants d"
    " JOIN tag_implications ti ON ti.implies_tag_id = d.tag_id"
    " WHERE d.depth < ?"
    ")"
)

# Every descendant once, at its shortest distance from the parent.
_CHILDREN_CTE = (
    "children AS ("
    " SELECT tag_id, MIN(depth) AS depth FROM descendants GROUP BY tag_id"
    ")"
)


class TagsRepository(Repository):
    """Repository for flat tag operations."""

    # ========================================================================
    # Categories
    # ========================================================================

    def get_categories(self) -> List[Dict]:
        """Get all tag categories ordered by sort_order."""
        cursor = self._execute(
            "SELECT id, slug, name, color, sort_order FROM tag_categories ORDER BY sort_order"
        )
        return [dict(row) for row in cursor.fetchall()]

    def get_category_by_slug(self, slug: str) -> Optional[Dict]:
        """Get category by slug."""
        cursor = self._execute(
            "SELECT id, slug, name, color, sort_order FROM tag_categories WHERE slug = ?",
            (slug,)
        )
        row = cursor.fetchone()
        return dict(row) if row else None

    def get_category_by_id(self, category_id: int) -> Optional[Dict]:
        """Get category by ID."""
        cursor = self._execute(
            "SELECT id, slug, name, color, sort_order FROM tag_categories WHERE id = ?",
            (category_id,)
        )
        row = cursor.fetchone()
        return dict(row) if row else None

    def create_category(self, name: str, slug: str, color: str, sort_order: int) -> int:
        """Create a new tag category."""
        cursor = self._execute(
            "INSERT INTO tag_categories (name, slug, color, sort_order) VALUES (?, ?, ?, ?)",
            (name, slug, color, sort_order)
        )
        self._commit()
        return cursor.lastrowid

    def update_category(self, category_id: int, **fields) -> bool:
        """Update category fields."""
        allowed = {"name", "slug", "color", "sort_order"}
        updates = {k: v for k, v in fields.items() if k in allowed and v is not None}
        if not updates:
            return False
        set_clause = ", ".join(f"{k} = ?" for k in updates)
        self._execute(
            f"UPDATE tag_categories SET {set_clause} WHERE id = ?",
            tuple(updates.values()) + (category_id,)
        )
        self._commit()
        return self._conn.total_changes > 0

    def delete_category(self, category_id: int) -> bool:
        """Delete category if no tags reference it."""
        cursor = self._execute(
            "SELECT COUNT(*) as cnt FROM tags WHERE category_id = ?", (category_id,)
        )
        row = cursor.fetchone()
        if row and row["cnt"] > 0:
            raise ValueError("Cannot delete category with existing tags")
        self._execute("DELETE FROM tag_categories WHERE id = ?", (category_id,))
        self._commit()
        return self._conn.total_changes > 0

    # ========================================================================
    # Tags - Basic CRUD
    # ========================================================================

    def get_by_id(self, tag_id: int) -> Optional[Dict]:
        """Get tag by ID with category info."""
        cursor = self._execute("""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color, c.slug as category_slug
            FROM tags t
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE t.id = ?
        """, (tag_id,))
        row = cursor.fetchone()
        return self._attach_usage_counts([dict(row)])[0] if row else None

    def get_by_name(self, name: str) -> List[Dict]:
        """Get tags by exact name."""
        cursor = self._execute("""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color
            FROM tags t
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE t.name = ?
        """, (name,))
        return self._attach_usage_counts([dict(row) for row in cursor.fetchall()])

    def get_by_names(self, names: List[str]) -> Dict[str, List[Dict]]:
        """Batch fetch tags by exact names.

        Returns:
            Mapping of name -> list of matching tag rows (names without
            matches are simply absent from the mapping).
        """
        if not names:
            return {}
        unique = list(dict.fromkeys(names))
        placeholders = ','.join('?' * len(unique))
        cursor = self._execute(f"""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color
            FROM tags t
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE t.name IN ({placeholders})
        """, tuple(unique))
        result: Dict[str, List[Dict]] = {}
        for row in cursor.fetchall():
            result.setdefault(row["name"], []).append(dict(row))
        for rows in result.values():
            self._attach_usage_counts(rows)
        return result

    def get_tags_by_ids(self, tag_ids: List[int]) -> List[Dict]:
        """Batch fetch tags by IDs."""
        if not tag_ids:
            return []
        placeholders = ','.join('?' * len(tag_ids))
        cursor = self._execute(f"""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color
            FROM tags t
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE t.id IN ({placeholders})
        """, tuple(tag_ids))
        return self._attach_usage_counts([dict(row) for row in cursor.fetchall()])

    def list_tags(self, query: Optional[str] = None, limit: Optional[int] = 50,
                  offset: int = 0, category_id: Optional[int] = None,
                  sort: str = TAG_SORT_USAGE) -> List[Dict]:
        """Get paginated tag list with category info and live usage count.

        Pass limit=None to return all tags without pagination. Sorting by
        usage requires counting every tag, so the aggregate over item_tags
        is computed once for the whole statement (~54ms at 100k items).

        Args:
            query: Optional name substring filter.
            limit: Page size (None or 0 disables pagination).
            offset: Page offset.
            category_id: Optional category filter.
            sort: One of TAG_SORT_ORDERS.

        Returns:
            Tag rows with category_name, category_color, usage_count.

        Raises:
            ValueError: If sort is not a known order.
        """
        conditions = []
        params = []
        if query:
            conditions.append("t.name LIKE ?")
            params.append(f"%{query}%")
        if category_id is not None:
            conditions.append("t.category_id = ?")
            params.append(category_id)

        where = "WHERE " + " AND ".join(conditions) if conditions else ""
        pagination, page_params = self._pagination(limit, offset)

        cte, join, order_by = self._sort_pieces(sort)
        sql = self._listing_sql(
            ctes=[cte] if cte else [],
            joins=join,
            where=where,
            order_by=order_by,
            pagination=pagination,
        )
        cursor = self._execute(sql, tuple(params + page_params))
        return [dict(row) for row in cursor.fetchall()]

    def list_child_tags(self, parent_id: int, max_depth: int = 1,
                        limit: Optional[int] = 50, offset: int = 0,
                        sort: str = TAG_SORT_USAGE) -> List[Dict]:
        """List the tags that imply parent_id - its children in the graph.

        Every descendant is listed once at its shortest distance (depth 1 =
        a direct child). Rows come ordered by depth first, then by sort
        within each level, and carry a depth column.

        Args:
            parent_id: The parent tag.
            max_depth: Implication levels to descend (1 = direct children).
            limit: Page size (None or 0 disables pagination).
            offset: Page offset.
            sort: One of TAG_SORT_ORDERS, applied within each depth level.

        Returns:
            Tag rows (see list_tags) plus depth.

        Raises:
            ValueError: If sort is not a known order.
        """
        cte, join, order_by = self._sort_pieces(sort)
        pagination, page_params = self._pagination(limit, offset)
        sql = self._listing_sql(
            ctes=[_DESCENDANTS_CTE, _CHILDREN_CTE] + ([cte] if cte else []),
            joins="JOIN children ch ON ch.tag_id = t.id " + join,
            where="",
            order_by=f"ch.depth, {order_by}",
            pagination=pagination,
            extra_select=", ch.depth AS depth",
        )
        # The CTE binds parent_id and max_depth ahead of LIMIT/OFFSET.
        cursor = self._execute(
            sql, (parent_id, max(max_depth, 1), *page_params)
        )
        return [dict(row) for row in cursor.fetchall()]

    def count_child_tags(self, parent_id: int, max_depth: int = 1) -> int:
        """Count the tags that imply parent_id down to max_depth levels.

        Args:
            parent_id: The parent tag.
            max_depth: Implication levels to descend (1 = direct children).

        Returns:
            Number of distinct descendants.
        """
        cursor = self._execute(
            f"WITH RECURSIVE {_DESCENDANTS_CTE}, {_CHILDREN_CTE} "
            "SELECT COUNT(*) AS cnt FROM children",
            (parent_id, max(max_depth, 1)),
        )
        row = cursor.fetchone()
        return row["cnt"] if row else 0

    def list_tag_ids(self, category_id: Optional[int] = None) -> List[int]:
        """Get every tag id in a stable (ascending) order, for sampling.

        Args:
            category_id: Optional category filter.

        Returns:
            Sorted tag ids.
        """
        if category_id is None:
            cursor = self._execute("SELECT id FROM tags ORDER BY id")
        else:
            cursor = self._execute(
                "SELECT id FROM tags WHERE category_id = ? ORDER BY id",
                (category_id,),
            )
        return [row["id"] for row in cursor.fetchall()]

    @staticmethod
    def _pagination(limit: Optional[int], offset: int) -> Tuple[str, List[int]]:
        """LIMIT/OFFSET clause plus its parameters (empty when unpaged)."""
        if limit is None or limit <= 0:
            return "", []
        return "LIMIT ? OFFSET ?", [limit, offset]

    @staticmethod
    def _sort_pieces(sort: str) -> Tuple[str, str, str]:
        """SQL pieces of one sort order: (cte or '', extra join or '', ORDER BY).

        Raises:
            ValueError: If sort is not a known order.
        """
        if sort == TAG_SORT_IMPLICATIONS:
            return (
                _ANCESTORS_CTE,
                "LEFT JOIN (SELECT tag_id, COUNT(*) AS cnt FROM ancestors "
                "GROUP BY tag_id) p ON p.tag_id = t.id",
                "COALESCE(p.cnt, 0) ASC, usage_count DESC, t.name",
            )
        if sort == TAG_SORT_NAME:
            return "", "", "t.name"
        if sort == TAG_SORT_USAGE:
            return "", "", "usage_count DESC, t.name"
        raise ValueError(f"unknown tag sort order: {sort}")

    @staticmethod
    def _listing_sql(ctes: List[str], joins: str, where: str, order_by: str,
                     pagination: str, extra_select: str = "") -> str:
        """Assemble a tag listing statement shared by list_tags and list_child_tags."""
        with_clause = ("WITH RECURSIVE " + ", ".join(ctes)) if ctes else ""
        return f"""
            {with_clause}
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color,
                   COALESCE(a.cnt, 0) AS usage_count{extra_select}
            FROM tags t
            LEFT JOIN tag_categories c ON t.category_id = c.id
            LEFT JOIN (
                SELECT tag_id, COUNT(*) AS cnt FROM item_tags GROUP BY tag_id
            ) a ON a.tag_id = t.id
            {joins}
            {where}
            ORDER BY {order_by}
            {pagination}
        """

    def count_tags(self, query: Optional[str] = None, category_id: Optional[int] = None) -> int:
        """Count total tags (optionally filtered by query and category)."""
        conditions = []
        params = []
        if query:
            conditions.append("name LIKE ?")
            params.append(f"%{query}%")
        if category_id is not None:
            conditions.append("category_id = ?")
            params.append(category_id)

        where = "WHERE " + " AND ".join(conditions) if conditions else ""
        cursor = self._execute(f"SELECT COUNT(*) as cnt FROM tags {where}", tuple(params))
        row = cursor.fetchone()
        return row["cnt"] if row else 0

    def update_tag(self, tag_id: int, **fields) -> bool:
        """Update tag fields. Returns True if row updated."""
        allowed = {"name", "category_id", "description"}
        updates = {k: v for k, v in fields.items() if k in allowed and v is not None}
        if not updates:
            return False
        set_clause = ", ".join(f"{k} = ?" for k in updates)
        self._execute(
            f"UPDATE tags SET {set_clause} WHERE id = ?",
            tuple(updates.values()) + (tag_id,)
        )
        self._commit()
        return self._conn.total_changes > 0

    def delete_tag(self, tag_id: int) -> bool:
        """Delete tag. Cascades via FK to item_tags and tag_implications."""
        self._execute("DELETE FROM tags WHERE id = ?", (tag_id,))
        self._commit()
        return self._conn.total_changes > 0

    def remap_tag(self, tag_id: int, target_tag_id: int) -> bool:
        """Replace tag_id with target_tag_id on all items, then delete tag_id.

        Items that already have target_tag_id keep it; if the old tag was
        explicit the target becomes explicit as well.
        """
        self._replace_tag_on_items(tag_id, target_tag_id)

        # Delete old tag (cascades to implications, co-occurrence, mutex via FK)
        self._execute("DELETE FROM tags WHERE id = ?", (tag_id,))
        self._commit()
        return True

    def replace_tag(self, tag_id: int, target_tag_id: int) -> bool:
        """Replace tag_id with target_tag_id on all items without deleting tag_id.

        Items that already have target_tag_id keep it; if the old tag was
        explicit the target becomes explicit as well. The source tag remains
        in the database with zero usage count.
        """
        self._replace_tag_on_items(tag_id, target_tag_id)
        self._commit()
        return True

    def _replace_tag_on_items(self, tag_id: int, target_tag_id: int) -> None:
        """Core logic: move item associations from tag_id to target_tag_id.

        Promotes target to explicit where needed, moves items without the
        target tag, and deletes remaining old associations.
        """
        # Promote target to explicit on items where old tag was explicit
        self._execute(
            """
            UPDATE item_tags
            SET is_explicit = 1
            WHERE tag_id = ?
              AND is_explicit = 0
              AND item_id IN (
                  SELECT item_id FROM item_tags WHERE tag_id = ? AND is_explicit = 1
              )
            """,
            (target_tag_id, tag_id),
        )

        # Move items that don't already have the target tag
        self._execute(
            """
            UPDATE item_tags
            SET tag_id = ?
            WHERE tag_id = ?
              AND item_id NOT IN (SELECT item_id FROM item_tags WHERE tag_id = ?)
            """,
            (target_tag_id, tag_id, target_tag_id),
        )

        # Delete remaining old associations (items that had both tags)
        self._execute("DELETE FROM item_tags WHERE tag_id = ?", (tag_id,))

    def create(self, name: str, category_id: int, description: str = '') -> int:
        """Create a new flat tag.

        Args:
            name: Tag name (lowercase, underscore)
            category_id: Category ID
            description: Markdown description

        Returns:
            New tag ID
        """
        cursor = self._execute("""
            INSERT INTO tags (name, category_id, description)
            VALUES (?, ?, ?)
        """, (name, category_id, description))
        self._commit()
        return cursor.lastrowid

    # ========================================================================
    # Search
    # ========================================================================

    def search(self, query: str, limit: int = 10) -> List[Dict]:
        """Search tags by name, fetching a candidate pool for ranking.

        Relevance groups (exact match, prefix, contains) are ordered in SQL
        within each group alphabetically; TagService.search_tags re-orders
        the pool by live usage count and slices to the requested limit, so
        the SQL LIMIT is a candidate cap (500) rather than the final size.
        Rows carry a live usage_count (see count_usage).
        """
        cursor = self._execute("""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color
            FROM tags t
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE t.name LIKE ?
            ORDER BY
                CASE
                    WHEN t.name = ? THEN 0
                    WHEN t.name LIKE ? THEN 1
                    ELSE 2
                END,
                t.name
            LIMIT 500
        """, (f"%{query}%", query, f"{query}%",))
        return self._attach_usage_counts([dict(row) for row in cursor.fetchall()])

    def count_usage(self, tag_ids: List[int]) -> Dict[int, int]:
        """Live per-tag usage counts.

        COUNT(*) is exact — item_tags has UNIQUE(item_id, tag_id) — and the
        query is an index-only scan over idx_item_tags_tag (benchmarked:
        ~54ms for the whole table at 100k items; proportionally less for a
        handful of tags).
        """
        if not tag_ids:
            return {}
        ids = list(dict.fromkeys(tag_ids))
        counts: Dict[int, int] = {}
        # Chunked to stay under SQLITE_MAX_VARIABLE_NUMBER on any build.
        for start in range(0, len(ids), 900):
            chunk = ids[start:start + 900]
            placeholders = ','.join('?' * len(chunk))
            cursor = self._execute(
                f"SELECT tag_id, COUNT(*) AS cnt FROM item_tags "
                f"WHERE tag_id IN ({placeholders}) GROUP BY tag_id",
                chunk,
            )
            for row in cursor.fetchall():
                counts[row["tag_id"]] = row["cnt"]
        return counts

    def _attach_usage_counts(self, rows: List[Dict]) -> List[Dict]:
        """Stamp live usage counts onto tag rows (replaces tags.usage_count)."""
        counts = self.count_usage([row["id"] for row in rows])
        for row in rows:
            row["usage_count"] = counts.get(row["id"], 0)
        return rows

    def get_usage_counts_in_folder(self, tag_ids: List[int], folder_id: str) -> Dict[int, int]:
        """Live per-tag usage counts scoped to one folder.

        Mirrors the scoping of search_items_by_tags (media items in the exact
        folder, note covers excluded), so suggestion counts match what a tag
        search in that folder actually returns. COUNT(*) is exact: the join
        on items is 1:1 via primary key and item_tags has
        UNIQUE(item_id, tag_id).
        """
        if not tag_ids:
            return {}
        placeholders = ','.join('?' * len(tag_ids))
        cursor = self._execute(f"""
            SELECT it.tag_id, COUNT(*) AS count
            FROM item_tags it
            JOIN items i ON i.id = it.item_id
            WHERE it.tag_id IN ({placeholders})
              AND i.folder_id = ?
              AND i.type = 'media'
              AND i.id NOT IN (
                  SELECT cover_item_id FROM item_texts WHERE cover_item_id IS NOT NULL
              )
            GROUP BY it.tag_id
        """, (*tag_ids, folder_id))
        return {row["tag_id"]: row["count"] for row in cursor.fetchall()}

    # ========================================================================
    # Item Tags - Materialized explicit + implied
    # ========================================================================

    def get_item_tags_explicit(self, item_id: str) -> List[Dict]:
        """Get only explicit (user-added) tags for an item."""
        cursor = self._execute("""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color, c.sort_order as category_order
            FROM item_tags it
            JOIN tags t ON it.tag_id = t.id
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE it.item_id = ? AND it.is_explicit = 1
            ORDER BY c.sort_order, t.name
        """, (item_id,))
        return self._attach_usage_counts([dict(row) for row in cursor.fetchall()])

    def get_item_tags_implied(self, item_id: str) -> List[Dict]:
        """Get only implied (auto-resolved) tags for an item."""
        cursor = self._execute("""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color, c.sort_order as category_order
            FROM item_tags it
            JOIN tags t ON it.tag_id = t.id
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE it.item_id = ? AND it.is_explicit = 0
            ORDER BY c.sort_order, t.name
        """, (item_id,))
        return self._attach_usage_counts([dict(row) for row in cursor.fetchall()])

    def get_item_tags_all(self, item_id: str) -> List[Dict]:
        """Get all tags for item (explicit + implied) with flag."""
        cursor = self._execute("""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color, it.is_explicit, c.sort_order as category_order
            FROM item_tags it
            JOIN tags t ON it.tag_id = t.id
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE it.item_id = ?
            ORDER BY c.sort_order, it.is_explicit DESC, t.name
        """, (item_id,))
        return self._attach_usage_counts([dict(row) for row in cursor.fetchall()])

    def set_item_tags(self, item_id: str, explicit_tag_ids: List[int],
                      implied_tag_ids: List[int]) -> None:
        """Replace all tags for item with explicit + implied sets."""
        # Delete existing
        self._execute("DELETE FROM item_tags WHERE item_id = ?", (item_id,))

        # Insert explicit
        for tid in explicit_tag_ids:
            self._execute(
                "INSERT OR IGNORE INTO item_tags (item_id, tag_id, is_explicit) VALUES (?, ?, 1)",
                (item_id, tid)
            )
        # Insert implied
        for tid in implied_tag_ids:
            self._execute(
                "INSERT OR IGNORE INTO item_tags (item_id, tag_id, is_explicit) VALUES (?, ?, 0)",
                (item_id, tid)
            )

        self._commit()

    def get_common_tags(self, item_ids: List[str]) -> List[Dict]:
        """Get all explicit tags for items with coverage count.

        Args:
            item_ids: List of item IDs

        Returns:
            List of tag dicts with coverage count (how many items have this tag)
        """
        if not item_ids:
            return []

        placeholders = ','.join('?' * len(item_ids))
        cursor = self._execute(f"""
            SELECT t.id, t.name, t.category_id, t.description, t.created_at,
                   c.name as category_name, c.color as category_color, c.sort_order as category_order,
                   COUNT(DISTINCT it.item_id) as coverage
            FROM tags t
            JOIN item_tags it ON t.id = it.tag_id
            LEFT JOIN tag_categories c ON t.category_id = c.id
            WHERE it.item_id IN ({placeholders}) AND it.is_explicit = 1
            GROUP BY t.id
            ORDER BY c.sort_order, t.name
        """, tuple(item_ids))
        return self._attach_usage_counts([dict(row) for row in cursor.fetchall()])

    # ========================================================================
    # Sanitize helpers
    # ========================================================================

    def get_all_item_ids_with_explicit_tags(self) -> List[str]:
        """Get all item IDs that have at least one explicit tag."""
        cursor = self._execute("""
            SELECT DISTINCT item_id FROM item_tags WHERE is_explicit = 1
        """)
        return [row["item_id"] for row in cursor.fetchall()]

    # ========================================================================
    # Item search by tags
    # ========================================================================

    def get_items_by_tag(self, tag_id: int, folder_id: Optional[str] = None) -> List[Dict]:
        """Get items by tag (materialized: item_tags already contains implied)."""
        if folder_id:
            cursor = self._execute("""
                SELECT DISTINCT i.*
                FROM items i
                JOIN item_tags it ON i.id = it.item_id
                WHERE it.tag_id = ? AND i.folder_id = ?
                ORDER BY i.uploaded_at DESC
            """, (tag_id, folder_id))
        else:
            cursor = self._execute("""
                SELECT DISTINCT i.*
                FROM items i
                JOIN item_tags it ON i.id = it.item_id
                WHERE it.tag_id = ?
                ORDER BY i.uploaded_at DESC
            """, (tag_id,))
        return [dict(row) for row in cursor.fetchall()]

    def search_items_by_tags(
        self,
        include_groups: list[set],
        exclude_ids: set,
        folder_id: Optional[str] = None,
        sort_by: str = 'uploaded'
    ) -> List[Dict]:
        """Search items by tags with include/exclude logic.

        Args:
            include_groups: List of sets, each set contains tag IDs for one search word (OR within group)
            exclude_ids: Set of tag IDs to exclude
            folder_id: Optional folder to filter by
            sort_by: 'uploaded' or 'taken'

        Returns:
            List of items with media metadata
        """
        exclude_list = list(exclude_ids) if exclude_ids else []

        if not include_groups and not exclude_list:
            return []

        placeholders_exc = ','.join('?' * len(exclude_list)) if exclude_list else '0'

        # Build AND conditions for each include group (OR within group)
        include_conditions = []
        params = []

        for i, tag_group in enumerate(include_groups):
            if not tag_group:
                continue
            placeholders = ','.join('?' * len(tag_group))
            include_conditions.append(f"""
                EXISTS (
                    SELECT 1 FROM item_tags it{i}
                    WHERE it{i}.item_id = i.id
                      AND it{i}.tag_id IN ({placeholders})
                )
            """)
            params.extend(tag_group)

        include_sql = ' AND '.join(include_conditions) if include_conditions else '1=1'

        # Build exclude condition
        exclude_sql = f"""
            NOT EXISTS (
                SELECT 1 FROM item_tags it_exc
                WHERE it_exc.item_id = i.id
                  AND it_exc.tag_id IN ({placeholders_exc})
            )
        """ if exclude_list else '1=1'

        # Build final params
        final_params = []
        if folder_id:
            final_params.append(folder_id)
        final_params.extend(params)
        final_params.extend(exclude_list)

        order_col = 'i.uploaded_at' if sort_by == 'uploaded' else 'COALESCE(im.taken_at, i.uploaded_at)'

        sql = f"""
            SELECT DISTINCT i.*, im.media_type, im.thumb_width, im.thumb_height, im.taken_at
            FROM items i
            LEFT JOIN item_media im ON i.id = im.item_id
            WHERE i.type = 'media'
              AND i.id NOT IN (
                  SELECT cover_item_id FROM item_texts WHERE cover_item_id IS NOT NULL
              )
              {'AND i.folder_id = ?' if folder_id else ''}
              AND ({include_sql})
              AND ({exclude_sql})
            ORDER BY {order_col} DESC
        """

        cursor = self._execute(sql, final_params)
        return [dict(row) for row in cursor.fetchall()]

    def get_albums_for_tag_search(self, item_ids: List[str]) -> List[Dict]:
        """Get albums that contain any of the given items, with matching item count.

        Args:
            item_ids: List of matching item IDs

        Returns:
            List of album dicts with matching_count and date fields
        """
        if not item_ids:
            return []

        placeholders = ','.join('?' * len(item_ids))
        cursor = self._execute(f"""
            SELECT a.id, a.name, a.folder_id, a.cover_item_id, a.user_id,
                   COUNT(DISTINCT ai.item_id) as matching_count,
                   MAX(i.uploaded_at) as uploaded_at,
                   MAX(im.taken_at) as taken_at
            FROM albums a
            JOIN album_items ai ON a.id = ai.album_id
            JOIN items i ON ai.item_id = i.id
            LEFT JOIN item_media im ON i.id = im.item_id
            WHERE ai.item_id IN ({placeholders})
            GROUP BY a.id
        """, tuple(item_ids))
        return [dict(row) for row in cursor.fetchall()]

    def get_album_item_ids(self, album_id: str) -> List[str]:
        """Get all item IDs in an album."""
        cursor = self._execute(
            "SELECT item_id FROM album_items WHERE album_id = ? ORDER BY position",
            (album_id,)
        )
        return [row["item_id"] for row in cursor.fetchall()]

    def get_all_items_with_explicit_tags(self):
        """Return all item IDs that have at least one explicit tag."""
        cursor = self._execute(
            """
            SELECT DISTINCT item_id FROM item_tags WHERE is_explicit = 1
            """
        )
        return [row["item_id"] for row in cursor.fetchall()]
