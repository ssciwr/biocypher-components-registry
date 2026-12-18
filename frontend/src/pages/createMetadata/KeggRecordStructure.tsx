import { useState } from 'react'
import { KeggInspectionStatistics } from './KeggInspectionSummary'
import { rheaRecordSource } from './keggRecordStructure'
import type { DatasetDatasetManualField, DatasetDraft, DatasetRecordSetDraft } from './types'

const meanings: Record<string, string> = {
  ENTRY: 'Reaction identifier',
  DEFINITION: 'Textual reaction definition',
  EQUATION: 'Reaction equation',
  ENZYME: 'Enzyme classification numbers',
}

type Props = {
  dataset: DatasetDraft
  recordSet: DatasetRecordSetDraft
  onDescriptionChange: (field: DatasetDatasetManualField, description: string) => void
}

export function KeggRecordStructure({ dataset, recordSet, onDescriptionChange }: Props) {
  const [editing, setEditing] = useState(false)
  const { distribution, entry, inspection } = rheaRecordSource(dataset, recordSet)
  const fullInspection = inspection?.complete ? inspection : undefined
  return (
    <section aria-label="KEGG record structure" className="grid min-w-0 gap-5 text-sm text-slate-700">
      <p className="break-all text-xs text-slate-600">Source: {entry?.relativePath || distribution?.filename || recordSet.sourceFileLabel}</p>
      <dl className="grid grid-cols-2 gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-4">
        {[
          ['Record type', 'Rhea reaction'],
          ['Identifier', 'ENTRY'],
          ['Record separator', '///'],
          ['Fields detected', String(recordSet.fields.length)],
        ].map(([label, value]) => <div key={label}>
          <dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 font-semibold text-slate-950">{value}</dd>
        </div>)}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>Field names, types and record structure are preserved.</p>
        <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-950 hover:bg-slate-50" onClick={() => setEditing(!editing)}>
          {editing ? 'Done editing descriptions' : 'Edit descriptions'}
        </button>
      </div>
      <div className="min-w-0 overflow-x-auto">
        <table aria-label="Detected KEGG fields" className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-600"><tr>
            <th scope="col" className="p-2">Field</th><th scope="col" className="p-2">Description</th>
            <th scope="col" className="p-2 text-right">Nonblank coverage</th>
          </tr></thead>
          <tbody>{recordSet.fields.map(field => {
            const coverage = fullInspection?.fields.find(observed => observed.name === field.name)
            const description = field.description || meanings[field.name] || 'No description supplied'
            return <tr key={field.id} className="border-t border-slate-100">
              <th scope="row" className="whitespace-pre p-2 align-top font-mono text-xs font-normal">{field.name}</th>
              <td className="p-2 align-top">{editing ? <textarea
                aria-label={`Description for ${field.name}`} maxLength={240} rows={3}
                className="w-full min-w-40 rounded-lg border border-slate-200 p-2 outline-none focus:border-blue-500"
                value={field.description} onChange={event => onDescriptionChange(field, event.target.value)}
              /> : description}</td>
              <td className="p-2 text-right align-top tabular-nums">{coverage && fullInspection
                ? `${(fullInspection.totalRecords ? coverage.nonblank / fullInspection.totalRecords * 100 : 0).toFixed(1)}%`
                : 'Unavailable'}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <details>
        <summary className="cursor-pointer font-semibold">Show observed examples</summary>
        <p className="mt-2 text-xs text-slate-600">Observed examples from the uploaded artifact.</p>
        <dl className="mt-3 grid gap-3">{recordSet.fields.map(field => <div key={field.id}>
          <dt className="whitespace-pre font-mono text-xs font-semibold">{field.name}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words font-mono text-xs [overflow-wrap:anywhere]">{field.example || 'No example found'}</dd>
        </div>)}</dl>
      </details>
      <details>
        <summary className="cursor-pointer font-semibold">View full-file inspection statistics</summary>
        <div className="mt-3 grid gap-4">{fullInspection
          ? <KeggInspectionStatistics result={fullInspection} />
          : <p>Full-file browser statistics are unavailable in this session. They are not reconstructed from uploaded examples or samples.</p>}
        </div>
      </details>
      {!fullInspection ? <p className="text-xs text-slate-500">Coverage requires the original file inspection from this browser session.</p> : null}
    </section>
  )
}
