/**
 * downloadConversion — pure logic behind the download modal's conversion
 * columns. The server's /api/items/download-kinds endpoint returns the
 * selection's kind counts plus the per-kind format catalog (mirroring
 * `media_converter.CONVERSION_CATALOG`); the modal draws one column per
 * present kind and this module turns the column states into the
 * batch-download options payload.
 */
import type {
  AudioDownloadOptions,
  DownloadOptions,
  ImageDownloadOptions,
  VideoDownloadOptions,
} from '../api/endpoints/uploads'

export type ContentKind = 'image' | 'video' | 'audio' | 'note'

/** Column order in the modal (matches the server catalog order). */
export const KIND_ORDER: ContentKind[] = ['image', 'video', 'audio', 'note']

export const KIND_LABELS: Record<ContentKind, string> = {
  image: 'Images',
  video: 'Videos',
  audio: 'Audio',
  note: 'Notes',
}

export type ParamValue = number | boolean | string

/** One tunable conversion parameter (server catalog ParamSpec). */
export interface ParamSpec {
  name: string
  label: string
  type: 'range' | 'bool' | 'enum'
  min?: number | null
  max?: number | null
  default: ParamValue
  choices?: Array<[string, string]>
}

/** One target format offered for a content kind. */
export interface FormatOption {
  format: string
  label: string
  content_type: string
  extension: string
  params: ParamSpec[]
}

/** Response shape of POST /api/items/download-kinds. */
export interface DownloadPlan {
  kinds: Record<string, number>
  formats: Record<string, FormatOption[]>
}

/** Per-column modal state: chosen format + current param values. */
export interface ColumnState {
  format: string
  params: Record<string, ParamValue>
}

/** Kinds present in the selection, in display order. */
export function activeKinds(plan: DownloadPlan): ContentKind[] {
  return KIND_ORDER.filter((kind) => (plan.kinds[kind] ?? 0) > 0)
}

/** Format options of a kind (empty when the catalog lacks it). */
export function formatsFor(plan: DownloadPlan, kind: ContentKind): FormatOption[] {
  return plan.formats[kind] ?? []
}

/** Default param values of a format option (keyed by wire name). */
export function defaultParams(option: FormatOption | undefined): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {}
  for (const param of option?.params ?? []) out[param.name] = param.default
  return out
}

/** Fresh column state: original passthrough, no params yet. */
export function initialColumn(): ColumnState {
  return { format: 'original', params: {} }
}

/** Column state for a format change: defaults of the newly chosen option. */
export function columnForFormat(
  plan: DownloadPlan,
  kind: ContentKind,
  format: string,
): ColumnState {
  const option = formatsFor(plan, kind).find((f) => f.format === format)
  return { format, params: defaultParams(option) }
}

/**
 * Build the batch-download options payload from the column states.
 * Only kinds present in the selection are sent; param names already
 * match the wire keys, so defaults merge straight through.
 */
export function buildDownloadPayload(
  plan: DownloadPlan,
  columns: Record<string, ColumnState>,
  embedMetadata: boolean,
): DownloadOptions {
  const payload: DownloadOptions = { image: { format: 'original' } }
  for (const kind of activeKinds(plan)) {
    const column = columns[kind]
    if (!column) continue
    if (kind === 'image') {
      payload.image = {
        ...(column.params as Partial<ImageDownloadOptions>),
        format: column.format as ImageDownloadOptions['format'],
      }
    } else if (kind === 'video') {
      payload.video = {
        ...(column.params as Partial<VideoDownloadOptions>),
        format: column.format as VideoDownloadOptions['format'],
      }
    } else if (kind === 'audio') {
      payload.audio = {
        ...(column.params as Partial<AudioDownloadOptions>),
        format: column.format as AudioDownloadOptions['format'],
      }
    }
  }
  payload.embed_metadata = embedMetadata
  return payload
}