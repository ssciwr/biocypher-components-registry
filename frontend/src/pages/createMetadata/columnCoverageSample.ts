import Papa, { type ParseResult } from 'papaparse'

export type DelimitedFormat = 'csv' | 'tsv'
const SAMPLE_BYTES = 768 * 1024
const encoder = new TextEncoder()

type SampleRow = { index: number; line: string; bytes: number }

/** Retain a prefix plus whole rows witnessing the first nonblank value per column. */
class ColumnCoverageSample {
  private header?: string[]
  private pending = new Set<number>()
  private required: SampleRow[] = []
  private prefix: SampleRow[] = []
  private bytes = 0
  private index = 0
  private prefixFull = false
  private delimiter: ',' | '\t'
  private budget: number

  constructor(delimiter: ',' | '\t', budget: number) {
    this.delimiter = delimiter
    this.budget = budget
  }

  add(row: string[]): boolean {
    const line = Papa.unparse([row], { delimiter: this.delimiter, newline: '\n' }) + '\n'
    const candidate = { index: this.index++, line, bytes: encoder.encode(line).byteLength }
    if (!this.header) {
      if (!row.length || row.every(value => !value.trim())) throw new Error('The dataset needs a column header.')
      this.header = row
      this.pending = new Set(row.map((_, index) => index))
      this.retain(candidate)
      return false
    }
    if (row.length === 1 && row[0] === '') return false
    if (row.length !== this.header.length) throw new Error('The dataset contains a row with a different number of columns.')
    const populated = [...this.pending].filter(index => row[index]!.trim() !== '')
    if (populated.length) {
      this.retain(candidate)
      populated.forEach(index => this.pending.delete(index))
    } else if (!this.prefixFull && this.bytes + candidate.bytes <= this.budget) {
      this.prefix.push(candidate)
      this.bytes += candidate.bytes
    } else {
      this.prefixFull = true
    }
    return this.prefixFull && this.pending.size === 0
  }

  private retain(row: SampleRow) {
    // Evict optional prefix rows, never rows needed to represent a populated column.
    while (this.bytes + row.bytes > this.budget && this.prefix.length) {
      this.bytes -= this.prefix.pop()!.bytes
      this.prefixFull = true
    }
    if (this.bytes + row.bytes > this.budget) {
      throw new Error('Rows needed for column examples exceed the browser upload budget. Use the CLI.')
    }
    this.required.push(row)
    this.bytes += row.bytes
  }

  blob(format: DelimitedFormat): Blob {
    if (!this.header) throw new Error('The dataset needs a column header.')
    const rows = [...this.required, ...this.prefix].sort((a, b) => a.index - b.index)
    return new Blob(rows.map(row => row.line), { type: format === 'csv' ? 'text/csv' : 'text/tab-separated-values' })
  }
}

/** Stream until every column has a value or EOF confirms the remaining columns are empty. */
export async function createColumnCoverageSample(
  stream: ReadableStream<Uint8Array>,
  format: DelimitedFormat,
  budget = SAMPLE_BYTES,
): Promise<Blob> {
  const delimiter = format === 'csv' ? ',' : '\t'
  const sample = new ColumnCoverageSample(delimiter, budget)
  const reader = stream.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pending = ''
  let parser: Papa.Parser | undefined
  try {
    while (true) {
      const { done, value } = await reader.read()
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true })
      if (!parser && (done || /[\r\n]/.test(pending) && !pending.endsWith('\r'))) {
        const newline = Papa.parse<string[]>(pending, { delimiter, preview: 1 }).meta.linebreak as '\n' | '\r' | '\r\n'
        parser = new Papa.Parser({ delimiter, newline })
      }
      if (parser && pending && (done || !pending.endsWith('\r'))) {
        // Papa leaves the unfinished logical row in the buffer, including quoted newlines.
        const parsed = parser.parse(pending, 0, !done) as ParseResult<string[]>
        if (parsed.errors.length) throw new Error('The dataset contains invalid CSV/TSV quoting.')
        for (const row of parsed.data) {
          if (sample.add(row)) return sample.blob(format)
        }
        pending = pending.slice(parsed.meta.cursor)
      }
      if (done) return sample.blob(format)
      if (encoder.encode(pending).byteLength > budget) {
        throw new Error('A logical CSV/TSV row exceeds the browser sampling budget. Use the CLI.')
      }
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}
