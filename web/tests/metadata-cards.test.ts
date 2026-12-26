/**
 * Contracts of the metadata-card helpers (legacy gallery-tags.js view mode):
 * display formatting, drag payload/filename and the clipboard helpers.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  copyText,
  formatMetadataValue,
  metadataDragFileName,
  removeMetadataChunk,
  upsertMetadataChunk,
  writeMetadataDragData,
} from '../src/lib/metadataCards'

/** Hand-rolled DataTransfer stand-in (jsdom has no DataTransfer). */
function makeDataTransfer(options: { items?: { add?: ReturnType<typeof vi.fn> } } = {}) {
  const store: Record<string, string> = {}
  const transfer = {
    setData: vi.fn((type: string, value: string) => {
      store[type] = value
    }),
    getData: (type: string) => store[type] ?? '',
    effectAllowed: '',
    items: options.items,
  }
  return { transfer, store }
}

describe('formatMetadataValue', () => {
  test('collapses whitespace runs and trims', () => {
    expect(formatMetadataValue('  a\tb\nc   d  ')).toBe('a b c d')
    expect(formatMetadataValue('\n\nlead\n')).toBe('lead')
  })

  test('runs numbers and objects through String()', () => {
    expect(formatMetadataValue(42)).toBe('42')
    expect(formatMetadataValue({ a: 1 })).toBe('[object Object]')
    expect(formatMetadataValue(null)).toBe('null')
  })

  test('returns a compact JSON string unchanged', () => {
    const json = '{"a":1,"b":[2,3]}'
    expect(formatMetadataValue(json)).toBe(json)
  })
})

describe('metadataDragFileName', () => {
  test('keeps [A-Za-z0-9_-] and replaces everything else with _', () => {
    expect(metadataDragFileName('camera make')).toBe('camera_make.json')
    expect(metadataDragFileName('a.b/c:d')).toBe('a_b_c_d.json')
    expect(metadataDragFileName('ok-name_1')).toBe('ok-name_1.json')
  })

  test('truncates the safe part to 64 characters', () => {
    expect(metadataDragFileName('x'.repeat(100))).toBe(`${'x'.repeat(64)}.json`)
  })

  test('an empty key falls back to metadata.json', () => {
    expect(metadataDragFileName('')).toBe('metadata.json')
  })

  test('a fully-invalid key maps to underscores (replace runs before the fallback)', () => {
    expect(metadataDragFileName('!!!')).toBe('___.json')
  })
})

describe('writeMetadataDragData', () => {
  test('writes text/plain and escaped text/html, effectAllowed = copy', () => {
    const { transfer, store } = makeDataTransfer()
    writeMetadataDragData(
      transfer as unknown as DataTransfer,
      'user_comment',
      `A <b>"quoted" & 'single'</b>`,
    )
    expect(store['text/plain']).toBe(`A <b>"quoted" & 'single'</b>`)
    expect(store['text/html']).toBe('<pre>A &lt;b&gt;&quot;quoted&quot; &amp; &#039;single&#039;&lt;/b&gt;</pre>')
    expect((transfer as unknown as { effectAllowed: string }).effectAllowed).toBe('copy')
  })

  test('adds a File with the right name and type when items.add exists', () => {
    const add = vi.fn()
    const { transfer } = makeDataTransfer({ items: { add } })
    writeMetadataDragData(transfer as unknown as DataTransfer, 'my key', 'value')
    expect(add).toHaveBeenCalledTimes(1)
    const file = add.mock.calls[0][0] as File
    expect(file.name).toBe('my_key.json')
    expect(file.type).toBe('application/json')
  })

  test('does not throw when items is undefined', () => {
    const { transfer, store } = makeDataTransfer({ items: undefined })
    expect(() =>
      writeMetadataDragData(transfer as unknown as DataTransfer, 'k', 'v'),
    ).not.toThrow()
    expect(store['text/plain']).toBe('v')
  })

  test('does not throw when items.add throws; text payload stays intact', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const add = vi.fn(() => {
      throw new Error('nope')
    })
    const { transfer, store } = makeDataTransfer({ items: { add } })
    expect(() =>
      writeMetadataDragData(transfer as unknown as DataTransfer, 'k', 'v'),
    ).not.toThrow()
    expect(store['text/plain']).toBe('v')
    expect(store['text/html']).toBe('<pre>v</pre>')
    warn.mockRestore()
  })
})

describe('upsertMetadataChunk', () => {
  test('adds a new key when originalKey is null', () => {
    const input = { a: '1' }
    expect(upsertMetadataChunk(input, null, 'b', '2')).toEqual({ a: '1', b: '2' })
  })

  test('edits a value in place when the key stays the same', () => {
    const input = { a: '1', b: '2' }
    expect(upsertMetadataChunk(input, 'a', 'a', '9')).toEqual({ a: '9', b: '2' })
  })

  test('renames: the old key is gone, the new key is set', () => {
    const input = { a: '1', b: '2' }
    expect(upsertMetadataChunk(input, 'a', 'c', '3')).toEqual({ b: '2', c: '3' })
  })

  test('renaming onto an existing key overwrites it (legacy parity)', () => {
    const input = { a: '1', b: '2' }
    expect(upsertMetadataChunk(input, 'a', 'b', '3')).toEqual({ b: '3' })
  })

  test('originalKey = null never deletes anything', () => {
    const input = { a: '1', b: '2' }
    expect(upsertMetadataChunk(input, null, 'a', '9')).toEqual({ a: '9', b: '2' })
  })

  test('the input object is never mutated', () => {
    const input = { a: '1' }
    upsertMetadataChunk(input, 'a', 'b', '2')
    upsertMetadataChunk(input, null, 'c', '3')
    expect(input).toEqual({ a: '1' })
  })
})

describe('removeMetadataChunk', () => {
  test('removes only that key', () => {
    const input = { a: '1', b: '2', c: '3' }
    expect(removeMetadataChunk(input, 'b')).toEqual({ a: '1', c: '3' })
  })

  test('leaves the input untouched', () => {
    const input = { a: '1' }
    removeMetadataChunk(input, 'a')
    expect(input).toEqual({ a: '1' })
  })
})

describe('copyText', () => {
  const originalExecCommand = document.execCommand

  afterEach(() => {
    document.execCommand = originalExecCommand
    Reflect.deleteProperty(navigator, 'clipboard')
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true })
  })

  function useClipboardApi(): ReturnType<typeof vi.fn> {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    return writeText
  }

  test('returns true when the Clipboard API resolves', async () => {
    const writeText = useClipboardApi()
    await expect(copyText('hello')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('hello')
  })

  test('falls back to textarea + execCommand when the Clipboard API is missing', async () => {
    const exec = vi.fn().mockReturnValue(true)
    document.execCommand = exec
    const removeChild = vi.spyOn(document.body, 'removeChild')
    await expect(copyText('fallback text')).resolves.toBe(true)
    expect(exec).toHaveBeenCalledWith('copy')
    expect(removeChild).toHaveBeenCalled()
    expect(document.querySelector('textarea')).toBeNull()
    removeChild.mockRestore()
  })

  test('returns false when the fallback throws; the textarea is still removed', async () => {
    document.execCommand = vi.fn(() => {
      throw new Error('nope')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(copyText('x')).resolves.toBe(false)
    expect(document.querySelector('textarea')).toBeNull()
    warn.mockRestore()
  })
})