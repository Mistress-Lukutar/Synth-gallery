/**
 * downloadConversion — kind filtering, catalog defaults and the
 * batch-download options payload built from the modal's column states.
 */
import { describe, expect, it } from 'vitest'
import {
  activeKinds,
  buildDownloadPayload,
  columnForFormat,
  defaultParams,
  formatsFor,
  initialColumn,
  type DownloadPlan,
} from '../src/lib/downloadConversion'

function plan(kinds: Record<string, number>): DownloadPlan {
  return {
    kinds,
    formats: {
      image: [
        { format: 'original', label: 'Original', content_type: '', extension: '', params: [] },
        {
          format: 'jpeg', label: 'JPEG', content_type: 'image/jpeg', extension: '.jpg',
          params: [{ name: 'jpeg_quality', label: 'Quality', type: 'range', min: 1, max: 100, default: 90 }],
        },
        {
          format: 'jxl', label: 'JPEG XL', content_type: 'image/jxl', extension: '.jxl',
          params: [
            { name: 'jxl_quality', label: 'Quality', type: 'range', min: 1, max: 100, default: 100 },
            { name: 'jxl_effort', label: 'Effort', type: 'range', min: 1, max: 9, default: 7 },
          ],
        },
      ],
      video: [
        { format: 'original', label: 'Original', content_type: '', extension: '', params: [] },
        {
          format: 'mp4', label: 'MP4', content_type: 'video/mp4', extension: '.mp4',
          params: [
            { name: 'quality', label: 'Quality', type: 'range', min: 0, max: 51, default: 23 },
            {
              name: 'scale', label: 'Resolution', type: 'enum', default: 'original',
              choices: [['original', 'Original'], ['720', '720p']],
            },
          ],
        },
      ],
      audio: [
        { format: 'original', label: 'Original', content_type: '', extension: '', params: [] },
      ],
      note: [
        { format: 'original', label: 'Original', content_type: '', extension: '', params: [] },
      ],
    },
  }
}

describe('activeKinds', () => {
  it('returns present kinds in display order', () => {
    const p = plan({ image: 2, video: 0, audio: 1, note: 3 })
    expect(activeKinds(p)).toEqual(['image', 'audio', 'note'])
  })

  it('returns nothing for an empty selection', () => {
    expect(activeKinds(plan({ image: 0, video: 0, audio: 0, note: 0 }))).toEqual([])
  })
})

describe('formatsFor / defaultParams / columnForFormat', () => {
  it('lists formats per kind (catalog is kind-bound, not count-bound)', () => {
    const p = plan({ image: 1, video: 0, audio: 0, note: 0 })
    expect(formatsFor(p, 'image').map((f) => f.format)).toEqual(['original', 'jpeg', 'jxl'])
    expect(formatsFor(p, 'video').map((f) => f.format)).toEqual(['original', 'mp4'])
  })

  it('defaults come from the param specs', () => {
    const p = plan({ image: 1, video: 0, audio: 0, note: 0 })
    const jxl = formatsFor(p, 'image').find((f) => f.format === 'jxl')!
    expect(defaultParams(jxl)).toEqual({ jxl_quality: 100, jxl_effort: 7 })
    expect(defaultParams(undefined)).toEqual({})
  })

  it('columnForFormat resets params to the new format defaults', () => {
    const p = plan({ image: 1, video: 0, audio: 0, note: 0 })
    const column = columnForFormat(p, 'image', 'jpeg')
    expect(column).toEqual({ format: 'jpeg', params: { jpeg_quality: 90 } })
  })

  it('initialColumn is the original passthrough', () => {
    expect(initialColumn()).toEqual({ format: 'original', params: {} })
  })
})

describe('buildDownloadPayload', () => {
  it('sends only present kinds with merged param defaults', () => {
    const p = plan({ image: 1, video: 1, audio: 0, note: 1 })
    const columns = {
      image: { format: 'jpeg', params: { jpeg_quality: 80 } },
      video: { format: 'original', params: {} },
      note: initialColumn(),
    }
    expect(buildDownloadPayload(p, columns, true)).toEqual({
      image: { format: 'jpeg', jpeg_quality: 80 },
      video: { format: 'original' },
      embed_metadata: true,
    })
  })

  it('image-only selection omits video/audio keys', () => {
    const p = plan({ image: 2, video: 0, audio: 0, note: 0 })
    const payload = buildDownloadPayload(p, { image: initialColumn() }, false)
    expect(payload).toEqual({
      image: { format: 'original' },
      embed_metadata: false,
    })
    expect('video' in payload).toBe(false)
    expect('audio' in payload).toBe(false)
  })

  it('video params travel with the column state', () => {
    const p = plan({ image: 0, video: 2, audio: 0, note: 0 })
    const columns = {
      video: { format: 'mp4', params: { quality: 28, scale: '720' } },
    }
    const payload = buildDownloadPayload(p, columns, true)
    expect(payload.video).toEqual({ format: 'mp4', quality: 28, scale: '720' })
  })
})