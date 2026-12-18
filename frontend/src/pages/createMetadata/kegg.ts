import { createSHA256 } from 'hash-wasm'

const MAX_RECORD_BYTES = 1024 * 1024
const SAMPLE_BYTES = 768 * 1024
const MAX_FINGERPRINTS = 250_000
const MAX_DIAGNOSTICS = 50
const encoder = new TextEncoder()

export type KeggProgress = { bytesRead: number; totalBytes: number; recordsScanned: number }
export type KeggDiagnostic = { line: number; entry?: string; message: string }
export type KeggInspection = {
  complete: true
  totalRecords: number
  uniqueIdentifiers: number
  duplicateIdentifiers: number
  duplicateOccurrences: number
  identicalRepeats: number
  conflictingIdentifiers: number
  missingIdentifiers: number
  structuralIssues: number
  fields: { name: string; present: number; nonblank: number }[]
  diagnostics: KeggDiagnostic[]
  omittedDiagnostics: number
  sha256: string
  sample: Blob
  sampleError?: string
}
type Field = { name: string; lines: string[] }
type SampleRecord = { index: number; text: string; bytes: number }

export function looksLikeRhea(text: string): boolean {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/).find(line => line.trim()) ?? ''
  return first.startsWith('ENTRY       RHEA:')
}

/** Record-aware coverage sampling: evict optional prefix records, never witnesses. */
class RecordSample {
  private readonly budget: number
  private required: SampleRecord[] = []
  private prefix: SampleRecord[] = []
  private witnessed = new Set<string>()
  private bytes = 0
  private prefixFull = false
  error?: string

  constructor(budget: number) { this.budget = budget }

  add(record: SampleRecord, fields: Field[]) {
    if (this.error) return
    const witnesses = fields.flatMap(field => [
      JSON.stringify([field.name, 'present']),
      ...(field.lines.join('\n').trim() ? [JSON.stringify([field.name, 'nonblank'])] : []),
    ])
    const seen = new Set<string>()
    for (const field of fields) {
      if (seen.has(field.name)) witnesses.push(JSON.stringify([field.name, 'repeated']))
      seen.add(field.name)
    }
    const required = witnesses.some(key => !this.witnessed.has(key))
    if (required) {
      while (this.bytes + record.bytes > this.budget && this.prefix.length) {
        this.bytes -= this.prefix.pop()!.bytes
        this.prefixFull = true
      }
      if (this.bytes + record.bytes > this.budget) {
        this.error = 'Complete records needed for field coverage exceed the browser sample limit. Use the native CLI.'
        return
      }
      this.required.push(record)
      this.bytes += record.bytes
      witnesses.forEach(key => this.witnessed.add(key))
    } else if (!this.prefixFull && this.bytes + record.bytes <= this.budget) {
      this.prefix.push(record)
      this.bytes += record.bytes
    } else {
      this.prefixFull = true
    }
  }

  blob(): Blob {
    const records = [...this.required, ...this.prefix].sort((a, b) => a.index - b.index)
    return new Blob(records.map(record => record.text), { type: 'text/plain' })
  }
}

/** Browser-only statistics. The server parser intentionally has no equivalent. */
class RheaScan {
  private readonly fingerprint: (value: string) => string
  private readonly sample: RecordSample
  private fields: Field[] = []
  private raw: string[] = []
  private recordBytes = 0
  private startLine = 1
  private fieldCounts = new Map<string, { name: string; present: number; nonblank: number }>()
  private identifiers = new Map<string, Map<string, number>>()
  private occurrences = new Map<string, number>()
  private signatures = 0
  private diagnosticCount = 0
  totalRecords = 0
  duplicateIdentifiers = 0
  duplicateOccurrences = 0
  identicalRepeats = 0
  conflictingIdentifiers = 0
  missingIdentifiers = 0
  structuralIssues = 0
  diagnostics: KeggDiagnostic[] = []

  constructor(fingerprint: (value: string) => string, sample: RecordSample) {
    this.fingerprint = fingerprint
    this.sample = sample
  }

  private issue(message: string, line: number, entry?: string, structural = true) {
    if (structural) this.structuralIssues++
    this.diagnosticCount++
    if (this.diagnostics.length < MAX_DIAGNOSTICS) this.diagnostics.push({ message, line, entry })
  }

  line(raw: string, number: number) {
    const line = raw.replace(/\n$/, '').replace(/\r$/, '')
    if (line.includes('\0')) this.issue('Binary data is not supported.', number)
    if (!this.fields.length && !line.trim()) return
    if (!this.raw.length) this.startLine = number
    this.raw.push(raw)
    this.recordBytes += encoder.encode(raw).byteLength
    if (this.recordBytes > MAX_RECORD_BYTES) throw new Error('A KEGG record exceeds 1 MiB. Complete inspection is unavailable.')
    if (line === '///') {
      this.finishRecord(number)
      return
    }
    const label = line.slice(0, 12)
    if (label.trim()) {
      if (line.length < 12 || !/^ {0,2}[A-Z][A-Z0-9_]* *$/.test(label)) {
        this.issue('Invalid KEGG field label.', number)
        return
      }
      const name = label.trimEnd()
      if (name === 'ENTRY' && this.fields.length) {
        this.issue('Missing /// before the next ENTRY.', number)
        this.fields = []
        this.raw = [raw]
        this.recordBytes = encoder.encode(raw).byteLength
        this.startLine = number
      }
      this.fields.push({ name, lines: [line.slice(12)] })
    } else if (this.fields.length) {
      this.fields[this.fields.length - 1].lines.push(line.slice(12))
    } else {
      this.issue('Continuation without an ENTRY.', number)
    }
  }

