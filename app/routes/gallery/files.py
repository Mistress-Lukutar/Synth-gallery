'''
File:   files.py
Brief:  File serving routes for gallery media (streaming + HTTP Range).
Author: Mistress-Lukutar
Date:   2026-10-27
Version: v2.1.0
'''
import io
from pathlib import Path

from fastapi import APIRouter, Request, HTTPException, Response
from fastapi.responses import StreamingResponse

from app.database import create_connection
from app.dependencies import require_user
from app.infrastructure.repositories import ItemRepository, ItemMediaRepository
from app.infrastructure.services.encryption import (
    ENVELOPE_HEADER_SIZE,
    EncryptionError,
    EncryptionService,
    dek_cache,
)
from app.infrastructure.services.jxl_fallback_service import JxlFallbackService
from app.infrastructure.storage import get_storage
from app.logging_config import get_logger
from app.routes.gallery.deps import get_permission_service

router = APIRouter()
logger = get_logger(__name__)

storage = get_storage()


def _thumbnail_content_type(data: bytes) -> str:
    '''Sniff the stored thumbnail envelope: AVIF images, JPEG videos/legacy.'''
    if data[:2] == b'\xff\xd8':
        return 'image/jpeg'
    if data[4:8] == b'ftyp' and data[8:12] in (b'avif', b'avis'):
        return 'image/avif'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    return 'application/octet-stream'


def _client_accepts_jxl(request: Request) -> bool:
    '''Return True if the request explicitly accepts image/jxl.'''
    accept = request.headers.get('Accept', '')
    return 'image/jxl' in accept


def _force_jpeg_fallback(request: Request) -> bool:
    '''Return True when the format=jpeg query parameter is present.'''
    return request.query_params.get('format') == 'jpeg'


def _parse_range(header: str, total: int) -> tuple[int, int] | None:
    '''Parse an HTTP ``Range: bytes=`` header.

    Args:
        header: Raw Range header value.
        total: Total plaintext byte length.

    Returns:
        Tuple (start, end) inclusive, or ``None`` if the header is absent
        or syntactically invalid. Suffix ranges (``bytes=-N``) and
        open-ended ranges (``bytes=N-``) are supported.
    '''
    if not header or not header.startswith('bytes='):
        return None
    spec = header[len('bytes=') :].strip()
    if ',' in spec:
        # Multipart ranges are not supported; take the first range only.
        spec = spec.split(',', 1)[0].strip()
    if '-' not in spec:
        return None
    start_str, end_str = spec.split('-', 1)
    try:
        if start_str == '':
            # Suffix: last N bytes.
            n = int(end_str)
            if n <= 0:
                return None
            start = max(0, total - n)
            end = total - 1
        else:
            start = int(start_str)
            end = int(end_str) if end_str else total - 1
        if start < 0 or start >= total or end < start:
            return None
        if end >= total:
            end = total - 1
        return start, end
    except ValueError:
        return None


class _PrefixedReader:
    '''Chain already-read bytes back in front of a stream.

    Used after peeking the envelope header for pre-flight validation: the
    decrypt pipe still sees a complete envelope starting at byte 0 without
    needing a seekable source.
    '''

    def __init__(self, prefix: bytes, stream) -> None:
        self._buffer = prefix
        self._stream = stream

    def read(self, n: int = -1):
        if not self._buffer:
            return self._stream.read(n)
        if n is None or n < 0:
            chunk, self._buffer = self._buffer, b''
            rest = self._stream.read()
            return chunk + (rest or b'')
        chunk, self._buffer = self._buffer[:n], self._buffer[n:]
        if len(chunk) < n:
            rest = self._stream.read(n - len(chunk))
            return chunk + (rest or b'')
        return chunk

    def close(self):
        try:
            self._stream.close()
        except Exception:
            pass


def _get_file_record(item_id: str, item_repo: ItemRepository, item_media_repo=None):
    '''Build an item dict for the requested file record.

    Dispatch is driven by the item-type registry: media items read their
    content type from ``item_media``, notes from ``item_texts``.
    '''
    from app.application.services.item_types import is_known_item_type

    item = item_repo.get_by_id(item_id)
    if item and is_known_item_type(item.get('type', '')):
        record = {
            'id': item['id'],
            'type': item.get('type'),
            'filename': item_id,
            'title': item.get('title', item_id),
            'user_id': item.get('user_id'),
            'folder_id': item.get('folder_id'),
            'content_type': 'application/octet-stream',
        }
        if item.get('type') == 'note':
            from app.infrastructure.repositories import ItemTextRepository

            text = ItemTextRepository(item_repo._conn).get_by_item_id(item_id)
            if text and text.get('content_type'):
                record['content_type'] = text['content_type']
        elif item_media_repo is not None:
            media = item_media_repo.get_by_item_id(item_id)
            if media and media.get('content_type'):
                record['content_type'] = media['content_type']
        return record
    return None


