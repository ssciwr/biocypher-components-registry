import Papa from 'papaparse'
import type { DatasetDraft } from './types'
import { creatorToApiValue, datasetAttributionError, optionalValue } from './utils'
import { includedSourceEntries } from './datasetSourceSelection'
import { inspectTextInWorker } from './inspectTabularText'

const MAX_FILES = 1_000
const MAX_ARTIFACT_BYTES = 1 * 1024 * 1024
const MAX_SESSION_ARTIFACT_BYTES = 50 * 1024 * 1024

type DelimitedFormat = 'csv' | 'tsv'
type LogicalFormat = DelimitedFormat | 'xls' | 'xlsx' | 'xlsm'
type Compression = 'gzip' | undefined
type InventoryEntry = {
  entry_id: string
  relative_path: string
  original_size: number
  logical_format: LogicalFormat
  compression?: 'gzip'
  artifact_mode: 'complete' | 'sample'
  strategy: string
  artifact_size: number
  content_url?: string
  worksheet_interpretations?: import('./workbookUpload').WorksheetInterpretation[]
}
type PreparedEntry = {
  artifact: Blob
  entry: InventoryEntry
  file: File
  originalSha256: string
}
type SessionResponse = { kind: 'session'; session_id: string; token: string }
type SessionStatus = {
  status: string
  next_poll_ms: number
  result?: DatasetUploadResult
  error?: string
}
export type DatasetUploadResult = {
  metadata: Record<string, unknown>
  warnings: string[]
}

export type DatasetCapacityWait = {
  retryAfterSeconds: number
  attempt: number
  isRetrying: boolean
  retryNow: () => void
  cancel: () => void
}

type DatasetUploadOptions = {
  onCapacityWait?: (wait: DatasetCapacityWait | null) => void
}

class DatasetCapacityError extends Error {
  readonly retryAfterSeconds: number

  constructor(retryAfterSeconds: number) {
    super('Generation capacity is currently full.')
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export class DatasetCapacityCancelledError extends Error {}

export async function generateDatasetFromSelection(
  dataset: DatasetDraft,
  options: DatasetUploadOptions = {},
): Promise<DatasetUploadResult> {
  const selection = dataset.sourceSelection
  if (!selection) throw new Error('Select a source dataset file or folder first.')
  const includedEntries = includedSourceEntries(selection)
  if (!includedEntries.length) throw new Error('Select at least one source file to include.')
  const attributionError = datasetAttributionError(dataset)
  if (attributionError) throw new Error(attributionError)
  if (includedEntries.length > MAX_FILES) {
    throw new Error(`A folder may contain at most ${MAX_FILES} files.`)
  }

  const plans: PreparedEntry[] = []
  for (const [index, source] of includedEntries.entries()) {
    let format = source.txtInspection?.format
    if (source.relativePath.toLowerCase().endsWith('.txt')) {
      const inspection = source.txtInspection ?? await inspectTextInWorker(source.file, source.txtOverride)
      if (!inspection.format || inspection.error) throw new Error(`${source.relativePath}: ${inspection.error ?? 'Choose the separator.'}`)
      format = inspection.format
    }
    if (/\.(xlsx|xlsm|xls)$/i.test(source.relativePath) && !source.workbookInspection?.complete) {
      throw new Error(`${source.relativePath}: review every workbook sheet before adding the dataset.`)
    }
    const plan = planEntry(source.file, source.relativePath, index, selection.kind, format)
    if (source.worksheetInterpretations?.length) plan.entry.worksheet_interpretations = source.worksheetInterpretations
    plans.push(plan)
  }
  assertSafeInventory(plans.map((plan) => plan.entry))
  // Finish all local work before consuming scarce server admission capacity.
  // Prepared artifacts remain only in browser memory until the session exists.
  const preparedEntries = await prepareEntries(plans)
  const admissionRequest: RequestInit = {
    method: 'POST',
    body: JSON.stringify({
      source_kind: selection.kind,
      source_name: selection.name,
      entries: preparedEntries.map((prepared) => prepared.entry),
      generation: {
        generator: 'auto',
        validate: true,
        name: optionalValue(dataset.name),
        description: optionalValue(dataset.description),
        url: optionalValue(dataset.url),
        license: optionalValue(dataset.license),
        citation: optionalValue(dataset.citation),
        dataset_version: optionalValue(dataset.datasetVersion),
        date_published: optionalValue(dataset.datePublished),
        creators: dataset.creators.map((person) => ({ ...creatorToApiValue(person), role: person.role ?? 'creator' })),
        source_url: dataset.sourceRelation === 'original' ? undefined : optionalValue(dataset.sourceUrl),
      },
    }),
    headers: { 'Content-Type': 'application/json' },
  }
  const admission = await requestAdmissionWithRetry(admissionRequest, options)
  const session = admission

  try {
    await uploadPreparedEntries(session, preparedEntries)
    await requestJson<{ status: string }>(
      `/api/v1/metadata/upload-sessions/${encodeURIComponent(session.session_id)}/finalize`,
      { method: 'POST', headers: { Authorization: `Bearer ${session.token}` } },
    )
    return await waitForGeneration(session)
  } catch (error) {
    await fetch(`/api/v1/metadata/upload-sessions/${encodeURIComponent(session.session_id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${session.token}` },
      cache: 'no-store',
    }).catch(() => undefined)
    throw error
  }
}

