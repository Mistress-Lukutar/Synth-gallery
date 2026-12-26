'''
File:   media_converter.py
Brief:  Unified media conversion entry point. Classifies content by kind
        (image / video / audio / text), owns the per-kind format catalog
        the download UI renders, and dispatches conversions: images go
        through image_conversion (Pillow/cjxl/djxl), video and audio
        through the ffmpeg wrappers. Upload transcodes and download
        conversions are private uses of this same logic.
Author: Mistress-Lukutar
Date:   2026-12-26
'''
from __future__ import annotations

import tempfile
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path

from . import ffmpeg
from .image_conversion import (
    ConversionSettings,
    ImageConversionError,
    convert_image,
)
from .metadata_embed import EmbeddableMetadata


class ContentKind(str, Enum):
    '''Coarse content class a conversion applies to.'''

    IMAGE = 'image'
    VIDEO = 'video'
    AUDIO = 'audio'
    TEXT = 'text'


def classify_content(
    content_type: str | None, media_type: str | None = None
) -> ContentKind:
    '''Classify stored content into a conversion kind.

    The polymorphic ``item_media.media_type`` wins when present (animated
    WebP is stored as ``video/webp`` with media_type ``video``); otherwise
    the MIME prefix decides. Note content types (text/*, application/json,
    application/yaml, ...) classify as TEXT.
    '''
    if media_type == 'video':
        return ContentKind.VIDEO
    if media_type == 'image':
        return ContentKind.IMAGE
    ct = (content_type or '').lower()
    if ct.startswith('image/'):
        return ContentKind.IMAGE
    if ct.startswith('video/'):
        return ContentKind.VIDEO
    if ct.startswith('audio/'):
        return ContentKind.AUDIO
    return ContentKind.TEXT


class MediaConversionError(Exception):
    '''Raised when media cannot be converted to the requested format.'''