def _served_content_type(content_type: str) -> str:
    '''Add the UTF-8 charset to text content types at serve time.

    Note content is normalised to UTF-8 at upload, so browsers can always
    be told the charset explicitly (they otherwise guess latin-1).
    '''
    if content_type.startswith('text/') and 'charset' not in content_type:
        return f'{content_type}; charset=utf-8'
    return content_type


async def _open_encrypted_reader(filename: str, folder: str):
    '''Return a seekable reader over the stored encrypted envelope.

    Goes through the storage abstraction's ``get_random_access_reader`` so
    any backend that supports random access (local file handles, S3
    range-GET readers) works identically. Backends that cannot provide a
    seekable stream raise ``NotImplementedError``; callers fall back to
    whole-file streaming.
    '''
    return storage.get_random_access_reader(filename, folder)


async def _encrypted_size(filename: str, folder: str) -> int:
    '''Return on-disk encrypted envelope size in bytes.'''
    return await storage.get_size(filename, folder)


def _build_headers(
    content_type: str,
    plaintext_size: int,
    accept_ranges: bool = True,
    content_range: tuple[int, int, int] | None = None,
    cacheable: bool = True,
) -> dict[str, str]:
    '''Build response headers for a streaming file response.

    Notes are rewritten in place under the same item id (manual editor and
    the write_note tool), so their responses are served with ``no-store`` —
    a cacheable note lets browsers show the pre-edit body for max-age.
    '''
    headers: dict[str, str] = {
        'Content-Type': content_type,
        'Cache-Control': 'private, max-age=3600' if cacheable else 'no-store',
    }
    if accept_ranges:
        headers['Accept-Ranges'] = 'bytes'
    if content_range is not None:
        start, end, total = content_range
        headers['Content-Range'] = f'bytes {start}-{end}/{total}'
        headers['Content-Length'] = str(end - start + 1)
    else:
        headers['Content-Length'] = str(plaintext_size)
    return headers


async def _serve_jxl_or_fallback(
    request: Request,
    item_id: str,
    jxl_bytes: bytes,
    dek: bytes,
) -> Response:
    '''Serve JXL directly or generate a JPEG fallback when needed.

    Uses the Accept header and the ``format=jpeg`` query parameter to decide
    which representation to return. Generated fallbacks are encrypted and
    cached with the same DEK as the original.
    '''
    if _force_jpeg_fallback(request) or not _client_accepts_jxl(request):
        fallback_service = JxlFallbackService()
        jpeg_bytes = await fallback_service.get_fallback(item_id, jxl_bytes, dek)
        return Response(content=jpeg_bytes, media_type='image/jpeg')
    return Response(content=jxl_bytes, media_type='image/jxl')


@router.head('/files/{item_id}')
@router.head('/files/{item_id}/thumbnail')
async def file_head(item_id: str, request: Request):
    '''HEAD metadata for a media file (Content-Length, Accept-Ranges).'''
    user = require_user(request)
    db = create_connection()
    try:
        item_repo = ItemRepository(db)
        item_media_repo = ItemMediaRepository(db)
        record = _get_file_record(item_id, item_repo, item_media_repo)
        if not record:
            raise HTTPException(status_code=404, detail='Item not found')

        folder_id = record.get('folder_id')
        if folder_id and not get_permission_service(db).can_access(
            folder_id, user['id']
        ):
            raise HTTPException(status_code=403, detail='Access denied')

        if not storage.exists(item_id, 'uploads'):
            raise HTTPException(status_code=404, detail='File missing')

        owner_id = record.get('user_id')
        if not dek_cache.get(owner_id) if owner_id else True:
            raise HTTPException(status_code=403, detail='Encryption key not available')

        enc_size = await _encrypted_size(item_id, 'uploads')
        content_type = record.get('content_type') or 'application/octet-stream'
        try:
            plaintext_size = EncryptionService.get_plaintext_size(enc_size)
        except EncryptionError:
            plaintext_size = enc_size

        headers = _build_headers(
            content_type, plaintext_size, cacheable=record.get('type') != 'note'
        )
        return Response(content=b'', headers=headers)
    finally:
        db.close()