export async function requestAdmissionWithRetry(
  request: RequestInit,
  options: DatasetUploadOptions,
): Promise<SessionResponse> {
  return requestAdmissionAttempt(request, options, 1)
}

async function requestAdmissionAttempt(
  request: RequestInit,
  options: DatasetUploadOptions,
  attempt: number,
): Promise<SessionResponse> {
  try {
    const admission = await requestJson<SessionResponse>(
      '/api/v1/metadata/upload-sessions',
      request,
    )
    options.onCapacityWait?.(null)
    return admission
  } catch (error) {
    if (!(error instanceof DatasetCapacityError)) throw error
    await waitForCapacityRetry(error.retryAfterSeconds, attempt, options)
    return requestAdmissionAttempt(request, options, attempt + 1)
  }
}

function waitForCapacityRetry(
  retryAfterSeconds: number,
  attempt: number,
  options: DatasetUploadOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (action: 'retry' | 'cancel') => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timer)
      if (action === 'retry') {
        options.onCapacityWait?.({
          retryAfterSeconds,
          attempt,
          isRetrying: true,
          retryNow: () => undefined,
          cancel: () => undefined,
        })
        resolve()
      } else {
        options.onCapacityWait?.(null)
        reject(new DatasetCapacityCancelledError('Generation retry was cancelled.'))
      }
    }
    const timer = globalThis.setTimeout(() => finish('retry'), retryAfterSeconds * 1_000)
    options.onCapacityWait?.({
      retryAfterSeconds,
      attempt,
      isRetrying: false,
      retryNow: () => finish('retry'),
      cancel: () => finish('cancel'),
    })
  })
}

export async function waitForGeneration(session: SessionResponse): Promise<DatasetUploadResult> {
  let delay = 1_000
  while (true) {
    await wait(delay)
    const status = await requestJson<SessionStatus>(
      `/api/v1/metadata/upload-sessions/${encodeURIComponent(session.session_id)}`,
      { headers: { Authorization: `Bearer ${session.token}` } },
    )
    if (status.status === 'complete' && status.result) return status.result
    if (status.status === 'failed') throw new Error(status.error || 'Dataset generation failed.')
    delay = status.next_poll_ms
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds))
}

function planEntry(
  file: File,
  selectedPath: string,
  index: number,
  kind: 'file' | 'folder',
  textFormat?: DelimitedFormat,
): PreparedEntry {
  const relativePath = kind === 'folder' ? selectedPath : file.name
  const { compression, format } = sourceFormat(relativePath, textFormat)
  const workbook = format !== 'csv' && format !== 'tsv'
  if (workbook && file.size > MAX_ARTIFACT_BYTES) throw new Error('Excel uploads are limited to complete workbooks of 1 MiB. Use the CLI for larger files.')
  const sample = !workbook && (compression === 'gzip' || artifactModeForSize(file.size) === 'sample')
  return {
    artifact: file,
    file,
    originalSha256: '',
    entry: {
      entry_id: `entry-${index + 1}`,
      relative_path: relativePath,
      original_size: file.size,
      logical_format: format,
      compression,
      artifact_mode: sample ? 'sample' : 'complete',
      strategy: artifactStrategy(format, compression, sample),
      artifact_size: 0,
    },
  }
}

function artifactStrategy(format: LogicalFormat, compression: Compression, sample: boolean) {
  if (compression === 'gzip') return `${format}-gzip-complete-rows-v1`
  if (sample) return `${format}-complete-rows-v1`
  return 'complete-file-v1'
}

async function prepareEntries(
  plans: PreparedEntry[],
  index = 0,
  preparedEntries: PreparedEntry[] = [],
  preparedBytes = 0,
): Promise<PreparedEntry[]> {
  if (index >= plans.length) return preparedEntries

  const prepared = await prepareEntry(plans[index])
  if (prepared.artifact.size > MAX_ARTIFACT_BYTES) {
    throw new Error(`A prepared artifact exceeds ${MAX_ARTIFACT_BYTES} bytes. Use the CLI.`)
  }
  const nextPreparedBytes = preparedBytes + prepared.artifact.size
  if (nextPreparedBytes > MAX_SESSION_ARTIFACT_BYTES) {
    throw new Error('The prepared dataset exceeds the 50 MiB browser upload budget. Use the CLI.')
  }
  prepared.entry.artifact_size = prepared.artifact.size
  preparedEntries.push(prepared)
  return prepareEntries(plans, index + 1, preparedEntries, nextPreparedBytes)
}

