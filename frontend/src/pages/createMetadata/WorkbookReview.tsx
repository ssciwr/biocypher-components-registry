import { useState } from 'react'
import type { WorkbookInspection, WorkbookSheet, WorksheetInterpretation } from './workbookUpload'

function SheetReview({ sheet, onInterpret }: { sheet: WorkbookSheet; onInterpret: (choice: WorksheetInterpretation) => void }) {
  const [header, setHeader] = useState(sheet.header_row)
  const needsReview = sheet.status === 'needs_review'
  const status = needsReview ? 'Needs review' : sheet.status === 'table' ? 'Table' : sheet.status === 'empty' ? 'Empty sheet' : 'Non-tabular sheet'
  return <details open={needsReview} className="min-w-0 rounded-xl border border-slate-200 bg-white">
    <summary className="cursor-pointer rounded-xl px-4 py-3 focus-visible:outline-2 focus-visible:outline-blue-600">
      <span className="ml-1 inline-flex max-w-full flex-wrap items-baseline gap-x-3 gap-y-1 align-middle">
        <span className="break-all font-semibold text-slate-900">{sheet.name}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${needsReview ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'}`}>{status}</span>
        {sheet.status === 'table' ? <span className="text-sm font-normal text-slate-600">{sheet.columns.length} columns · {sheet.row_count_is_exact ? '' : 'at least '}{sheet.record_count} records</span> : null}
        {sheet.visibility !== 'visible' ? <span className="text-xs text-slate-600">{sheet.visibility}</span> : null}
      </span>
    </summary>
    <div className="grid min-w-0 gap-3 border-t border-slate-200 p-4 text-sm font-normal">
      {sheet.status === 'table' ? <p className="text-slate-600">Header row {sheet.header_row}. Preview of saved cell values.</p> : null}
      {sheet.status === 'empty' ? <p>No populated cells; included in the workbook inventory.</p> : null}
      {sheet.status === 'non_tabular' ? <p>Non-tabular sheet; included in the workbook inventory.</p> : null}
      {sheet.columns.some(column => column.generated) ? <p className="break-words text-slate-600">Generated names: {sheet.columns.filter(column => column.generated).map(column => `${column.name} (column ${column.position})`).join(', ')}.</p> : null}
      {sheet.problem ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">{sheet.problem}</p> : null}
      {sheet.preview.length ? <div className="grid min-w-0 gap-2">
        <p className="text-xs text-slate-600">Scroll inside the preview to see more rows and columns. Blank cells are shown as —.</p>
        <div role="region" aria-label={`Scrollable preview of ${sheet.name}`} tabIndex={0} className="max-h-80 min-w-0 overflow-auto rounded-lg border border-slate-200 focus-visible:outline-2 focus-visible:outline-blue-600">
          <table aria-label={`Preview of sheet ${sheet.name}`} className="w-max min-w-full border-separate border-spacing-0 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-100 text-slate-900"><tr>
              {(sheet.columns.length ? sheet.columns.map(column => column.name) : Array.from({ length: Math.max(...sheet.preview.map(row => row.length)) }, (_, index) => `Column ${index + 1}`)).map((name, index) => <th scope="col" className="border-b border-r border-slate-200 px-3 py-2 align-top font-semibold" key={index}><span className="block max-w-64 break-words">{name}</span></th>)}
            </tr></thead>
            <tbody>{sheet.preview.map((row, rowIndex) => <tr key={rowIndex} className="odd:bg-white even:bg-slate-50">
              {row.map((cell, index) => <td className="border-b border-r border-slate-200 px-3 py-2 align-top" key={index}><span title={cell || 'Blank cell'} className={`block max-w-64 whitespace-pre-wrap break-words ${cell ? '' : 'text-slate-400'}`}>{cell || '—'}</span></td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </div> : null}
      {needsReview || sheet.header_confirmed ? <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 p-3">
        <label className="flex items-center gap-2">Header row <input aria-label={`Header row for ${sheet.name}`} className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5" type="number" min={1} max={100} value={header} onChange={event => setHeader(Number(event.target.value))} /></label>
        <button type="button" disabled={!Number.isInteger(header) || header < 1 || header > 100} className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 font-medium text-blue-800 disabled:opacity-50" onClick={() => onInterpret({ sheet: sheet.name, kind: 'table', header_row: header, generate_blank_headers: true })}>Use this header; name blank columns</button>
        <button type="button" className="rounded-lg border border-slate-300 bg-white px-3 py-2" onClick={() => onInterpret({ sheet: sheet.name, kind: 'non_tabular', header_row: 1, generate_blank_headers: false })}>This sheet has no table</button>
      </div> : null}
    </div>
  </details>
}

export function WorkbookReview({ inspection, onInterpret, onRetry }: { inspection?: WorkbookInspection; onInterpret: (choice: WorksheetInterpretation) => void; onRetry: () => void }) {
  if (!inspection) return <p role="status">Inspecting every workbook sheet…</p>
  const unresolved = inspection.sheets.filter(sheet => sheet.status === 'needs_review').length
  return <div className="grid min-w-0 gap-3 text-sm">
    <div className="grid gap-1">
      <p className="font-semibold text-slate-900">Workbook sheets · {inspection.sheets.length}{unresolved ? ` · ${unresolved} need review` : ''}</p>
      <p className="font-normal text-slate-600">All sheets are included. Expand a sheet to inspect its preview.</p>
      <p className="text-xs font-normal text-slate-500">Formula values use saved results; formulas are not recalculated.</p>
    </div>
    {inspection.error ? <p role="alert" className="text-red-700">{inspection.error}</p> : null}
    {inspection.sheets.map(sheet => <SheetReview key={sheet.name} sheet={sheet} onInterpret={onInterpret} />)}
    {!inspection.complete ? <p role="alert" className="font-normal text-amber-900">Resolve every sheet before adding the dataset.</p> : <p className="font-normal text-slate-600">All sheets accounted for. Original workbook bytes and filename are preserved.</p>}
    <button className="w-fit rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal" type="button" onClick={onRetry}>Inspect workbook again</button>
  </div>
}