@router.get('/files/{item_id}')
async def get_file(item_id: str, request: Request):
    '''Stream a media file with optional HTTP Range support.

    Files are decrypted on the fly from the chunked envelope. Range requests
    decrypt only the chunks overlapping ``[start, end]``; non-range requests
    stream the whole file through a bounded-memory decrypt pipe.
    '''
    user = require_user(request)

    # Phase 1: DB lookups only. The pooled connection is released before
    # the slow storage/decryption phase below so long-running streams
    # (large video ranges) do not park pool slots.
    db = create_connection()
    try:
        perm_service = get_permission_service(db)
        item_repo = ItemRepository(db)
        item_media_repo = ItemMediaRepository(db)

        file_record = _get_file_record(item_id, item_repo, item_media_repo)
        if not file_record:
            raise HTTPException(status_code=404, detail='Item not found')

        folder_id = file_record.get('folder_id')
        if folder_id and not perm_service.can_access(folder_id, user['id']):
            raise HTTPException(status_code=403, detail='Access denied')

        owner_id = file_record.get('user_id')
        dek = dek_cache.get(owner_id) if owner_id else None
        if not dek:
            raise HTTPException(
                status_code=403, detail='Encryption key not available'
            )
        cacheable = file_record.get('type') != 'note'
    finally:
        db.close()

    filename = file_record.get('filename', item_id)
    content_type = file_record.get('content_type') or 'application/octet-stream'

    # Phase 2: storage and decryption with no DB connection held.
    enc_size = await _encrypted_size(filename, 'uploads')
    try:
        plaintext_size = EncryptionService.get_plaintext_size(enc_size)
    except EncryptionError as exc:
        raise HTTPException(
            status_code=500, detail=f'Decryption failed: {exc}'
        )

    # JXL path stays whole-file (small images; needs Accept negotiation).
    if content_type == 'image/jxl':
        try:
            reader = await _open_encrypted_reader(filename, 'uploads')
        except NotImplementedError:
            # Backend without random access: whole-file stream.
            stream = await storage.get_stream(filename, 'uploads')
            head = stream.read(ENVELOPE_HEADER_SIZE)
            EncryptionService.parse_envelope_header(head)
            buf = io.BytesIO()
            EncryptionService.decrypt_to_stream(
                _PrefixedReader(head, stream), buf, dek
            )
            return await _serve_jxl_or_fallback(
                request, item_id, buf.getvalue(), dek
            )
        try:
            buf = io.BytesIO()
            EncryptionService.decrypt_to_stream(reader, buf, dek)
            return await _serve_jxl_or_fallback(
                request, item_id, buf.getvalue(), dek
            )
        except EncryptionError as exc:
            raise HTTPException(
                status_code=500, detail=f'Decryption failed: {exc}'
            )
        finally:
            reader.close()

    range_header = request.headers.get('range')
    parsed = _parse_range(range_header, plaintext_size) if range_header else None

    random_reader = None
    if parsed is not None:
        start, end = parsed
        try:
            # Range serving needs a seekable reader so decrypt_range can
            # skip to the chunks overlapping [start, end].
            random_reader = await _open_encrypted_reader(
                filename, 'uploads'
            )
        except NotImplementedError:
            # Backend without random access: fall through to the
            # whole-file stream below (no Accept-Ranges advertised).
            pass

        if random_reader is not None:
            reader = random_reader

            def _gen():
                try:
                    yield from EncryptionService.decrypt_range(
                        reader, dek, start, end
                    )
                finally:
                    reader.close()

            headers = _build_headers(
                content_type,
                plaintext_size,
                content_range=(start, end, plaintext_size),
                cacheable=cacheable,
            )
            return StreamingResponse(
                _gen(), status_code=206, headers=headers,
                media_type=content_type,
            )

    # Full-file streaming response. iter_decrypt is sequential (no seek),
    # so a plain storage stream works for any backend including S3.
    stream = await storage.get_stream(filename, 'uploads')

    # Pre-flight the envelope header so corrupt or non-envelope files
    # fail with an explicit 500 instead of a silently empty 200 body.
    try:
        head = stream.read(ENVELOPE_HEADER_SIZE)
        EncryptionService.parse_envelope_header(head)
    except EncryptionError as exc:
        stream.close()
        raise HTTPException(status_code=500, detail=f'Decryption failed: {exc}')

    reader = _PrefixedReader(head, stream)

    def _gen_full():
        try:
            # Errors raised here abort the transfer mid-stream; header
            # problems were already rejected by the pre-flight above.
            yield from EncryptionService.iter_decrypt(reader, dek)
        except EncryptionError as exc:
            logger.error('Stream decrypt failed for %s: %s', filename, exc)
            raise
        finally:
            reader.close()

    # When a Range was requested but the backend cannot seek, the whole
    # file is served with 200 and no Accept-Ranges advertisement.
    headers = _build_headers(
        content_type,
        plaintext_size,
        accept_ranges=random_reader is not None or parsed is None,
        cacheable=cacheable,
    )
    return StreamingResponse(
        _gen_full(), headers=headers, media_type=content_type
    )


