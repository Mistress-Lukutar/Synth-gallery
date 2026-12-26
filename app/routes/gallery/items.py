'''
File:   items.py
Brief:  Item routes - unified API for all content types.
Author: Mistress-Lukutar
Date:   2026-11-10
Version: v2.1.0
'''
import asyncio
import json
import tempfile
import urllib.parse
import uuid
from pathlib import Path
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Optional, List

from datetime import datetime
from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field, field_validator
from starlette.concurrency import iterate_in_threadpool
from zipstream import ZipStream

from app.routes.gallery.deps import get_permission_service, get_album_service
from app.application.services import ItemService, AlbumService
from app.config import DOWNLOAD_WORKERS
from app.database import create_connection
from app.dependencies import require_user
from app.infrastructure.repositories import (
    ItemRepository, ItemMediaRepository, AlbumRepository, FolderRepository
)
from app.infrastructure.services.encryption import EncryptionService, dek_cache
from app.infrastructure.services.image_conversion import (
    ConversionSettings,
    ImageConversionError,
    SUPPORTED_DOWNLOAD_FORMATS,
    convert_image,
    format_extension,
    needs_conversion,
)
from app.infrastructure.services.media_converter import (
    ContentKind,
    MediaConversionError,
    catalog_payload,
    classify_content,
    convert_media_file,
    format_option,
)
from app.infrastructure.services.metadata_embed import EmbeddableMetadata
from app.infrastructure.services.media import get_media_type
from app.infrastructure.storage import get_storage
from app.logging_config import get_logger

router = APIRouter()
logger = get_logger(__name__)


def get_item_service(db) -> ItemService:
    """Get configured ItemService."""
    return ItemService(
        item_repository=ItemRepository(db),
        item_media_repository=ItemMediaRepository(db)
    )


# =============================================================================
# Item Endpoints
# =============================================================================

@router.get("/api/items")
def list_items(
    request: Request,
    folder_id: str,
    type: Optional[str] = None,
    sort: str = "created",
    include_covers: bool = False,
):
    """List items in folder.

    Args:
        folder_id: Folder to list
        type: Filter by type ('media', 'note') or omit for all
        sort: 'created' or 'title'
        include_covers: Keep items used as note covers (hidden by default)
    """
    user = require_user(request)

    db = create_connection()
    try:
        perm_service = get_permission_service(db)

        if not perm_service.can_access(folder_id, user["id"]):
            raise HTTPException(403, "Access denied")

        item_service = get_item_service(db)
        items = item_service.get_items_by_folder(
            folder_id=folder_id,
            item_type=type,
            sort_by=sort,
            include_covers=include_covers,
        )
        
        # Render for response
        result = []
        for item in items:
            rendered = item_service.render_for_gallery(item)
            result.append({
                "id": item["id"],
                "type": item["type"],
                "title": item.get("title", ""),
                "created_at": item["created_at"],
                **rendered
            })
        
        return {"items": result}
    finally:
        db.close()


@router.get("/api/items/{item_id}")
def get_item(item_id: str, request: Request):
    """Get single item with full details."""
    user = require_user(request)
    
    db = create_connection()
    try:
        item_service = get_item_service(db)
        item = item_service.get_item(item_id)
        
        if not item:
            raise HTTPException(404, "Item not found")
        
        # Check access via folder
        perm_service = get_permission_service(db)
        if not perm_service.can_access(item["folder_id"], user["id"]):
            raise HTTPException(403, "Access denied")

        # Edit permission for the note reader UI: item owner or folder editor
        item["can_edit"] = (
            item.get("user_id") == user["id"]
            or perm_service.can_edit(item.get("folder_id"), user["id"])
        )

        # Album membership for deep links: folder content lists exclude album
        # members, so a ?photo_id= link inside an album resolves through here.
        # Position lets the lightbox open the album at the linked photo.
        item["albums"] = [
            {"id": album_id, "position": position}
            for album_id, position in AlbumRepository(db).get_album_memberships(item_id)
        ]

        return item
    finally:
        db.close()


@router.get("/api/items/{item_id}/metadata")
def get_item_metadata(item_id: str, request: Request):
    """Get item metadata for details panel.
    
    Returns combined data from items and item_media tables.
    """
    user = require_user(request)
    
    db = create_connection()
    try:
        item_service = get_item_service(db)
        
        # Get metadata
        metadata = item_service.get_item_metadata(item_id)
        if not metadata:
            raise HTTPException(404, "Item not found")
        
        # Check access via folder
        perm_service = get_permission_service(db)
        folder_id = metadata.get("folder_id")
        if folder_id and not perm_service.can_access(folder_id, user["id"]):
            raise HTTPException(403, "Access denied")
        
        # Check edit permission
        can_edit = True
        if folder_id:
            can_edit = perm_service.can_edit(folder_id, user["id"])

        # Format response
        return {
            "id": metadata["id"],
            "title": metadata.get("title"),
            "description": metadata.get("description"),
            "type": metadata.get("type"),
            "media_type": metadata.get("media_type"),
            "original_name": metadata.get("original_name"),
            "content_type": metadata.get("content_type"),
            "uploaded_at": metadata.get("uploaded_at"),
            "updated_at": metadata.get("updated_at"),
            "file_size": metadata.get("file_size"),
            "width": metadata.get("width"),
            "height": metadata.get("height"),
            "duration": metadata.get("duration"),
            "taken_at": metadata.get("taken_at"),
            "png_text_chunks": metadata.get("png_text_chunks"),
            "can_edit": can_edit,
        }
    finally:
        db.close()