async function uploadPreparedEntries(
  session: SessionResponse,
  preparedEntries: PreparedEntry[],
  index = 0,
): Promise<void> {
  const prepared = preparedEntries[index]
  if (!prepared) return

  const artifactSha256 = await hashBlob(prepared.artifact, false)
  await requestJson(
    `/api/v1/metadata/upload-sessions/${encodeURIComponent(session.session_id)}/artifacts/${encodeURIComponent(prepared.entry.entry_id)}`,
    {
      method: 'PUT',
      body: prepared.artifact,
      headers: {
        Authorization: `Bearer ${session.token}`,
        'Content-Type': 'application/octet-stream',
        'X-Artifact-SHA256': artifactSha256,
        'X-Original-SHA256': prepared.originalSha256,
      },
    },
  )
  return uploadPreparedEntries(session, preparedEntries, index + 1)
}

async function prepareEntry(plan: PreparedEntry): Promise<PreparedEntry> {
  const delimited = plan.entry.logical_format === 'csv' || plan.entry.logical_format === 'tsv'
  const originalSha256 = await hashBlob(plan.file, delimited && plan.entry.compression !== 'gzip')
  let artifact = plan.file as Blob
  if (plan.entry.artifact_mode === 'sample') {
    if (plan.entry.logical_format !== 'csv' && plan.entry.logical_format !== 'tsv') throw new Error('Excel workbooks cannot use text sampling.')
    artifact = await sampleFileInWorker(plan.file, plan.entry.logical_format, plan.entry.compression === 'gzip')
  }
  return { ...plan, artifact, originalSha256 }
}

function sampleFileInWorker(file: File, format: DelimitedFormat, compressed: boolean): Promise<Blob> {
  const worker = new Worker(new URL('./sampling.worker.ts', import.meta.url), { type: 'module' })
  const id = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ id: string; artifact?: ArrayBuffer; error?: string }>) => {
      if (event.data.id !== id) return
      worker.terminate()
      if (event.data.error || !event.data.artifact) {
        reject(new Error(event.data.error || 'The sample worker returned no artifact.'))
      } else {
        resolve(new Blob([event.data.artifact], { type: compressed ? 'application/gzip' : mediaType(format) }))
      }
    }
    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(event.message))
    }
    worker.postMessage({ id, file, format, compressed })
  })
}

export function hashBlob(blob: Blob, validateUtf8: boolean): Promise<string> {
  const worker = new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' })
  const id = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ id: string; sha256?: string; error?: string }>) => {
      if (event.data.id !== id) return
      worker.terminate()
      if (event.data.error) {
        reject(new Error(`The selected file is not valid UTF-8: ${event.data.error}`))
      } else {
        resolve(event.data.sha256 ?? '')
      }
    }
    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(event.message))
    }
    worker.postMessage({ id, blob, validateUtf8 })
  })
}

export function serializeDelimitedRow(row: string[], delimiter: ',' | '\t') {
  return Papa.unparse([row], { delimiter, newline: '\n' }) + '\n'
}

export function artifactModeForSize(size: number): 'complete' | 'sample' {
  return size > MAX_ARTIFACT_BYTES ? 'sample' : 'complete'
}

function mediaType(format: DelimitedFormat) {
  return format === 'csv' ? 'text/csv' : 'text/tab-separated-values'
}

export function sourceFormat(path: string, textFormat?: DelimitedFormat): { format: LogicalFormat; compression: Compression } {
  const lower = path.toLowerCase()
  for (const format of ['xlsx', 'xlsm', 'xls'] as const) if (lower.endsWith('.' + format)) return { format, compression: undefined }
  if (lower.endsWith('.txt') && textFormat) return { format: textFormat, compression: undefined }
  if (lower.endsWith('.csv.gz')) return { format: 'csv', compression: 'gzip' }
  if (lower.endsWith('.tsv.gz')) return { format: 'tsv', compression: 'gzip' }
  if (lower.endsWith('.csv')) return { format: 'csv', compression: undefined }
  if (lower.endsWith('.tsv')) return { format: 'tsv', compression: undefined }
  throw new Error(`Unsupported file '${path}'. Use UTF-8 CSV/TSV, optionally Gzip-compressed, a TXT table with a selected separator, or an Excel workbook.`)
}

function assertSafeInventory(entries: InventoryEntry[]) {
  const seen = new Set<string>()
  for (const entry of entries) {
    const path = entry.relative_path.normalize('NFC')
    if (
      !path || path.startsWith('/') || path.includes('\\')
      || path.split('/').some((part) => !part || part === '.' || part === '..')
      || hasControlCharacter(path)
    ) {
      throw new Error(`Unsafe dataset path '${entry.relative_path}'.`)
    }
    const identity = path.toLocaleLowerCase()
    if (seen.has(identity)) throw new Error(`Dataset path collision '${path}'.`)
    seen.add(identity)
    entry.relative_path = path
  }
}

function hasControlCharacter(value: string) {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return codePoint <= 31 || codePoint === 127
  })
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' })
  const body = await response.json().catch(() => ({})) as { detail?: unknown }
  if (!response.ok) {
    if (response.status === 429) {
      const retryAfter = Number.parseInt(response.headers.get('Retry-After') || '15', 10)
      throw new DatasetCapacityError(Number.isFinite(retryAfter) ? retryAfter : 15)
    }
    const detail = typeof body.detail === 'string'
      ? body.detail
      : `Request failed with status ${response.status}.`
    throw new Error(detail)
  }
  return body as T
}