@dataclass(frozen=True)
class ParamSpec:
    '''One user-tunable conversion parameter (UI-agnostic description).

    Attributes:
        name: Wire key echoed back in conversion options.
        label: Human-readable label.
        type: ``'range'`` (numeric slider), ``'bool'`` (checkbox) or
            ``'enum'`` (dropdown of *choices*).
        min: Range lower bound (inclusive).
        max: Range upper bound (inclusive).
        default: Default value.
        choices: ``(value, label)`` pairs for ``'enum'`` params.
    '''

    name: str
    label: str
    type: str
    min: int | None = None
    max: int | None = None
    default: object = None
    choices: tuple[tuple[str, str], ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class FormatOption:
    '''One target format offered for a content kind.

    Attributes:
        format: Wire value (``'original'`` passes bytes through).
        label: Display name in the download modal.
        content_type: MIME of the produced file (``''`` for original).
        extension: File extension including the dot (``''`` for original).
        params: Tunable parameters this format exposes.
    '''

    format: str
    label: str
    content_type: str
    extension: str
    params: tuple[ParamSpec, ...] = ()


_SCALE_CHOICES = (
    ('original', 'Original'),
    ('1080', '1080p'),
    ('720', '720p'),
    ('480', '480p'),
)

_VIDEO_PARAMS = (
    ParamSpec('quality', 'Quality (CRF)', 'range', min=0, max=51, default=23),
    ParamSpec('scale', 'Resolution', 'enum', default='original', choices=_SCALE_CHOICES),
)

_AUDIO_PARAMS = (
    ParamSpec('bitrate', 'Bitrate (kbps)', 'range', min=32, max=320, default=192),
)

#: Per-kind target-format catalog. The download modal renders these as one
#: column per content kind; ``note`` (TEXT) has no conversion, only the
#: original passthrough.
CONVERSION_CATALOG: dict[ContentKind, tuple[FormatOption, ...]] = {
    ContentKind.IMAGE: (
        FormatOption('original', 'Original', '', ''),
        FormatOption(
            'jxl', 'JPEG XL', 'image/jxl', '.jxl',
            (
                ParamSpec('jxl_quality', 'Quality', 'range', min=1, max=100, default=100),
                ParamSpec('jxl_effort', 'Effort', 'range', min=1, max=9, default=7),
            ),
        ),
        FormatOption(
            'jpeg', 'JPEG', 'image/jpeg', '.jpg',
            (ParamSpec('jpeg_quality', 'Quality', 'range', min=1, max=100, default=90),),
        ),
        FormatOption(
            'png', 'PNG', 'image/png', '.png',
            (ParamSpec('png_optimize', 'Optimize', 'bool', default=True),),
        ),
        FormatOption(
            'webp', 'WebP', 'image/webp', '.webp',
            (
                ParamSpec('webp_quality', 'Quality', 'range', min=1, max=100, default=90),
                ParamSpec('webp_lossless', 'Lossless', 'bool', default=False),
            ),
        ),
    ),
    ContentKind.VIDEO: (
        FormatOption('original', 'Original', '', ''),
        FormatOption('mp4', 'MP4 (H.264)', 'video/mp4', '.mp4', _VIDEO_PARAMS),
        FormatOption('webm', 'WebM (VP9)', 'video/webm', '.webm', _VIDEO_PARAMS),
    ),
    ContentKind.AUDIO: (
        FormatOption('original', 'Original', '', ''),
        FormatOption('mp3', 'MP3', 'audio/mpeg', '.mp3', _AUDIO_PARAMS),
        FormatOption('aac', 'AAC (M4A)', 'audio/mp4', '.m4a', _AUDIO_PARAMS),
        FormatOption('opus', 'Opus', 'audio/opus', '.opus', _AUDIO_PARAMS),
        FormatOption('wav', 'WAV', 'audio/wav', '.wav'),
        FormatOption('flac', 'FLAC', 'audio/flac', '.flac'),
    ),
    ContentKind.TEXT: (
        FormatOption('original', 'Original', '', ''),
    ),
}

def format_option(kind: ContentKind, fmt: str) -> FormatOption | None:
    '''Return the catalog entry for a (kind, format) pair, or None.'''
    for option in CONVERSION_CATALOG.get(kind, ()):
        if option.format == fmt:
            return option
    return None


def catalog_payload() -> dict[str, list[dict]]:
    '''Serialize the catalog for the download modal (JSON-safe dicts).'''
    kind_keys = {
        ContentKind.IMAGE: 'image',
        ContentKind.VIDEO: 'video',
        ContentKind.AUDIO: 'audio',
        ContentKind.TEXT: 'note',
    }
    payload: dict[str, list[dict]] = {}
    for kind, key in kind_keys.items():
        payload[key] = [
            {
                'format': option.format,
                'label': option.label,
                'content_type': option.content_type,
                'extension': option.extension,
                'params': [
                    {
                        'name': p.name,
                        'label': p.label,
                        'type': p.type,
                        'min': p.min,
                        'max': p.max,
                        'default': p.default,
                        'choices': [list(c) for c in p.choices],
                    }
                    for p in option.params
                ],
            }
            for option in CONVERSION_CATALOG[kind]
        ]
    return payload


@dataclass
class ConvertedMedia:
    '''Result of a conversion: plaintext bytes plus serving metadata.'''

    data: bytes
    content_type: str
    extension: str


def convert_image_bytes(
    data: bytes,
    source_content_type: str,
    settings: ConversionSettings,
    metadata: EmbeddableMetadata | None = None,
) -> ConvertedMedia:
    '''Convert image bytes; the single image entry of the converter.

    Delegates to :func:`image_conversion.convert_image` and normalizes the
    failure type so callers only ever catch :class:`MediaConversionError`.
    '''
    try:
        converted, content_type, extension = convert_image(
            data, source_content_type, settings, metadata
        )
    except ImageConversionError as exc:
        raise MediaConversionError(str(exc)) from exc
    return ConvertedMedia(converted, content_type, extension)


def _scale_height(scale: object) -> int | None:
    '''Map an enum scale value to a target height in px (None = original).'''
    if scale in (None, '', 'original'):
        return None
    try:
        return int(scale)
    except (TypeError, ValueError):
        return None


def convert_media_file(
    kind: ContentKind,
    in_path: Path,
    out_path: Path,
    target: str,
    quality: int = 23,
    scale: object = 'original',
    bitrate_kbps: int = 192,
) -> FormatOption:
    '''Convert a video/audio file in place-of-temp via ffmpeg.

    File-based entry for large media (batch download): the bytes never
    need to fit in memory. Image and text kinds are not file-convertible.

    Args:
        kind: VIDEO or AUDIO.
        in_path: Decrypted source file.
        out_path: Destination path (suffix decides nothing; the returned
            FormatOption carries the canonical extension).
        target: Target format ('mp4'/'webm' for video, audio codec for
            audio). 'original' raises.
        quality: CRF for video targets.
        scale: Video resolution ('original'/'1080'/'720'/'480').
        bitrate_kbps: Audio bitrate for lossy audio targets.

    Returns:
        The FormatOption describing the produced file.

    Raises:
        MediaConversionError: wrong kind, unknown target, or ffmpeg
            failure.
    '''
    if kind not in (ContentKind.VIDEO, ContentKind.AUDIO):
        raise MediaConversionError(f'{kind.value} media has no file conversion')
    option = format_option(kind, target)
    if option is None or target == 'original':
        raise MediaConversionError(f'Unsupported target format: {target!r}')

    if kind == ContentKind.VIDEO:
        ok = ffmpeg.transcode_video(
            in_path, out_path, fmt=target, crf=quality,
            scale_height=_scale_height(scale),
        )
    else:
        codec = 'aac' if target == 'aac' else target
        ok = ffmpeg.transcode_audio(
            in_path, out_path, codec=codec, bitrate_kbps=bitrate_kbps
        )
    if not ok:
        raise MediaConversionError(
            f'{kind.value} conversion to {target!r} failed'
        )
    return option


def convert_media_bytes(
    data: bytes,
    kind: ContentKind,
    source_content_type: str,
    target: str,
    settings: ConversionSettings | None = None,
    metadata: EmbeddableMetadata | None = None,
    quality: int = 23,
    scale: object = 'original',
    bitrate_kbps: int = 192,
) -> ConvertedMedia:
    '''Unified in-memory conversion entry (images, video, audio, text).

    Text passes through unchanged. Video/audio are spooled to temp files
    for ffmpeg; callers holding large media should prefer
    :func:`convert_media_file` to keep memory bounded.
    '''
    if kind == ContentKind.TEXT:
        return ConvertedMedia(data, source_content_type or 'application/octet-stream', '')
    if kind == ContentKind.IMAGE:
        return convert_image_bytes(
            data, source_content_type,
            settings or ConversionSettings(format=target), metadata,
        )

    option = format_option(kind, target)
    if option is None or target == 'original':
        raise MediaConversionError(f'Unsupported target format: {target!r}')
    suffix = option.extension
    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / f'input{suffix}'
        out_path = Path(tmp) / f'output{suffix}'
        in_path.write_bytes(data)
        try:
            convert_media_file(
                kind, in_path, out_path, target,
                quality=quality, scale=scale, bitrate_kbps=bitrate_kbps,
            )
        except MediaConversionError:
            raise
        except OSError as exc:  # temp spool failure
            raise MediaConversionError(str(exc)) from exc
        return ConvertedMedia(out_path.read_bytes(), option.content_type, option.extension)