class MetadataUpdateInput(BaseModel):
    """Input for metadata update."""
    title: Optional[str] = None
    description: Optional[str] = None
    taken_at: Optional[datetime] = None  # ISO format datetime, validated by Pydantic
    width: Optional[int] = None
    height: Optional[int] = None
    duration: Optional[int] = None
    png_text_chunks: Optional[dict] = None
    
    @field_validator('taken_at', mode='before')
    @classmethod
    def parse_iso_datetime(cls, value):
        """Parse ISO 8601 datetime string to datetime object."""
        if value is None:
            return None
        if isinstance(value, datetime):
            return value
        if isinstance(value, str):
            # Handle 'Z' suffix (UTC) by replacing with '+00:00'
            if value.endswith('Z'):
                value = value[:-1] + '+00:00'
            try:
                return datetime.fromisoformat(value)
            except ValueError:
                raise ValueError("Invalid datetime format. Use ISO 8601 format (e.g., 2024-01-01T12:00:00Z)")
        raise ValueError("taken_at must be a datetime string or None")
    
    @field_validator('width', 'height', 'duration')
    @classmethod
    def validate_positive_int(cls, v):
        """Validate that dimensions and duration are positive integers."""
        if v is None:
            return None
        if v < 0:
            raise ValueError('Value must be a positive integer')
        return v


@router.put("/api/items/{item_id}/metadata")
def update_item_metadata(item_id: str, data: MetadataUpdateInput, request: Request):
    """Update item metadata.
    
    All fields are optional. Only provided fields will be updated.
    Validates that user owns the item.
    """
    user = require_user(request)
    
    db = create_connection()
    try:
        item_service = get_item_service(db)
        
        result = item_service.update_metadata(
            item_id=item_id,
            user_id=user["id"],
            title=data.title,
            description=data.description,
            taken_at=data.taken_at,
            width=data.width,
            height=data.height,
            duration=data.duration,
            png_text_chunks=data.png_text_chunks
        )
        
        return result
    finally:
        db.close()


class NoteContentUpdateInput(BaseModel):
    """Input for note content update."""
    content: str


@router.put("/api/items/{item_id}/content")
async def update_note_content(item_id: str, data: NoteContentUpdateInput, request: Request):
    """Replace the stored content of a text note.

    The note is re-encrypted with the owner's DEK; the user must own the
    item or have editor rights on its folder.
    """
    user = require_user(request)

    db = create_connection()
    try:
        item_service = get_item_service(db)
        return await item_service.update_note_content(
            item_id=item_id,
            user_id=user["id"],
            content=data.content,
        )
    finally:
        db.close()


class NoteCoverInput(BaseModel):
    """Input for note cover update."""
    cover_item_id: Optional[str] = None


@router.put("/api/items/{item_id}/cover")
def update_note_cover(item_id: str, data: NoteCoverInput, request: Request):
    """Set or clear the cover image of a text note.

    The cover references an image media item whose thumbnail represents
    the note in the gallery grid. Passing ``null`` clears the cover.
    """
    user = require_user(request)

    db = create_connection()
    try:
        item_service = get_item_service(db)
        return item_service.set_note_cover(
            item_id=item_id,
            user_id=user["id"],
            cover_item_id=data.cover_item_id,
        )
    finally:
        db.close()


class ItemMoveInput(BaseModel):
    folder_id: str


@router.put("/api/items/{item_id}/move")
def move_item(item_id: str, data: ItemMoveInput, request: Request):
    """Move item to different folder."""
    user = require_user(request)
    
    db = create_connection()
    try:
        item_service = get_item_service(db)
        
        # Check source access
        item = item_service.get_item(item_id)
        if not item:
            raise HTTPException(404, "Item not found")
        
        perm_service = get_permission_service(db)
        if not perm_service.can_edit(item["folder_id"], user["id"]):
            raise HTTPException(403, "Cannot move from this folder")
        
        if not perm_service.can_edit(data.folder_id, user["id"]):
            raise HTTPException(403, "Cannot move to this folder")
        
        success = item_service.move_item(item_id, data.folder_id, user["id"])
        if not success:
            raise HTTPException(400, "Move failed")
        
        return {"status": "ok"}
    finally:
        db.close()


