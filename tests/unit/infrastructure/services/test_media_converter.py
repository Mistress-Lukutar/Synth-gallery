'''
File:   test_media_converter.py
Brief:  Unit tests for the unified media converter: classification,
        catalog, image delegation and ffmpeg video/audio dispatch.
Author: Mistress-Lukutar
Date:   2026-12-26
'''
from pathlib import Path

import pytest

from app.infrastructure.services import ffmpeg as ffmpeg_module
from app.infrastructure.services import media_converter as mc
from app.infrastructure.services.image_conversion import ConversionSettings


class TestClassifyContent:
    def test_media_type_wins(self):
        # Animated WebP is stored as video/webp with media_type video.
        assert mc.classify_content('video/webp', 'video') is mc.ContentKind.VIDEO
        assert mc.classify_content('image/png', 'image') is mc.ContentKind.IMAGE

    def test_mime_prefixes(self):
        assert mc.classify_content('image/jpeg') is mc.ContentKind.IMAGE
        assert mc.classify_content('video/mp4') is mc.ContentKind.VIDEO
        assert mc.classify_content('audio/mpeg') is mc.ContentKind.AUDIO
        assert mc.classify_content('text/markdown') is mc.ContentKind.TEXT
        assert mc.classify_content('application/json') is mc.ContentKind.TEXT

    def test_missing_content_type_is_text(self):
        assert mc.classify_content(None) is mc.ContentKind.TEXT
        assert mc.classify_content('') is mc.ContentKind.TEXT


class TestCatalog:
    def test_every_kind_has_options(self):
        for kind in mc.ContentKind:
            assert mc.CONVERSION_CATALOG[kind], kind

    def test_note_only_original(self):
        formats = [o.format for o in mc.CONVERSION_CATALOG[mc.ContentKind.TEXT]]
        assert formats == ['original']

    def test_format_option_lookup(self):
        option = mc.format_option(mc.ContentKind.VIDEO, 'mp4')
        assert option is not None
        assert option.content_type == 'video/mp4'
        assert option.extension == '.mp4'
        assert mc.format_option(mc.ContentKind.VIDEO, 'avi') is None

    def test_catalog_payload_shape(self):
        payload = mc.catalog_payload()
        assert set(payload) == {'image', 'video', 'audio', 'note'}
        image_jxl = next(f for f in payload['image'] if f['format'] == 'jxl')
        param_names = [p['name'] for p in image_jxl['params']]
        assert param_names == ['jxl_quality', 'jxl_effort']
        video_mp4 = next(f for f in payload['video'] if f['format'] == 'mp4')
        scale = next(p for p in video_mp4['params'] if p['name'] == 'scale')
        assert scale['type'] == 'enum'
        assert [c[0] for c in scale['choices']] == ['original', '1080', '720', '480']


class TestConvertImageBytes:
    def test_delegates_and_wraps_errors(self, monkeypatch):
        import app.infrastructure.services.media_converter as module

        def fake_convert(data, source_ct, settings, metadata=None):
            return b'out', 'image/png', '.png'

        monkeypatch.setattr(module, 'convert_image', fake_convert)
        result = mc.convert_image_bytes(
            b'in', 'image/jpeg', ConversionSettings(format='png')
        )
        assert result.data == b'out'
        assert result.content_type == 'image/png'
        assert result.extension == '.png'

    def test_error_normalized(self, monkeypatch):
        import app.infrastructure.services.media_converter as module
        from app.infrastructure.services.image_conversion import (
            ImageConversionError,
        )

        def fake_convert(*args, **kwargs):
            raise ImageConversionError('boom')

        monkeypatch.setattr(module, 'convert_image', fake_convert)
        with pytest.raises(mc.MediaConversionError):
            mc.convert_image_bytes(b'in', 'image/jpeg', ConversionSettings())


