'''
File:   main.py
Brief:  Main gallery routes - page view and folder content API.
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0
'''
import re

from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import RedirectResponse
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

from app.routes.gallery.deps import get_folder_service, get_permission_service
from app.application.services import UserSettingsService, ItemService
from app.infrastructure.repositories import UserRepository
from app.config import APP_VERSION, ROOT_PATH, BASE_DIR, EXTERNAL_HOST, USE_JXL
from app.database import create_connection
from app.dependencies import get_current_user
from app.infrastructure.repositories import (
    FolderRepository,
    ItemRepository,
    ItemMediaRepository,
    AlbumRepository,
)
from app.infrastructure.services.encryption import dek_cache

router = APIRouter()

# Copy-link deep URLs carry shortened ids (12-char hex prefixes). Only
# hex digits and dashes are accepted, so LIKE wildcards can't be injected.
_FOLDER_ID_PREFIX_RE = re.compile(r'^[0-9a-fA-F-]{8,36}$')


def _resolve_folder_id_prefix(
    id_or_prefix: str,
    user_id: int,
    folder_repo: FolderRepository,
    perm_service,
) -> str | None:
    '''Resolve a possibly shortened folder id to a full accessible id.

    A full id that passed the permission check never reaches this helper.
    A prefix resolves only when exactly one match is accessible to the
    user; unknown or ambiguous prefixes resolve to None (403).
    '''
    if not _FOLDER_ID_PREFIX_RE.match(id_or_prefix):
        return None
    candidates = folder_repo.get_by_id_prefix(id_or_prefix)
    accessible = [
        f['id'] for f in candidates
        if perm_service.can_access(f['id'], user_id)
    ]
    return accessible[0] if len(accessible) == 1 else None


def _resolve_deep_link_photo(
    photo_id: str,
    folder_id: str,
    item_repo: ItemRepository,
    album_repo: AlbumRepository,
) -> tuple[str | None, str | None]:
    '''Resolve a possibly shortened photo id scoped to the linked folder.

    The item must live in the folder directly or be a member of one of its
    albums — both are covered by the folder's permission check. Returns
    ``(full_item_id, containing_album_id)``; unknown or ambiguous prefixes
    resolve to ``(None, None)`` and the client falls back to its own
    search.
    '''
    if not _FOLDER_ID_PREFIX_RE.match(photo_id):
        return None, None
    resolved: tuple[str, str | None] | None = None
    for item in item_repo.get_by_id_prefix(photo_id):
        # Album membership wins: the lightbox then shows the album context
        album_id = None
        for candidate_id in album_repo.get_album_ids_for_item(item['id']):
            album = album_repo.get_by_id(candidate_id)
            if album and album['folder_id'] == folder_id:
                album_id = candidate_id
                break
        if album_id or item['folder_id'] == folder_id:
            if resolved is not None:
                return None, None  # ambiguous prefix — let the client search
            resolved = (item['id'], album_id)
    return resolved or (None, None)

templates = Jinja2Templates(directory=BASE_DIR / "app" / "templates")
templates.env.globals["base_url"] = ROOT_PATH
templates.env.globals["app_version"] = APP_VERSION
templates.env.globals["external_host"] = EXTERNAL_HOST
templates.env.globals["use_jxl"] = USE_JXL


