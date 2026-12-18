import type { KeggInspection, KeggProgress } from './kegg'
import type { TextInspection } from './tabularText'

type Props = {
  name: string
  size: number
  inspection?: TextInspection
  progress?: KeggProgress
  onCancel: () => void
  onRetry: () => void
}
const number = (value: number) => value.toLocaleString('en-US')

export function KeggInspectionSummary({ name, size, inspection, progress, onCancel, onRetry }: Props) {
  const result = inspection?.kegg
  const percent = progress?.totalBytes ? Math.min(100, Math.floor(progress.bytesRead / progress.totalBytes * 100)) : 0
  return (
    <section aria-label={`Rhea inspection of ${name}`} className="mb-4 grid gap-4 rounded-xl border border-slate-200 bg-white p-4 text-sm font-normal text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold text-slate-950">Inspect source dataset</h4>
        <span className="rounded bg-blue-50 px-2 py-1 text-xs text-blue-700">KEGG text · Rhea reactions</span>
      </div>
      <p className="break-all">{name} · {(size / 1_000_000).toFixed(2)} MB</p>
      {!inspection ? (
        <div className="grid gap-3 rounded-lg bg-blue-50 p-4">
          <p role="status">Inspecting the complete file in your browser… {percent}%</p>
          <progress aria-label="Complete file inspection" max={100} value={percent} className="w-full accent-blue-600" />
          <p>{number(progress?.recordsScanned ?? 0)} complete records scanned. Final statistics are still calculating.</p>
          <p className="text-xs">No sample sent yet.</p>
          <button type="button" className="w-fit rounded-lg border border-slate-300 bg-white px-3 py-2" onClick={onCancel}>Cancel inspection</button>
        </div>
      ) : null}
      {inspection?.error ? (
        <div className="grid gap-2">
          <p role="alert" className="text-red-700">{inspection.error}</p>
          <button type="button" className="w-fit rounded-lg border border-slate-300 px-3 py-2" onClick={onRetry}>Retry inspection</button>
        </div>
      ) : null}
      {result ? <KeggInspectionStatistics result={result} /> : null}
    </section>
  )
}

export function KeggInspectionStatistics({ result }: { result: KeggInspection }) {
  return (
    <>
      <p>Complete file inspected in your browser. Counts below describe the full source, not the uploaded sample.</p>
      <dl className="grid gap-3 sm:grid-cols-3">
        {[
          ['Total complete records', result.totalRecords],
          ['Unique entries', result.uniqueIdentifiers],
          ['Duplicate identifiers', result.duplicateIdentifiers],
        ].map(([label, count]) => <div key={label} className="rounded-lg border border-slate-200 p-3">
          <dt className="text-xs">{label}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{number(count as number)}</dd>
        </div>)}
      </dl>
      <details>
        <summary className="cursor-pointer font-semibold">Duplicate analysis</summary>
        <p className="mt-2">{number(result.duplicateOccurrences)} extra occurrences · {number(result.identicalRepeats)} identical repeats · {number(result.conflictingIdentifiers)} identifiers with conflicting content.</p>
        <p className="mt-1 text-xs">Complete parsed content is compared with field order, whitespace and continuation lines preserved. Original records are never changed.</p>
      </details>
      <p className={result.structuralIssues ? 'text-red-700' : 'text-green-800'}>
        {result.structuralIssues ? `${number(result.structuralIssues)} structural issues · ${number(result.missingIdentifiers)} missing identifiers` : 'No structural issues detected.'}
      </p>
      <div className="overflow-x-auto">
        <table aria-label="Full-file KEGG field coverage" className="w-full text-left text-xs">
          <caption className="mb-2 text-left text-sm font-semibold text-slate-950">Field coverage</caption>
          <thead className="bg-slate-50"><tr><th className="p-2" scope="col">Field</th><th className="p-2 text-right" scope="col">Present</th><th className="p-2 text-right" scope="col">Nonblank</th><th className="p-2 text-right" scope="col">Nonblank coverage</th></tr></thead>
          <tbody>{result.fields.map(field => <tr key={field.name} className="border-t border-slate-100">
            <th className="whitespace-pre p-2 font-normal" scope="row">{field.name}</th>
            <td className="p-2 text-right tabular-nums">{number(field.present)}</td>
            <td className="p-2 text-right tabular-nums">{number(field.nonblank)}</td>
            <td className="p-2 text-right tabular-nums">{result.totalRecords ? (field.nonblank / result.totalRecords * 100).toFixed(1) : '0.0'}%</td>
          </tr>)}</tbody>
        </table>
      </div>
      {result.diagnostics.length ? <details>
        <summary className="cursor-pointer font-semibold">Inspection diagnostics</summary>
        <ul className="mt-2 grid gap-1">{result.diagnostics.map((issue, index) => <li key={index}>
          Line {number(issue.line)}{issue.entry ? ` · ${issue.entry}` : ''}: {issue.message}
        </li>)}</ul>
        {result.omittedDiagnostics ? <p>{number(result.omittedDiagnostics)} additional diagnostics are not displayed.</p> : null}
      </details> : null}
      <details>
        <summary className="cursor-pointer font-semibold">File identity and SHA-256</summary>
        <p className="mt-2 break-all font-mono text-xs">{result.sha256}</p>
        <p className="mt-1 text-xs">The original TXT is preserved. Metadata generation uses a bounded artifact containing complete original records.</p>
      </details>
    </>
  )
}