  private finishRecord(number: number) {
    if (!this.fields.length) {
      this.issue('Empty KEGG record.', number)
    } else {
      this.totalRecords++
      const first = this.fields[0]
      const id = first.name === 'ENTRY' ? first.lines.join('\n') : ''
      if (!id) {
        this.missingIdentifiers++
        this.issue('Missing ENTRY identifier.', this.startLine)
      } else if (!/^RHEA:[0-9]+$/.test(id)) {
        this.issue('Expected a Rhea ENTRY identifier.', this.startLine, id)
      } else {
        this.identify(id)
      }
      const present = new Set(this.fields.map(field => field.name))
      const nonblank = new Set(this.fields.filter(field => field.lines.join('\n').trim()).map(field => field.name))
      for (const name of present) {
        if (!this.fieldCounts.has(name) && this.fieldCounts.size >= 4096) throw new Error('The browser field limit was reached; complete statistics are unavailable.')
        const coverage = this.fieldCounts.get(name) ?? { name, present: 0, nonblank: 0 }
        coverage.present++
        if (nonblank.has(name)) coverage.nonblank++
        this.fieldCounts.set(name, coverage)
      }
      this.sample.add({ index: this.totalRecords, text: this.raw.join(''), bytes: this.recordBytes }, this.fields)
    }
    this.fields = []
    this.raw = []
    this.recordBytes = 0
  }

  private identify(id: string) {
    const signature = this.fingerprint(JSON.stringify(this.fields.map(field => [field.name, field.lines])))
    const previous = this.identifiers.get(id)
    if (!previous) {
      this.trackSignature()
      this.identifiers.set(id, new Map([[signature, 1]]))
      this.occurrences.set(id, 1)
      return
    }
    const occurrences = this.occurrences.get(id)!
    this.occurrences.set(id, occurrences + 1)
    this.duplicateOccurrences++
    if (occurrences === 1) this.duplicateIdentifiers++
    if (previous.has(signature)) {
      this.identicalRepeats++
      if (previous.get(signature) === 1) this.issue('Identical repeated entry.', this.startLine, id, false)
    } else {
      this.trackSignature()
      if (previous.size === 1) this.conflictingIdentifiers++
      this.issue('Conflicting content for this ENTRY identifier.', this.startLine, id, false)
    }
    previous.set(signature, (previous.get(signature) ?? 0) + 1)
  }

  private trackSignature() {
    if (this.signatures >= MAX_FINGERPRINTS) throw new Error('The browser fingerprint limit was reached; complete statistics are unavailable.')
    this.signatures++
  }

  finish(sha256: string, lastLine: number): KeggInspection {
    if (this.raw.length) this.issue('Incomplete record: missing final /// terminator.', lastLine)
    if (!this.totalRecords) this.issue('Include at least one complete Rhea reaction record.', lastLine)
    return {
      complete: true, totalRecords: this.totalRecords, uniqueIdentifiers: this.identifiers.size,
      duplicateIdentifiers: this.duplicateIdentifiers, duplicateOccurrences: this.duplicateOccurrences,
      identicalRepeats: this.identicalRepeats, conflictingIdentifiers: this.conflictingIdentifiers,
      missingIdentifiers: this.missingIdentifiers, structuralIssues: this.structuralIssues,
      fields: [...this.fieldCounts.values()], diagnostics: this.diagnostics,
      omittedDiagnostics: Math.max(0, this.diagnosticCount - this.diagnostics.length), sha256,
      sample: this.sample.blob(), sampleError: this.sample.error,
    }
  }
}

/** Scan through EOF, even after the bounded sample is full. */
export async function inspectRheaFile(file: File, onProgress?: (progress: KeggProgress) => void): Promise<KeggInspection> {
  const [original, record] = await Promise.all([createSHA256(), createSHA256()])
  original.init()
  const scan = new RheaScan(value => {
    record.init()
    record.update(value)
    return record.digest('hex')
  }, new RecordSample(file.size <= MAX_RECORD_BYTES ? MAX_RECORD_BYTES : SAMPLE_BYTES))
  const reader = file.stream().getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pending = ''
  let bytesRead = 0
  let lineNumber = 0
  onProgress?.({ bytesRead, totalBytes: file.size, recordsScanned: 0 })
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (value) { original.update(value); bytesRead += value.byteLength }
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true })
      let end: number
      while ((end = pending.indexOf('\n')) >= 0) {
        scan.line(pending.slice(0, end + 1), ++lineNumber)
        pending = pending.slice(end + 1)
      }
      if (encoder.encode(pending).byteLength > MAX_RECORD_BYTES) throw new Error('A KEGG line exceeds 1 MiB. Complete inspection is unavailable.')
      onProgress?.({ bytesRead, totalBytes: file.size, recordsScanned: scan.totalRecords })
      if (done) break
    }
    if (pending) scan.line(pending, ++lineNumber)
    return scan.finish(original.digest('hex'), lineNumber)
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