@router.get("/")
def gallery(request: Request, folder_id: str = None, photo_id: str = None):
    """Main page - SPA shell. Data loaded via API."""
    user = get_current_user(request)

    if not user:
        return RedirectResponse(url=f"{ROOT_PATH}/login", status_code=302)

    db = create_connection()
    try:
        folder_repo = FolderRepository(db)
        folder_service = get_folder_service(db)
        perm_service = get_permission_service(db)
        user_repo = UserRepository(db)
        user_settings_service = UserSettingsService(
            folder_repository=folder_repo,
            permission_repository=perm_service.perm_repo,
            user_repository=user_repo
        )

        enc_keys = user_settings_service.get_encryption_keys(user["id"])
        if enc_keys and not dek_cache.get(user["id"]):
            return RedirectResponse(url=f"{ROOT_PATH}/login", status_code=302)

        folder_tree = folder_service.get_folder_tree(user["id"])

        initial_folder_id = folder_id

        # Check permission if folder_id provided
        if initial_folder_id and not perm_service.can_access(initial_folder_id, user["id"]):
            # Shortened copy-link URLs carry a 12-char id prefix
            resolved = _resolve_folder_id_prefix(
                initial_folder_id, user["id"], folder_repo, perm_service
            )
            if not resolved:
                raise HTTPException(status_code=403, detail="Access denied")
            initial_folder_id = resolved

        if not initial_folder_id:
            default_folder_id = user_settings_service.get_default_folder(user["id"])
            if default_folder_id:
                folder = folder_repo.get_by_id(default_folder_id)
                if folder and perm_service.can_access(default_folder_id, user["id"]):
                    initial_folder_id = default_folder_id

            if not initial_folder_id:
                initial_folder_id = user_settings_service.create_default_folder(user["id"])

        # Copy-link deep URLs carry shortened ids. Resolve the photo and its
        # album server-side so the client opens the lightbox with one album
        # fetch instead of searching every album in the folder.
        deep_photo_id = None
        deep_album_id = None
        if photo_id and initial_folder_id:
            deep_photo_id, deep_album_id = _resolve_deep_link_photo(
                photo_id,
                initial_folder_id,
                ItemRepository(db),
                AlbumRepository(db),
            )

        return templates.TemplateResponse("gallery.html", {
            "request": request,
            "user": user,
            "folder_tree": folder_tree,
            "dek_in_cache": dek_cache.get(user["id"]) is not None,
            "initial_folder_id": initial_folder_id,
            "deep_photo_id": deep_photo_id,
            "deep_album_id": deep_album_id,
        })
    finally:
        db.close()