@router.get('/files/{item_id}/thumbnail')
async def get_file_thumbnail(item_id: str, request: Request):
    '''Thumbnail access endpoint. Thumbnails are small JPEGs.'''
    user = require_user(request)

    # Phase 1: DB lookups only. Mass uploads trigger parallel thumbnail
    # storms, so the pooled connection is released before any slow
    # storage/decryption work below.
    db = create_connection()
    try:
        perm_service = get_permission_service(db)
        item_repo = ItemRepository(db)
        item_media_repo = ItemMediaRepository(db)

        file_record = _get_file_record(item_id, item_repo, item_media_repo)
        if not file_record:
            raise HTTPException(status_code=404, detail='Item not found')

        # The storage key of the thumbnail file to serve. Notes have no
        # generated thumbnail of their own; when a cover image is set, its
        # thumbnail is served instead. Access is checked against the note
        # itself — the cover is decoration, not protected content.
        thumb_item_id = item_id
        cover = None
        if file_record.get('type') == 'note':
            from app.infrastructure.repositories import ItemTextRepository

            text = ItemTextRepository(db).get_by_item_id(item_id)
            cover_item_id = text.get('cover_item_id') if text else None
            if not cover_item_id:
                raise HTTPException(status_code=404, detail='Thumbnail unavailable')

            cover = item_repo.get_by_id(cover_item_id)
            if not cover or cover.get('type') != 'media':
                raise HTTPException(status_code=404, detail='Thumbnail unavailable')
            thumb_item_id = cover_item_id

        folder_id = file_record.get('folder_id')
        if folder_id and not perm_service.can_access(folder_id, user['id']):
            raise HTTPException(status_code=403, detail='Access denied')

        # The thumbnail envelope is encrypted with the thumbnail owner's
        # DEK — for note covers that is the cover item's owner.
        owner_id = (
            cover.get('user_id') if cover else file_record.get('user_id')
        )
        dek = dek_cache.get(owner_id) if owner_id else None
        if not dek:
            raise HTTPException(
                status_code=403, detail='Encryption key not available'
            )
    finally:
        db.close()

    # Phase 2: storage and decryption with no DB connection held.
    # Auto-regenerate missing thumbnails.
    if not storage.exists(thumb_item_id, 'thumbnails'):
        from app.infrastructure.services.thumbnail import regenerate_thumbnail

        if not await regenerate_thumbnail(thumb_item_id, user['id']):
            raise HTTPException(status_code=404, detail='Thumbnail unavailable')

    data = await storage.download(thumb_item_id, 'thumbnails')
    try:
        decrypted_data = EncryptionService.decrypt_bytes(data, dek)
    except EncryptionError as exc:
        raise HTTPException(
            status_code=500, detail=f'Thumbnail decryption failed: {exc}'
        )
    # Format follows the stored envelope: images are AVIF since the
    # format switch; videos (ffmpeg) and pre-switch uploads stay JPEG.
    thumbnail_content_type = _thumbnail_content_type(decrypted_data)

    headers = {
        'Content-Type': thumbnail_content_type,
        'Cache-Control': 'private, max-age=3600',
        'Content-Length': str(len(decrypted_data)),
    }
    return Response(
        content=decrypted_data, media_type=thumbnail_content_type, headers=headers
    )


