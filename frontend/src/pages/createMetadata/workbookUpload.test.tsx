import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateDatasetFromSelection, sourceFormat } from './datasetUpload'
import { emptyDataset } from './options'
import { inspectWorkbook, type WorkbookInspection } from './workbookUpload'
import { WorkbookReview } from './WorkbookReview'
import { datasetDraftToDocument, datasetUIStateDraftFromCroissantFile } from './utils'

const report: WorkbookInspection = {
  filename: 'book.xlsx', sha256: 'a'.repeat(64), complete: true,
  sheets: ['Interactions', 'Complexes', 'Links'].map(name => ({ name, visibility: 'visible', status: 'table', header_row: 1,
    problem: null, columns: [{ name: 'id', original_header: 'id', position: 1, generated: false, data_type: 'sc:Text', example: '0007' }],
    preview: [['0007']], record_count: 1, row_count_is_exact: true, header_confirmed: false })),
}
const creator = { id: 'creator', name: 'Example', creatorType: 'Organization' as const, affiliation: '', email: '', orcid: '', url: '' }

function mockHash() {
  const calls: boolean[] = []
  vi.stubGlobal('Worker', class {
    onmessage?: (event: { data: { id: string; sha256: string } }) => void
    postMessage({ id, validateUtf8 }: { id: string; validateUtf8: boolean }) {
      calls.push(validateUtf8)
      this.onmessage?.({ data: { id, sha256: 'a'.repeat(64) } })
    }
    terminate() {}
  })
  return calls
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('Excel workbook preparation', () => {
  it.each(['xls', 'xlsx', 'xlsm'] as const)('recognizes %s as a workbook', format => {
    expect(sourceFormat(`TABLE.${format.toUpperCase()}`)).toEqual({ format, compression: undefined })
  })

  it('inspects the original binary file and sends explicit interpretations', async () => {
    const calls = mockHash()
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(report), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const file = new File([new Uint8Array([0x50, 0x4b, 0xff])], 'book.xlsx')
    const choices = [{ sheet: 'Interactions', kind: 'table' as const, header_row: 1, generate_blank_headers: true }]
    expect(await inspectWorkbook(file, choices)).toEqual(report)
    expect(calls).toEqual([false])
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toContain('workbooks/inspect?filename=book.xlsx')
    expect(options.body).toBe(file)
    expect(JSON.parse(options.headers['X-Worksheet-Interpretations'])).toEqual(choices)
  })

  it('blocks unresolved sheets before admission', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const file = new File(['binary'], 'book.xlsx')
    await expect(generateDatasetFromSelection({ ...emptyDataset, creators: [creator], sourceSelection: {
      kind: 'file', name: file.name, entries: [{ file, relativePath: file.name, workbookInspection: { ...report, complete: false } }],
    } })).rejects.toThrow('review every workbook sheet')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uploads a complete workbook without UTF-8 validation or text sampling', async () => {
    vi.useFakeTimers()
    const calls = mockHash()
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
      url.endsWith('/upload-sessions') ? { kind: 'session', session_id: 'session-1', token: 'token' }
        : url.endsWith('/session-1') ? { status: 'complete', result: { metadata: {}, warnings: [] } } : { status: 'ok' },
    ), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const file = new File([new Uint8Array([0x50, 0x4b, 0xff])], 'book.xlsx')
    const choices = [{ sheet: 'Interactions', kind: 'table' as const, header_row: 1, generate_blank_headers: true }]
    const pending = generateDatasetFromSelection({ ...emptyDataset, creators: [creator], sourceSelection: {
      kind: 'file', name: file.name, entries: [{ file, relativePath: file.name, workbookInspection: report, worksheetInterpretations: choices }],
    } })
    await vi.runAllTimersAsync()
    await pending
    const options = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
    const inventory = JSON.parse(options.body as string)
    expect(inventory.entries[0]).toMatchObject({ relative_path: file.name, logical_format: 'xlsx', artifact_mode: 'complete', strategy: 'complete-file-v1', worksheet_interpretations: choices })
    expect(calls).toEqual([false, false])
    const upload = fetchMock.mock.calls.find(([url]) => url.includes('/artifacts/')) as unknown as [string, RequestInit]
    expect(upload[1].body).toBe(file)
  })

  it('rejects large workbooks instead of truncating or sampling them', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const file = new File([new Uint8Array(1024 * 1024 + 1)], 'large.xlsx')
    await expect(inspectWorkbook(file)).rejects.toThrow('1 MiB')
    await expect(generateDatasetFromSelection({ ...emptyDataset, creators: [creator], sourceSelection: {
      kind: 'file', name: file.name, entries: [{ file, relativePath: file.name, workbookInspection: report }],
    } })).rejects.toThrow('1 MiB')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows every sheet, with no adapter-specific sheet exclusion', () => {
    const markup = renderToStaticMarkup(<WorkbookReview inspection={{ ...report, complete: false, sheets: [
      ...report.sheets,
      { ...report.sheets[0], name: 'Hidden', visibility: 'hidden' },
      { ...report.sheets[0], name: 'Empty', status: 'empty', columns: [], preview: [] },
      { ...report.sheets[0], name: 'Ambiguous', status: 'needs_review', problem: 'Blank headers' },
    ] }} onInterpret={() => {}} onRetry={() => {}} />)
    for (const name of ['Interactions', 'Complexes', 'Links', 'Hidden', 'Empty', 'Ambiguous']) expect(markup).toContain(name)
    expect(markup).toContain('Resolve every sheet')
    expect(markup).toContain('Use this header; name blank columns')
    expect(markup).not.toContain('type="checkbox"')
  })

  it('retains the complete workbook inventory and all tables when embedding metadata', () => {
    const document = { '@type': 'sc:Dataset', name: 'Workbook', license: 'License unspecified',
      distribution: [{ '@type': 'cr:FileObject', '@id': 'file_0', name: 'book.xlsx', contentUrl: 'book.xlsx' }],
      hasPart: report.sheets.map((sheet, index) => ({ '@type': 'sc:CreativeWork', '@id': `sheet_${index}`, name: sheet.name, isPartOf: { '@id': 'file_0' } })),
      recordSet: report.sheets.map((sheet, index) => ({ '@type': 'cr:RecordSet', '@id': `records_${index}`, name: sheet.name, field: [{ '@type': 'cr:Field', '@id': `records_${index}/id`, name: 'id', dataType: 'sc:Text', source: { fileObject: { '@id': 'file_0' } }, examples: ['0007'] }] })),
    }
    const draft = datasetUIStateDraftFromCroissantFile(document, { ...emptyDataset, mode: 'upload' }, 'workbook.jsonld')
    const result = datasetDraftToDocument(draft)
    expect(result.hasPart).toEqual(document.hasPart)
    expect(result.recordSet).toEqual(document.recordSet)
  })
})