class TestConvertMediaFile:
    def test_wrong_kind_rejected(self, tmp_path):
        with pytest.raises(mc.MediaConversionError):
            mc.convert_media_file(
                mc.ContentKind.IMAGE,
                tmp_path / 'a', tmp_path / 'b', 'jpeg',
            )

    def test_original_target_rejected(self, tmp_path):
        with pytest.raises(mc.MediaConversionError):
            mc.convert_media_file(
                mc.ContentKind.VIDEO,
                tmp_path / 'a', tmp_path / 'b', 'original',
            )

    def test_unknown_target_rejected(self, tmp_path):
        with pytest.raises(mc.MediaConversionError):
            mc.convert_media_file(
                mc.ContentKind.AUDIO,
                tmp_path / 'a', tmp_path / 'b', 'wma',
            )

    def test_video_success(self, tmp_path, monkeypatch):
        out = tmp_path / 'out.mp4'

        def fake_transcode(in_path, out_path, fmt='mp4', crf=23,
                           scale_height=None, timeout=3600):
            assert fmt == 'mp4'
            assert crf == 28
            assert scale_height == 720
            out_path.write_bytes(b'mp4')
            return True

        monkeypatch.setattr(ffmpeg_module, 'transcode_video', fake_transcode)
        option = mc.convert_media_file(
            mc.ContentKind.VIDEO, tmp_path / 'in.mkv', out, 'mp4',
            quality=28, scale='720',
        )
        assert option.extension == '.mp4'
        assert out.read_bytes() == b'mp4'

    def test_audio_maps_aac_codec(self, tmp_path, monkeypatch):
        seen = {}

        def fake_transcode(in_path, out_path, codec='mp3', bitrate_kbps=192,
                           timeout=1800):
            seen['codec'] = codec
            seen['bitrate'] = bitrate_kbps
            out_path.write_bytes(b'audio')
            return True

        monkeypatch.setattr(ffmpeg_module, 'transcode_audio', fake_transcode)
        option = mc.convert_media_file(
            mc.ContentKind.AUDIO, tmp_path / 'in.wav', tmp_path / 'out.m4a',
            'aac', bitrate_kbps=256,
        )
        assert seen == {'codec': 'aac', 'bitrate': 256}
        assert option.content_type == 'audio/mp4'

    def test_ffmpeg_failure_raises(self, tmp_path, monkeypatch):
        monkeypatch.setattr(
            ffmpeg_module, 'transcode_video',
            lambda *a, **k: False,
        )
        with pytest.raises(mc.MediaConversionError):
            mc.convert_media_file(
                mc.ContentKind.VIDEO, tmp_path / 'in', tmp_path / 'out', 'webm',
            )


class TestConvertMediaBytes:
    def test_text_passthrough(self):
        result = mc.convert_media_bytes(
            b'hello', mc.ContentKind.TEXT, 'text/markdown', 'original'
        )
        assert result.data == b'hello'
        assert result.extension == ''

    def test_video_roundtrip_via_temp(self, monkeypatch):
        def fake_transcode(in_path, out_path, fmt='mp4', crf=23,
                           scale_height=None, timeout=3600):
            assert in_path.read_bytes() == b'vid'
            out_path.write_bytes(b'out')
            return True

        monkeypatch.setattr(ffmpeg_module, 'transcode_video', fake_transcode)
        result = mc.convert_media_bytes(
            b'vid', mc.ContentKind.VIDEO, 'video/mp4', 'mp4'
        )
        assert result.data == b'out'
        assert result.content_type == 'video/mp4'
        assert result.extension == '.mp4'

    def test_original_target_rejected(self):
        with pytest.raises(mc.MediaConversionError):
            mc.convert_media_bytes(
                b'vid', mc.ContentKind.VIDEO, 'video/mp4', 'original'
            )


class TestFfmpegCommandConstruction:
    '''The subprocess argv carries the requested codec/CRF/scale.'''

    @pytest.fixture
    def capture_run(self, monkeypatch):
        calls = []
        monkeypatch.setattr(
            ffmpeg_module, '_get_ffmpeg_binary', lambda name: Path('ffmpeg')
        )

        def fake_run(binary, args, timeout=30):
            calls.append(args)

            class Result:
                returncode = 0
                stderr = ''

            # Produce the output file so the success check passes.
            Path(args[-1]).write_bytes(b'x')
            return Result()

        monkeypatch.setattr(ffmpeg_module, '_run_tool', fake_run)
        return calls

    def test_mp4_args(self, tmp_path, capture_run):
        ok = ffmpeg_module.transcode_video(
            tmp_path / 'in.mkv', tmp_path / 'out.mp4',
            fmt='mp4', crf=28, scale_height=720,
        )
        assert ok
        args = capture_run[0]
        assert '-c:v' in args and 'libx264' in args
        assert args[args.index('-crf') + 1] == '28'
        assert args[args.index('-vf') + 1] == 'scale=-2:720'
        assert '-movflags' in args

    def test_webm_args(self, tmp_path, capture_run):
        ok = ffmpeg_module.transcode_video(
            tmp_path / 'in.mp4', tmp_path / 'out.webm',
            fmt='webm', crf=30,
        )
        assert ok
        args = capture_run[0]
        assert 'libvpx-vp9' in args
        assert 'libopus' in args
        assert '-vf' not in args  # no scale requested

    def test_audio_args(self, tmp_path, capture_run):
        ok = ffmpeg_module.transcode_audio(
            tmp_path / 'in.wav', tmp_path / 'out.mp3',
            codec='mp3', bitrate_kbps=192,
        )
        assert ok
        args = capture_run[0]
        assert 'libmp3lame' in args
        assert args[args.index('-b:a') + 1] == '192k'
        assert '-vn' in args

    def test_unknown_audio_codec_fails(self, tmp_path, capture_run):
        assert not ffmpeg_module.transcode_audio(
            tmp_path / 'in', tmp_path / 'out', codec='wma'
        )