@router.get("/api/folders/{folder_id}/content")
def get_folder_content_api(
    folder_id: str,
    request: Request,
    sort: str = None,
    include_covers: bool = False,
):
    """Get folder contents as JSON (for SPA navigation).

    Returns unified items list using ItemService for polymorphic content.
    Items used as note covers are hidden unless ``include_covers`` is set
    (the note cover picker opts in).
    """
    from ...dependencies import require_user
    user = require_user(request)

    db = create_connection()
    try:
        folder_repo = FolderRepository(db)
        folder_service = get_folder_service(db)
        perm_service = get_permission_service(db)
        user_repo = UserRepository(db)
        user_settings_service = UserSettingsService(
            folder_repository=folder_repo,
            permission_repository=perm_service.perm_repo,
            user_repository=user_repo
        )
        album_repo = AlbumRepository(db)

        if not perm_service.can_access(folder_id, user["id"]):
            raise HTTPException(status_code=403, detail="Access denied")

        if sort is None or sort not in ("uploaded", "taken"):
            sort = user_settings_service.get_sort_preference(user["id"], folder_id)
        
        # Get items using ItemService (new polymorphic approach)
        item_service = ItemService(
            item_repository=ItemRepository(db),
            item_media_repository=ItemMediaRepository(db)
        )
        
        # Build flat items list for SPA (unified structure)
        items = []
        
        # Add subfolders
        folder_contents = folder_service.get_folder_contents(folder_id, user["id"])
        for folder in folder_contents["subfolders"]:
            # Get actual item count (not just photos)
            item_count = item_service.count_items_by_folder(folder["id"])
            items.append({
                "type": "folder",
                "id": folder["id"],
                "name": folder["name"],
                "item_count": item_count,
                "user_id": folder.get("user_id"),
            })

        # Add albums (dedicated albums table; not an items.type yet).
        for album in folder_contents["albums"]:
            # Get item count from album_items table
            album_items = album_repo.get_items(album["id"])
            item_count = len(album_items)

            # Find cover - first image item with thumbnail
            cover_item_id = album.get("cover_item_id")
            if not cover_item_id and album_items:
                for ai in album_items:
                    if ai.get("has_thumbnail"):
                        cover_item_id = ai["item_id"]
                        break

            items.append({
                "type": "album",
                "id": album["id"],
                "name": album["name"],
                "item_count": item_count,
                "cover_item_id": cover_item_id,
                "cover_thumb_width": album.get("cover_thumb_width"),
                "cover_thumb_height": album.get("cover_thumb_height"),
                "uploaded_at": album.get("max_uploaded_at"),
                "taken_at": album.get("max_taken_at"),
            })
        
        # Add items from new items table (polymorphic - Phase 5)
        # standalone_only=True excludes items that are already in albums;
        # note covers stay hidden unless the caller opts in
        folder_items = item_service.get_items_by_folder(
            folder_id, sort_by=sort, standalone_only=True,
            include_covers=include_covers,
        )
        for item in folder_items:
            rendered = item_service.render_for_gallery(item)
            items.append({
                "type": "item",           # Polymorphic type
                "item_type": item["type"], # 'media', 'note', etc
                "id": item["id"],
                "title": item.get("title", ""),
                "original_name": item.get("original_name"),
                "media_type": item.get("media_type", "image"),
                "content_type": item.get("content_type"),
                "thumb_width": item.get("thumb_width"),
                "thumb_height": item.get("thumb_height"),
                "uploaded_at": item.get("uploaded_at"),
                "taken_at": item.get("taken_at"),
                # Rendered properties for gallery display
                "has_thumbnail": rendered.get("has_thumbnail", False),
                "thumbnail_url": rendered.get("thumbnail_url"),
            })
        
        # Get current folder info
        current_folder = folder_repo.get_by_id(folder_id)
        current_folder = dict(current_folder) if current_folder else None
        if current_folder:
            current_folder["permission"] = perm_service.get_user_permission(folder_id, user["id"])
        breadcrumbs = folder_service.get_breadcrumbs(folder_id)

        return {
            "folder": current_folder,
            "breadcrumbs": breadcrumbs if folder_id else [],
            "subfolders": folder_contents["subfolders"],
            "items": items,
            "sort": sort,
        }
    finally:
        db.close()


from typing import Literal

class SortPreferenceInput(BaseModel):
    sort_by: Literal['uploaded', 'taken']


@router.put("/api/folders/{folder_id}/sort")
async def set_folder_sort_preference(folder_id: str, data: SortPreferenceInput, request: Request):
    """Save user's sort preference for a folder."""
    from ...dependencies import require_user
    
    user = require_user(request)
    
    db = create_connection()
    try:
        perm_service = get_permission_service(db)
        
        if not perm_service.can_access(folder_id, user["id"]):
            raise HTTPException(status_code=403, detail="Access denied")
        
        # Save preference
        db.execute(
            """INSERT OR REPLACE INTO user_folder_preferences (user_id, folder_id, sort_by)
               VALUES (?, ?, ?)""",
            (user["id"], folder_id, data.sort_by)
        )
        db.commit()

        
        return {"status": "ok", "sort_by": data.sort_by}
    finally:
        db.close()


@router.get("/api/user/default-folder")
def get_default_folder_api(request: Request):
    """Get or create user's default folder."""
    from ...dependencies import require_user
    user = require_user(request)

    db = create_connection()
    try:
        folder_repo = FolderRepository(db)
        perm_service = get_permission_service(db)
        user_settings_service = UserSettingsService(
            folder_repository=folder_repo,
            permission_repository=perm_service.perm_repo,
            user_repository=UserRepository(db)
        )

        folder_id = user_settings_service.get_default_folder(user["id"])

        if folder_id:
            folder = folder_repo.get_by_id(folder_id)
            if folder and perm_service.can_access(folder_id, user["id"]):
                return {"folder_id": folder_id}

        folder_id = user_settings_service.create_default_folder(user["id"])
        return {"folder_id": folder_id}
    finally:
        db.close()
