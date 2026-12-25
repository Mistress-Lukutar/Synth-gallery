'''
File:   media.py
Brief:  Image processing helpers (thumbnail generation via ffmpeg, dimensions).
        Video handling is delegated to :mod:`app.infrastructure.services.ffmpeg`.
Author: Mistress-Lukutar
Date:   2026-12-25
'''
from __future__ import annotations

import subprocess
import tempfile
from io import BytesIO
from pathlib import Path
from typing import Optional, Tuple

from PIL import Image

from ...config import ALLOWED_VIDEO_TYPES
from .ffmpeg import _get_ffmpeg_binary
from .jxl import get_jxl_dimensions


def get_media_type(content_type: str) -> str:
    '''Return ``"video"`` or ``"image"`` based on a MIME content type.'''
    if content_type in ALLOWED_VIDEO_TYPES:
        return 'video'
    return 'image'


# ffmpeg still-image AVIF encoders, best first (svt-av1 is ~3x faster than
# libaom at equal size; libaom is the fallback for builds without svt).
_THUMB_ENCODERS: Tuple[Tuple[str, Tuple[str, ...]], ...] = (
    ('libsvtav1', ('-crf', '36', '-preset', '8')),
    ('libaom-av1', ('-crf', '30',)),
)
_thumb_encoder: Optional[str] = None


def create_thumbnail_file(
    source_path: Path,
    size: int = 400,
) -> Tuple[bytes, int, int]:
    '''Create an AVIF thumbnail via ffmpeg (child process, GIL-free).

    Runs ffmpeg as a subprocess so thumbnail generation scales across cores
    in worker threads and never blocks the event loop. Aspect ratio is kept
    (the result fits inside size×size), animated sources contribute their
    first frame and EXIF orientation is applied by ffmpeg's autorotate.

    Returns:
        Tuple of (avif_bytes, width, height); raises on failure so callers
        can treat thumbnails as best-effort.
    '''
    global _thumb_encoder
    binary = _get_ffmpeg_binary('ffmpeg')
    if binary is None:
        raise RuntimeError('ffmpeg is not available for thumbnail generation')

    encoders = (
        ((_thumb_encoder, ()),) if _thumb_encoder else _THUMB_ENCODERS
    )
    last_error = ''
    for encoder, extra in encoders:
        with tempfile.NamedTemporaryFile(suffix='.avif', delete=False) as tmp:
            out_path = Path(tmp.name)
        proc = subprocess.run(
            [str(binary), '-hide_banner', '-loglevel', 'error', '-y',
             '-i', str(source_path),
             '-vf', f'scale={size}:{size}:force_original_aspect_ratio=decrease:flags=lanczos',
             '-frames:v', '1', '-an', '-pix_fmt', 'yuv420p',
             '-f', 'avif', '-c:v', encoder, *extra, str(out_path)],
            capture_output=True, text=True, encoding='utf-8',
            errors='ignore', timeout=120,
        )
        if proc.returncode != 0:
            out_path.unlink(missing_ok=True)
            last_error = (proc.stderr or '')[-400:]
            if 'Unknown encoder' in last_error:
                continue  # try the next encoder
            raise RuntimeError(f'ffmpeg thumbnail failed: {last_error}')
        data = out_path.read_bytes()
        out_path.unlink(missing_ok=True)
        _thumb_encoder = encoder
        dims = get_image_dimensions(data)
        return data, (dims[0] if dims else size), (dims[1] if dims else size)
    raise RuntimeError(f'ffmpeg thumbnail failed: {last_error}')


def get_image_dimensions(image_data: bytes) -> Optional[Tuple[int, int]]:
    '''Return (width, height) for an image, or None on failure.'''
    try:
        with Image.open(BytesIO(image_data)) as img:
            return img.size
    except Exception:
        pass

    try:
        return get_jxl_dimensions(image_data)
    except Exception:
        return None