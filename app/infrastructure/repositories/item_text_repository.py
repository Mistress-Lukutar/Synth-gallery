'''
File:   item_text_repository.py
Brief:  Repository for the item_texts detail table (note items).
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0
'''
from typing import Dict, Optional

from .base import Repository

# IN-list chunk size for batch lookups (keeps placeholders well under
# SQLite's variable limit even for very large folders).
_IN_CHUNK = 500


class ItemTextRepository(Repository):
    """Repository for text-note item detail records."""

    def create(
        self,
        item_id: str,
        content_type: str,
        original_name: Optional[str] = None,
        encoding: str = 'utf-8',
        char_count: int = 0,
        line_count: int = 0,
    ) -> None:
        """Create the item_texts detail row for a note item.

        Args:
            item_id: Parent item UUID
            content_type: MIME type of the stored text
            original_name: Original upload filename
            encoding: Detected text encoding
            char_count: Decoded character count
            line_count: Line count
        """
        self._execute(
            """INSERT INTO item_texts
               (item_id, content_type, original_name, encoding,
                char_count, line_count)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (item_id, content_type, original_name, encoding,
             char_count, line_count),
        )
        self._commit()

    def get_by_item_id(self, item_id: str) -> Optional[Dict]:
        """Get text metadata for an item.

        Args:
            item_id: Item UUID

        Returns:
            Text metadata dict or None
        """
        cursor = self._execute(
            'SELECT * FROM item_texts WHERE item_id = ?',
            (item_id,),
        )
        return self._row_to_dict(cursor.fetchone())

    def get_by_item_ids(self, item_ids: list[str]) -> Dict[str, Dict]:
        """Batch hydration lookup: item_id -> note detail row.

        Listing paths replace the per-item ``get_by_item_id`` N+1 with
        one IN-query per chunk (gallery hydration columns only).

        Args:
            item_ids: Note item UUIDs (empty list answers an empty map)

        Returns:
            Map of item_id to note detail dict
        """
        result: Dict[str, Dict] = {}
        ids = list(item_ids)
        for start in range(0, len(ids), _IN_CHUNK):
            chunk = ids[start:start + _IN_CHUNK]
            placeholders = ','.join('?' * len(chunk))
            cursor = self._execute(
                f"""SELECT item_id, content_type, original_name, encoding,
                           char_count, line_count, cover_item_id
                    FROM item_texts
                    WHERE item_id IN ({placeholders})""",
                tuple(chunk),
            )
            for row in cursor.fetchall():
                result[row['item_id']] = dict(row)
        return result

    def update_stats(self, item_id: str, char_count: int, line_count: int) -> None:
        """Update content counters after a note content edit.

        Args:
            item_id: Item UUID
            char_count: New decoded character count
            line_count: New line count
        """
        self._execute(
            'UPDATE item_texts SET char_count = ?, line_count = ? '
            'WHERE item_id = ?',
            (char_count, line_count, item_id),
        )
        self._commit()

    def set_cover(self, item_id: str, cover_item_id: Optional[str]) -> None:
        """Set or clear the cover image reference for a note.

        Args:
            item_id: Note item UUID
            cover_item_id: Media item UUID to use as cover, or None to clear
        """
        self._execute(
            'UPDATE item_texts SET cover_item_id = ? WHERE item_id = ?',
            (cover_item_id, item_id),
        )
        self._commit()

    def get_cover_reference_count(self, cover_item_id: str, exclude_item_id: Optional[str] = None) -> int:
        """Count how many notes reference ``cover_item_id`` as their cover.

        Args:
            cover_item_id: Media item UUID to check.
            exclude_item_id: Note item UUID to exclude from the count
                (e.g. the note being deleted).

        Returns:
            Number of item_texts rows where cover_item_id matches,
            excluding the optional row.
        """
        if exclude_item_id is not None:
            cursor = self._execute(
                'SELECT COUNT(*) AS cnt FROM item_texts '
                'WHERE cover_item_id = ? AND item_id != ?',
                (cover_item_id, exclude_item_id),
            )
        else:
            cursor = self._execute(
                'SELECT COUNT(*) AS cnt FROM item_texts '
                'WHERE cover_item_id = ?',
                (cover_item_id,),
            )
        row = cursor.fetchone()
        return row['cnt'] if row else 0
