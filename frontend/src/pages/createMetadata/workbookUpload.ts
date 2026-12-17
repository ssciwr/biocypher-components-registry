import { hashBlob } from './datasetUpload'

export type WorksheetInterpretation = { sheet: string; kind: 'table' | 'non_tabular'; header_row: number; generate_blank_headers: boolean }
export type WorkbookColumn = { name: string; original_header: string; position: number; generated: boolean; data_type: string; example: string | null }
export type WorkbookSheet = {
  name: string; visibility: string; status: 'table' | 'empty' | 'non_tabular' | 'needs_review'
  problem: string | null; header_row: number; columns: WorkbookColumn[]; preview: string[][]
  record_count: number; row_count_is_exact?: boolean; header_confirmed: boolean
  observed_column_count?: number
}
export type WorkbookInspection = { filename: string; sha256: string; sheets: WorkbookSheet[]; complete: boolean; error?: string }

export function isWorkbook(path: string) { return /\.(xlsx|xlsm|xls)$/i.test(path) }

export async function inspectWorkbook(file: File, choices: WorksheetInterpretation[] = [], signal?: AbortSignal): Promise<WorkbookInspection> {
  if (file.size > 1024 * 1024) throw new Error('Excel uploads are limited to complete workbooks of 1 MiB. Use the CLI for larger files.')
  const sha256 = await hashBlob(file, false)
  if (signal?.aborted) throw new DOMException('Inspection cancelled', 'AbortError')
  const response = await fetch(`/api/v1/metadata/workbooks/inspect?filename=${encodeURIComponent(file.name)}`, {
    method: 'POST', body: file, signal, cache: 'no-store',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Original-SHA256': sha256, 'X-Worksheet-Interpretations': JSON.stringify(choices) },
  })
  const result = await response.json()
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Could not inspect the workbook.')
  if (result.sha256 !== sha256) throw new Error('Workbook inspection did not match the selected file. Inspect it again.')
  return result as WorkbookInspection
}
