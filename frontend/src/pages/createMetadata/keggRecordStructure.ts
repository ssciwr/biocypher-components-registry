import type { DatasetDraft, DatasetRecordSetDraft } from './types'

/** Match by file reference and original checksum, never by record-set position. */
export function rheaRecordSource(dataset: DatasetDraft, recordSet?: DatasetRecordSetDraft) {
  const distribution = dataset.distributions.find(file => file.id === recordSet?.sourceFileLabel)
  const entry = distribution?.sha256 ? dataset.sourceSelection?.entries.find(entry =>
    !entry.excluded && entry.txtInspection?.format === 'kegg'
    && entry.txtInspection.kegg?.sha256 === distribution.sha256,
  ) : undefined
  return { distribution, entry, inspection: entry?.txtInspection?.kegg }
}

export function isRheaRecordSet(dataset: DatasetDraft, recordSet?: DatasetRecordSetDraft) {
  if (!recordSet) return false
  if (recordSet.sourceFormat === 'rhea-kegg' || rheaRecordSource(dataset, recordSet).inspection) return true

  // Recognize native documents generated before the UI stored a source-format marker.
  const value = dataset.uploadedDocument?.recordSet
  const originals = Array.isArray(value) ? value : value ? [value] : []
  const original = originals.find(item => typeof item === 'object' && item !== null
    && '@id' in item && item['@id'] === recordSet.id)
  return typeof original?.description === 'string'
    && original.description.startsWith('Rhea reaction records in KEGG text format, separated by ///.')
}