@router.delete("/api/items/{item_id}")
async def delete_item(item_id: str, request: Request):
    """Delete item."""
    user = require_user(request)

    db = create_connection()
    try:
        from .deps import get_permission_service
        perm_service = get_permission_service(db)
        if not perm_service.can_delete_item(item_id, user["id"]):
            raise HTTPException(403, "Cannot delete item")

        item_service = get_item_service(db)
        success = await item_service.delete_item(item_id, user["id"])
        if not success:
            raise HTTPException(400, "Delete failed")

        return {"status": "ok"}
    finally:
        db.close()


# =============================================================================
# Single Item Operations
# =============================================================================

class ItemCopyInput(BaseModel):
    """Input for copying a single item."""
    folder_id: str


@router.post("/api/items/{item_id}/copy")
async def copy_item(item_id: str, data: ItemCopyInput, request: Request):
    """Copy a single item to another folder."""
    user = require_user(request)
    user_dek = dek_cache.get(user["id"])
    
    db = create_connection()
    try:
        perm_service = get_permission_service(db)
        item_service = ItemService(
            item_repository=ItemRepository(db),
            item_media_repository=ItemMediaRepository(db)
        )
        
        if not perm_service.can_edit(data.folder_id, user["id"]):
            raise HTTPException(status_code=403, detail="Cannot copy to this folder")
        
        if not perm_service.can_access_item(item_id, user["id"]):
            raise HTTPException(status_code=403, detail="Cannot access item")
        
        item = item_service.item_repo.get_by_id(item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Item not found")
        
        source_owner_id = item["user_id"]

        if source_owner_id != user["id"]:
            if not dek_cache.get(source_owner_id) or not user_dek:
                raise HTTPException(status_code=403, detail="Cannot re-encrypt without DEK")
        
        new_item_id = await item_service.copy_item(
            item_id=item_id,
            dest_folder_id=data.folder_id,
            user_id=user["id"],
            source_owner_id=source_owner_id
        )
        
        db.commit()
        
        return {
            "status": "ok",
            "id": new_item_id,
            "original_id": item_id
        }
    finally:
        db.close()


# =============================================================================
# Batch Download
# =============================================================================

class ImageDownloadOptions(BaseModel):
    """Image conversion options from the download modal."""

    format: str = "original"
    jpeg_quality: int = Field(default=90, ge=1, le=100)
    webp_quality: int = Field(default=90, ge=1, le=100)
    webp_lossless: bool = False
    jxl_quality: int = Field(default=100, ge=1, le=100)  # 100 = lossless
    jxl_effort: int = Field(default=7, ge=1, le=9)
    png_optimize: bool = True

    @field_validator("format")
    @classmethod
    def _validate_format(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in SUPPORTED_DOWNLOAD_FORMATS:
            raise ValueError(
                f"format must be one of: {', '.join(SUPPORTED_DOWNLOAD_FORMATS)}"
            )
        return value


class VideoDownloadOptions(BaseModel):
    """Video conversion options (re-encode through ffmpeg)."""

    format: str = "original"  # original | mp4 | webm
    quality: int = Field(default=23, ge=0, le=51)  # CRF
    scale: str = "original"  # original | 1080 | 720 | 480

    @field_validator("format")
    @classmethod
    def _validate_format(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in ("original", "mp4", "webm"):
            raise ValueError("format must be one of: original, mp4, webm")
        return value

    @field_validator("scale")
    @classmethod
    def _validate_scale(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in ("original", "1080", "720", "480"):
            raise ValueError("scale must be one of: original, 1080, 720, 480")
        return value


class AudioDownloadOptions(BaseModel):
    """Audio conversion options (re-encode through ffmpeg)."""

    format: str = "original"  # original | mp3 | aac | opus | wav | flac
    bitrate: int = Field(default=192, ge=32, le=320)  # kbps

    @field_validator("format")
    @classmethod
    def _validate_format(cls, value: str) -> str:
        value = value.strip().lower()
        allowed = ("original", "mp3", "aac", "opus", "wav", "flac")
        if value not in allowed:
            raise ValueError(f"format must be one of: {', '.join(allowed)}")
        return value


class BatchDownloadOptions(BaseModel):
    """Per-content-kind conversion options from the download modal."""

    image: ImageDownloadOptions = ImageDownloadOptions()
    video: VideoDownloadOptions = VideoDownloadOptions()
    audio: AudioDownloadOptions = AudioDownloadOptions()
    embed_metadata: bool = True


class BatchDownloadInput(BaseModel):
    item_ids: list[str] = []
    album_ids: list[str] = []
    options: BatchDownloadOptions = BatchDownloadOptions()


class DownloadKindsInput(BaseModel):
    item_ids: list[str] = []
    album_ids: list[str] = []


@dataclass
class DownloadConversion:
    """Resolved per-kind conversion settings for one batch download."""

    image: ConversionSettings
    video_format: str = "original"
    video_quality: int = 23
    video_scale: str = "original"
    audio_format: str = "original"
    audio_bitrate: int = 192


#: Archive filename suffix per video MIME (ffmpeg probes the content, the
#: suffix only keeps the temp file recognisable).
_VIDEO_TEMP_SUFFIX = {
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/x-matroska": ".mkv",
    "video/x-mkv": ".mkv",
    "video/webp": ".webp",
}


def _conversion_from_options(options: BatchDownloadOptions) -> DownloadConversion:
    """Map the request options onto the internal conversion bundle."""
    img = options.image
    return DownloadConversion(
        image=ConversionSettings(
            format=img.format,
            jpeg_quality=img.jpeg_quality,
            webp_quality=img.webp_quality,
            webp_lossless=img.webp_lossless,
            jxl_quality=None if img.jxl_quality >= 100 else img.jxl_quality,
            jxl_effort=img.jxl_effort,
            png_optimize=img.png_optimize,
            embed_metadata=options.embed_metadata,
        ),
        video_format=options.video.format,
        video_quality=options.video.quality,
        video_scale=options.video.scale,
        audio_format=options.audio.format,
        audio_bitrate=options.audio.bitrate,
    )


@dataclass
class _DownloadEntry:
    """One file scheduled for a batch download response."""

    dir_name: str      # "" for the archive root, album name for album items
    title: str         # raw item title (original filename)
    item_id: str
    owner_id: int
    content_type: str
    media_type: str    # 'image' | 'video'
    kind: ContentKind = ContentKind.TEXT  # conversion kind (set on build)
    png_text_chunks: Optional[dict] = None  # DB metadata for embedding
    taken_at: Optional[str] = None          # capture date for embedding


def _sanitize_name(name: str | None, fallback: str = "file") -> str:
    """Make an archive-safe file/folder name (unicode letters preserved).

    Albums in older datasets may carry a NULL name, so None input is
    accepted and replaced with the caller-supplied fallback.
    """
    if not name:
        return fallback
    sanitized = "".join(
        c if (c.isalnum() or c in (" ", "-", "_", ".")) else "_"
        for c in name
    )
    sanitized = sanitized.strip(" .")
    return sanitized or fallback


def _archive_path(dir_name: str, filename: str) -> str:
    """Build a zip entry path, nesting album items into a subfolder."""
    return f"{dir_name}/{filename}" if dir_name else filename


def _unique_archive_path(used: set, path: str) -> str:
    """Deduplicate archive paths by appending " (n)" before the extension."""
    if path not in used:
        used.add(path)
        return path
    base, dot, ext = path.rpartition(".")
    if dot and base:
        stem, suffix = base, f".{ext}"
    else:
        stem, suffix = path, ""
    n = 2
    while True:
        candidate = f"{stem} ({n}){suffix}"
        if candidate not in used:
            used.add(candidate)
            return candidate
        n += 1


def _with_extension(filename: str, extension: str) -> str:
    """Replace (or append) the file extension of a filename."""
    base = filename.rsplit(".", 1)[0] if "." in filename else filename
    return f"{base}{extension}"


def _passthrough_filename(
    title: str, content_type: str, image_settings: ConversionSettings
) -> str:
    """Align the extension of a passthrough download with the stored bytes.

    Items transcoded to JXL at upload time keep their original title
    (e.g. ``photo.jpg``), so a download without conversion would otherwise
    carry a misleading extension.
    """
    jxl_ext = format_extension("jxl")
    if (
        content_type == "image/jxl"
        and image_settings.format in ("jxl", "original")
        and jxl_ext
    ):
        return _with_extension(title, jxl_ext)
    return title


def _attachment_header(filename: str) -> str:
    """Build a Content-Disposition header with an ASCII + UTF-8 filename."""
    ascii_name = (
        filename.encode("ascii", "ignore").decode("ascii").replace('"', "")
        or "file"
    )
    quoted = urllib.parse.quote(filename)
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quoted}"


def _entry_from_row(row, dir_name: str = "") -> _DownloadEntry:
    """Build a _DownloadEntry from an items JOIN item_media row."""
    content_type = row["content_type"] or "application/octet-stream"
    media_type = row["media_type"] or get_media_type(content_type)
    return _DownloadEntry(
        dir_name=dir_name,
        title=row["title"] or row["id"],
        item_id=row["id"],
        owner_id=row["user_id"],
        content_type=content_type,
        media_type=media_type,
        kind=classify_content(content_type, media_type if row["media_type"] else None),
        png_text_chunks=_parse_metadata_chunks(row["png_text_chunks"]),
        taken_at=row["taken_at"],
    )


def _parse_metadata_chunks(raw) -> Optional[dict]:
    """Parse the png_text_chunks JSON column, tolerating corrupt data."""
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


@dataclass
class _PreparedDownload:
    """In-memory result of a worker-prepared download item.

    ``extension`` is None when the original bytes are served (failed
    conversion), so the caller keeps the passthrough filename.
    """

    data: bytes
    content_type: str
    extension: str | None


def _prepare_download_item(
    entry: _DownloadEntry,
    dek: bytes,
    storage,
    conversion: DownloadConversion,
) -> _PreparedDownload | None:
    """Download, decrypt and (when applicable) convert one item.

    Runs in a worker thread; storage coroutines are driven through a
    dedicated event loop via :func:`asyncio.run`.

    Returns:
        :class:`_PreparedDownload` holding the bytes to archive, or None
        when the item must be streamed as-is (no-op conversions, notes,
        failed video/audio transcodes).

    Raises:
        Exception: download/decrypt failures propagate to the caller.
    """
    if entry.kind == ContentKind.IMAGE:
        if not needs_conversion(entry.content_type, conversion.image):
            return None
        encrypted = asyncio.run(storage.download(entry.item_id, "uploads"))
        plaintext = EncryptionService.decrypt_bytes(encrypted, dek)
        metadata = EmbeddableMetadata(
            chunks=entry.png_text_chunks, taken_at=entry.taken_at
        )
        try:
            data, content_type, extension = convert_image(
                plaintext, entry.content_type, conversion.image, metadata
            )
            return _PreparedDownload(data, content_type, extension)
        except ImageConversionError as exc:
            logger.warning(
                "batch-download: conversion of %s to %s failed (%s); using original",
                entry.item_id, conversion.image.format, exc,
            )
            return _PreparedDownload(plaintext, entry.content_type, None)

    if entry.kind in (ContentKind.VIDEO, ContentKind.AUDIO):
        return _prepare_av_transcode(entry, dek, storage, conversion)

    return None  # notes: passthrough


def _prepare_av_transcode(
    entry: _DownloadEntry,
    dek: bytes,
    storage,
    conversion: DownloadConversion,
) -> _PreparedDownload | None:
    """Transcode a video/audio item through ffmpeg via temp files.

    The decrypted source is streamed to a temp file (large media never
    fits in memory) and the converted bytes are read back. Any failure
    falls back to None so the caller streams the untouched original.
    """
    if entry.kind == ContentKind.VIDEO:
        target = conversion.video_format
    else:
        target = conversion.audio_format
    if target == "original":
        return None
    option = format_option(entry.kind, target)
    if option is None:
        return None

    suffix = (
        _VIDEO_TEMP_SUFFIX.get(entry.content_type, ".mkv")
        if entry.kind == ContentKind.VIDEO
        else ".audio"
    )
    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / f"input{suffix}"
        out_path = Path(tmp) / f"output{option.extension}"
        enc_reader = asyncio.run(storage.get_stream(entry.item_id, "uploads"))
        try:
            with in_path.open("wb") as out_file:
                for chunk in EncryptionService.iter_decrypt(enc_reader, dek):
                    out_file.write(chunk)
        finally:
            try:
                enc_reader.close()
            except Exception:  # noqa: BLE001 - best-effort close
                pass
        try:
            convert_media_file(
                entry.kind, in_path, out_path, target,
                quality=conversion.video_quality,
                scale=conversion.video_scale,
                bitrate_kbps=conversion.audio_bitrate,
            )
        except MediaConversionError as exc:
            logger.warning(
                "batch-download: %s transcode of %s to %s failed (%s); using original",
                entry.kind.value, entry.item_id, target, exc,
            )
            return None
        return _PreparedDownload(
            out_path.read_bytes(), option.content_type, option.extension
        )


def _download_filename(
    safe_title: str,
    entry: _DownloadEntry,
    conversion: DownloadConversion,
    extension: str | None,
) -> str:
    """Pick the archive/response filename for a prepared item."""
    if extension:
        return _with_extension(safe_title, extension)
    return _passthrough_filename(
        safe_title, entry.content_type, conversion.image
    )


async def _single_file_response(
    entry: _DownloadEntry,
    user,
    user_dek: bytes | None,
    storage,
    conversion: ConversionSettings,
) -> Response:
    """Serve a single selected file directly (no ZIP archive)."""
    dek = (
        user_dek if entry.owner_id == user["id"] else dek_cache.get(entry.owner_id)
    )
    if not dek:
        raise HTTPException(status_code=403, detail="Encryption key not available")

    filename = _sanitize_name(entry.title, "file")
    # Decrypt + convert off the event loop: image conversion and AES-GCM
    # chunk loops are CPU-bound.
    prepared = await asyncio.to_thread(
        _prepare_download_item, entry, dek, storage, conversion
    )
    if prepared is not None:
        filename = _download_filename(
            filename, entry, conversion, prepared.extension
        )
        return Response(
            content=prepared.data,
            media_type=prepared.content_type,
            headers={
                "Content-Disposition": _attachment_header(filename),
                "Content-Length": str(len(prepared.data)),
            },
        )

    # Passthrough: stream the decrypted original.
    filename = _passthrough_filename(filename, entry.content_type, conversion.image)
    stream = await storage.get_stream(entry.item_id, "uploads")

    def _gen():
        try:
            yield from EncryptionService.iter_decrypt(stream, dek)
        finally:
            try:
                stream.close()
            except Exception:
                pass

    headers = {"Content-Disposition": _attachment_header(filename)}
    try:
        enc_size = await storage.get_size(entry.item_id, "uploads")
        headers["Content-Length"] = str(
            EncryptionService.get_plaintext_size(enc_size)
        )
    except Exception:  # noqa: BLE001 - size header is best-effort
        pass

    return StreamingResponse(
        _gen(),
        media_type=entry.content_type or "application/octet-stream",
        headers=headers,
    )


def _build_zip_stream(
    entries: list[_DownloadEntry],
    user,
    user_dek: bytes | None,
    storage,
    conversion: ConversionSettings,
):
    """Generate a ZIP archive of the selected items as a byte stream.

    Runs synchronously inside a worker thread (bridged to the event loop
    via :func:`iterate_in_threadpool`). A bounded pool of
    :data:`DOWNLOAD_WORKERS` threads decrypts and converts upcoming items
    in parallel while already prepared items are written into the archive,
    so conversion work overlaps both the writer and the network transfer.
    In-flight results are capped by the worker count, keeping memory
    bounded regardless of batch size.

    The archive uses ZIP_STORED: media payloads are already compressed, so
    DEFLATE would burn CPU for no meaningful size win. Videos and other
    passthrough items are decrypted straight into the ZIP stream without
    intermediate buffering.
    """
    workers = max(1, DOWNLOAD_WORKERS)
    zip_stream = ZipStream()
    pool = ThreadPoolExecutor(
        max_workers=workers, thread_name_prefix="batch-download"
    )
    window: deque = deque()  # (entry, dek, future), in archive order
    next_index = 0
    used_paths: set = set()

    def _fill_window() -> None:
        nonlocal next_index
        while len(window) < workers and next_index < len(entries):
            entry = entries[next_index]
            next_index += 1
            dek = (
                user_dek
                if entry.owner_id == user["id"]
                else dek_cache.get(entry.owner_id)
            )
            if not dek:
                logger.warning(
                    "batch-download: skip %s (owner encryption key "
                    "not available)",
                    entry.item_id,
                )
                continue
            future = pool.submit(
                _prepare_download_item, entry, dek, storage, conversion
            )
            window.append((entry, dek, future))

    try:
        while True:
            _fill_window()
            if not window:
                break
            entry, dek, future = window.popleft()
            try:
                prepared = future.result()
            except Exception as exc:  # noqa: BLE001 - skip broken items
                logger.warning(
                    "batch-download: skip %s (%s)", entry.item_id, exc
                )
                continue

            safe_title = _sanitize_name(entry.title, "file")
            if prepared is not None:
                filename = _download_filename(
                    safe_title, entry, conversion, prepared.extension
                )
                path = _unique_archive_path(
                    used_paths, _archive_path(entry.dir_name, filename)
                )
                zip_stream.add(prepared.data, path)
                yield from zip_stream.all_files()
                continue

            # Stream the decrypted original straight into the archive.
            filename = _passthrough_filename(
                safe_title, entry.content_type, conversion.image
            )
            path = _unique_archive_path(
                used_paths, _archive_path(entry.dir_name, filename)
            )
            enc_reader = asyncio.run(storage.get_stream(entry.item_id, "uploads"))
            try:
                zip_stream.add(
                    EncryptionService.iter_decrypt(enc_reader, dek), path
                )
                yield from zip_stream.all_files()
            finally:
                try:
                    enc_reader.close()
                except Exception:
                    pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    yield from zip_stream.finalize()


def _collect_download_entries(
    db, perm_service, user_id: int, item_ids: list[str], album_ids: list[str], storage
):
    """Resolve requested item/album ids into permission-filtered entries.

    Returns:
        Tuple ``(entries, album_dirs, standalone_count)`` — the archive
        plan shared by the download and the kind-summary endpoints.
    """
    entries: list[_DownloadEntry] = []
    album_dirs: list[str] = []
    standalone_count = 0

    # Individual items.
    for item_id in item_ids:
        if not perm_service.can_access_item(item_id, user_id):
            continue
        item = db.execute(
            """SELECT i.id, i.title, i.user_id,
                      COALESCE(im.content_type, it.content_type) AS content_type,
                      im.media_type,
                      im.png_text_chunks,
                      im.taken_at
               FROM items i
               LEFT JOIN item_media im ON im.item_id = i.id
               LEFT JOIN item_texts it ON it.item_id = i.id
               WHERE i.id = ?""",
            (item_id,),
        ).fetchone()
        if item and storage.exists(item_id, "uploads"):
            entries.append(_entry_from_row(item))
            standalone_count += 1

    # Albums: each album contributes a subfolder inside the archive.
    for album_id in album_ids:
        if not perm_service.can_access_album(album_id, user_id):
            continue
        album = db.execute(
            "SELECT id, name FROM albums WHERE id = ?",
            (album_id,),
        ).fetchone()
        if not album:
            continue
        album_items = db.execute(
            """SELECT i.id, i.title, i.user_id,
                      COALESCE(im.content_type, it.content_type) AS content_type,
                      im.media_type,
                      im.png_text_chunks,
                      im.taken_at
               FROM items i
               JOIN album_items ai ON i.id = ai.item_id
               LEFT JOIN item_media im ON im.item_id = i.id
               LEFT JOIN item_texts it ON it.item_id = i.id
               WHERE ai.album_id = ?
               ORDER BY ai.position""",
            (album_id,),
        ).fetchall()
        if not album_items:
            continue
        # NULL names (legacy rows) fall back to a per-album unique dir
        # so several unnamed albums never merge into one subfolder.
        dir_name = _sanitize_name(
            album["name"], fallback=f"album-{str(album_id)[:8]}"
        )
        for item in album_items:
            if storage.exists(item["id"], "uploads"):
                entries.append(_entry_from_row(item, dir_name=dir_name))
        album_dirs.append(dir_name)

    return entries, album_dirs, standalone_count


@router.post("/api/items/download-kinds")
def download_kinds(data: DownloadKindsInput, request: Request):
    """Summarize the selection by content kind for the download modal.

    Albums are expanded server-side (the client only knows their ids),
    so the modal can draw one conversion column per present kind. The
    response also carries the per-kind format catalog the columns render.
    """
    user = require_user(request)
    storage = get_storage()

    db = create_connection()
    try:
        perm_service = get_permission_service(db)
        entries, _, _ = _collect_download_entries(
            db, perm_service, user["id"], data.item_ids, data.album_ids, storage
        )
        counts = {"image": 0, "video": 0, "audio": 0, "note": 0}
        kind_keys = {
            ContentKind.IMAGE: "image",
            ContentKind.VIDEO: "video",
            ContentKind.AUDIO: "audio",
            ContentKind.TEXT: "note",
        }
        for entry in entries:
            counts[kind_keys[entry.kind]] += 1
        return {"kinds": counts, "formats": catalog_payload()}
    finally:
        db.close()


@router.post("/api/items/batch-download")
async def batch_download(data: BatchDownloadInput, request: Request):
    """Download selected items and albums, converting per content kind.

    The archive is generated while it streams to the client (no
    server-side spool file): first bytes are sent as soon as the first
    item is ready, and items are prepared in parallel by a small worker
    pool. Standalone items land at the archive root and each album in a
    subfolder named after the album. Images convert through the image
    pipeline, videos/audio re-encode through ffmpeg (default ``original``
    = as stored, no re-encode); notes always pass through unchanged.
    """
    user = require_user(request)
    user_dek = dek_cache.get(user["id"])
    storage = get_storage()
    conversion = _conversion_from_options(data.options)

    db = create_connection()
    try:
        perm_service = get_permission_service(db)
        entries, album_dirs, standalone_count = _collect_download_entries(
            db, perm_service, user["id"], data.item_ids, data.album_ids, storage
        )

        if not entries:
            raise HTTPException(status_code=404, detail="No files to download")

        # Single file: serve it directly instead of packing a one-file ZIP.
        if len(entries) == 1:
            return await _single_file_response(
                entries[0], user, user_dek, storage, conversion
            )

        if standalone_count == 0 and len(album_dirs) == 1:
            zip_name = f"{album_dirs[0]}.zip"
        else:
            date_folder = datetime.now().strftime("%Y-%m-%d")
            zip_name = f"synth-download-{date_folder}.zip"

        return StreamingResponse(
            iterate_in_threadpool(
                _build_zip_stream(entries, user, user_dek, storage, conversion)
            ),
            media_type="application/zip",
            headers={
                "Content-Disposition": _attachment_header(zip_name)
            },
        )
    finally:
        db.close()


# =============================================================================
# Album Endpoints
# =============================================================================

class AlbumCreateInput(BaseModel):
    name: str = Field(min_length=1)
    folder_id: str
    item_ids: List[str] = []


class AlbumUpdateInput(BaseModel):
    """Album rename payload; name must be non-empty when provided."""
    name: Optional[str] = Field(default=None, min_length=1)


@router.post("/api/albums")
def create_album(data: AlbumCreateInput, request: Request):
    """Create new album with items."""
    user = require_user(request)

    item_ids = data.item_ids or []
    
    db = create_connection()
    try:
        album_service = get_album_service(db)
        
        album = album_service.create_album(
            name=data.name,
            folder_id=data.folder_id,
            user_id=user["id"],
            item_ids=item_ids
        )
        
        return {
            "status": "ok",
            "album_id": album["id"],
            "item_count": album["item_count"],
            "album": album
        }
    finally:
        db.close()


@router.get("/api/albums/{album_id}")
def get_album(album_id: str, request: Request):
    """Get album with items."""
    user = require_user(request)
    
    db = create_connection()
    try:
        album_service = get_album_service(db)
        album = album_service.get_album(album_id, user["id"])
        
        if not album:
            raise HTTPException(404, "Album not found")
        
        return album
    finally:
        db.close()


@router.put("/api/albums/{album_id}")
def update_album(album_id: str, data: AlbumUpdateInput, request: Request):
    """Update album (rename). Empty or missing names are rejected."""
    user = require_user(request)

    db = create_connection()
    try:
        album_repo = AlbumRepository(db)
        album_service = get_album_service(db)

        # Check edit permission
        if not album_service._can_edit(album_id, user["id"]):
            raise HTTPException(403, "Cannot edit album")

        # Update allowed fields (null name = no rename requested)
        if data.name is not None:
            album_repo.update(album_id, name=data.name)

        return {"status": "ok"}
    finally:
        db.close()


@router.delete("/api/albums/{album_id}")
def delete_album(album_id: str, request: Request):
    """Delete album and all its items including files."""
    user = require_user(request)

    db = create_connection()
    try:
        from .deps import get_permission_service
        perm_service = get_permission_service(db)
        if not perm_service.can_delete_album(album_id, user["id"]):
            raise HTTPException(403, "Cannot delete album")

        album_service = get_album_service(db)
        success = album_service.delete_album(album_id, user["id"])
        if not success:
            raise HTTPException(400, "Delete failed")

        return {"status": "ok"}
    finally:
        db.close()


class AlbumMoveInput(BaseModel):
    folder_id: str


@router.put("/api/albums/{album_id}/move")
def move_album(album_id: str, data: AlbumMoveInput, request: Request):
    """Move album to different folder."""
    user = require_user(request)
    
    db = create_connection()
    try:
        album_service = get_album_service(db)
        
        success = album_service.move_album(
            album_id, data.folder_id, user["id"]
        )
        if not success:
            raise HTTPException(400, "Move failed")
        
        return {"status": "ok"}
    finally:
        db.close()


class AlbumCopyInput(BaseModel):
    folder_id: str


@router.post("/api/albums/{album_id}/copy")
async def copy_album(album_id: str, data: AlbumCopyInput, request: Request):
    """Copy album and all its items to a different folder."""
    user = require_user(request)

    db = create_connection()
    try:
        album_service = get_album_service(db)

        new_album_id = await album_service.copy_album(
            album_id, data.folder_id, user["id"]
        )

        db.commit()

        return {"status": "ok", "album_id": new_album_id}
    finally:
        db.close()


# =============================================================================
# Album Item Management
# =============================================================================

class AlbumItemsInput(BaseModel):
    item_ids: List[str]


@router.post("/api/albums/{album_id}/items")
def add_items_to_album(album_id: str, data: AlbumItemsInput, request: Request):
    """Add items to album."""
    user = require_user(request)
    
    db = create_connection()
    try:
        album_service = get_album_service(db)
        
        count = album_service.add_items(album_id, data.item_ids, user["id"])
        
        return {"status": "ok", "added": count}
    finally:
        db.close()


@router.delete("/api/albums/{album_id}/items")
def remove_items_from_album(album_id: str, data: AlbumItemsInput, request: Request):
    """Remove items from album."""
    user = require_user(request)
    
    db = create_connection()
    try:
        album_service = get_album_service(db)
        
        count = album_service.remove_items(album_id, data.item_ids, user["id"])
        
        return {"status": "ok", "removed": count}
    finally:
        db.close()


class AlbumReorderInput(BaseModel):
    item_ids: List[str] = None  # New order


@router.put("/api/albums/{album_id}/reorder")
def reorder_album_items(album_id: str, data: AlbumReorderInput, request: Request):
    """Reorder items in album."""
    user = require_user(request)

    item_ids = data.item_ids or []

    db = create_connection()
    try:
        album_service = get_album_service(db)
        
        success = album_service.reorder_items(
            album_id, item_ids, user["id"]
        )
        if not success:
            raise HTTPException(400, "Reorder failed")
        
        return {"status": "ok"}
    finally:
        db.close()


class AlbumCoverInput(BaseModel):
    item_id: Optional[str] = None


@router.put("/api/albums/{album_id}/cover")
def set_album_cover(album_id: str, data: AlbumCoverInput, request: Request):
    """Set album cover item."""
    user = require_user(request)
    
    db = create_connection()
    try:
        album_service = get_album_service(db)
        
        success = album_service.set_cover(
            album_id, data.item_id, user["id"]
        )
        if not success:
            raise HTTPException(400, "Failed to set cover")
        
        return {"status": "ok"}
    finally:
        db.close()
