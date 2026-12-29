import Papa, { type ParseResult } from 'papaparse'
import { inspectRheaFile, looksLikeRhea, type KeggInspection, type KeggProgress } from './kegg'

export type TextFormat = 'csv' | 'tsv'
export type TextInspection = {
  format?: TextFormat | 'kegg'
  detected: boolean
  preview: string[][]
  error?: string
  warning?: string
  kegg?: KeggInspection
}
export function isInspectableTable(path: string): boolean {
  return /\.(csv|tsv|txt)$/i.test(path)
}

export const TEXT_DETECTION_BYTES = 256 * 1024
const TEXT_DETECTION_RECORDS = 50

/** Inspect complete logical records only; a truncated final record is not an error. */
export function inspectText(text: string, truncated: boolean, selected?: TextFormat, extensionFormat?: TextFormat): TextInspection {
  const evaluate = (format: TextFormat): TextInspection => {
    const delimiter = format === 'tsv' ? '\t' : ','
    const newline = Papa.parse<string[]>(text, { delimiter, preview: 1 }).meta.linebreak as '\n' | '\r' | '\r\n'
    const parsed = new Papa.Parser({ delimiter, newline }).parse(text, 0, truncated) as ParseResult<string[]>
    const rows = parsed.data.filter(row => !(row.length === 1 && row[0] === '')).slice(0, TEXT_DETECTION_RECORDS + 1)
    const preview = rows.slice(0, 4)
    let error: string | undefined
    const header = rows[0] ?? []
    if (text.includes('\0')) error = 'This file contains binary data.'
    else if (parsed.errors.some(issue => issue.row === undefined || issue.row <= TEXT_DETECTION_RECORDS)) error = 'The table contains invalid CSV/TSV quoting.'
    else if (header.length < 1 || (header.length === 1 && (!extensionFormat || header[0].includes(format === 'csv' ? '\t' : ','))) || new Set(header.filter(cell => cell.trim())).size !== header.filter(cell => cell.trim()).length) error = 'Use distinct, nonblank column headers.'
    else if (rows.length < 2) error = truncated ? 'Not enough complete records within the preview limit. Check the file or use the CLI.' : 'Include a header and at least one data record.'
    else if (rows.some(row => row.length !== header.length)) error = 'Rows have different numbers of columns. Check the separator or file.'
    if (!error && header.some(cell => !cell.trim())) {
      return { format, detected: !selected, preview, warning: 'This file has an unnamed column. A placeholder name will be used; automatic extraction and examples will be unavailable for that column. The original file is unchanged.' }
    }
    return { format: error ? undefined : format, detected: !selected, preview, error }
  }
  if (selected) return evaluate(selected)
  const candidates = [evaluate('csv'), evaluate('tsv')].filter(result => result.format)
  if (candidates.length === 1) return candidates[0]
  if (extensionFormat && candidates.length === 2 && candidates.every(result => result.preview[0]?.length === 1)) {
    return { ...candidates.find(result => result.format === extensionFormat)!, detected: false }
  }
  return {
    detected: false, preview: [],
    error: candidates.length > 1
      ? 'Choose the separator to read this table.'
      : 'This text file does not appear to contain a CSV or TSV table within the preview limit. Choose a separator to check it.',
  }
}

export async function inspectTextFile(file: File, selected?: TextFormat, onProgress?: (progress: KeggProgress) => void): Promise<TextInspection> {
  try {
    const bytes = await file.slice(0, TEXT_DETECTION_BYTES).arrayBuffer()
    const truncated = file.size > TEXT_DETECTION_BYTES
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated })
    if (looksLikeRhea(text)) {
      try {
        const kegg = await inspectRheaFile(file, onProgress)
        return { format: 'kegg', detected: true, preview: [], kegg,
          error: kegg.structuralIssues ? 'Resolve the structural problems before generating metadata.' : kegg.sampleError }
      } catch (error) {
        return { format: 'kegg', detected: true, preview: [], error: `Inspection incomplete: ${error instanceof Error ? error.message : 'Could not read the file.'}` }
      }
    }
    const extensionFormat = /\.csv$/i.test(file.name) ? 'csv' : /\.tsv$/i.test(file.name) ? 'tsv' : undefined
    return inspectText(text, truncated, selected, extensionFormat)
  } catch {
    return { detected: false, preview: [], error: 'The selected file is not valid UTF-8.' }
  }
}
