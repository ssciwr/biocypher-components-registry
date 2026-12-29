import type { DatasetDraft } from './types'
import {
  generateDatasetFromSelection,
  type DatasetCapacityWait,
  type DatasetUploadResult,
} from './datasetUpload'
import { datasetUIStateDraftFromCroissantFile } from './utils'

type GenerateDataset = (
  dataset: DatasetDraft,
  options: { onCapacityWait?: (wait: DatasetCapacityWait | null) => void },
) => Promise<DatasetUploadResult>

export type PreparedDatasets = {
  datasets: DatasetDraft[]
  warnings: string[]
}

/** Detect the specific failure where a delimited header became one field. */
export function hasCollapsedPreviewColumns(dataset: DatasetDraft, document: Record<string, unknown>): boolean {
  const selection = dataset.sourceSelection
  if (!selection || selection.kind !== 'file') return false
  const entries = selection.entries.filter(entry => !entry.excluded)
  if (entries.length !== 1) return false
  const inspection = entries[0].txtInspection
  const header = inspection?.preview[0]
  if (!header || header.length < 2 || !inspection?.format || inspection.format === 'kegg') return false
  const recordSets = Array.isArray(document.recordSet) ? document.recordSet : [document.recordSet]
  if (recordSets.length !== 1 || typeof recordSets[0] !== 'object' || recordSets[0] === null) return false
  const recordSet = recordSets[0] as Record<string, unknown>
  const fields = Array.isArray(recordSet.field) ? recordSet.field : [recordSet.field]
  if (fields.length !== 1 || typeof fields[0] !== 'object' || fields[0] === null) return false
  const name = (fields[0] as Record<string, unknown>).name
  return name === header.join(inspection.format === 'csv' ? ',' : '\t')
}

function preserveDistributionEdits(previous: DatasetDraft, generated: DatasetDraft): DatasetDraft {
  const distributions = generated.distributions.map((distribution, index) => {
    const validHash = (value: string) => /^[a-f0-9]{64}$/i.test(value)
    const matchingHash = validHash(distribution.sha256)
      ? previous.distributions.filter(item => item.sha256.toLowerCase() === distribution.sha256.toLowerCase())
      : []
    const indexed = previous.distributions[index]
    const prior = matchingHash.length === 1 ? matchingHash[0]
      : !previous.sourceIdentityChanged && previous.distributions.length === generated.distributions.length
        && indexed && (!validHash(indexed.sha256) || !validHash(distribution.sha256))
        ? indexed : undefined
    return prior ? { ...distribution, contentUrl: prior.contentUrl, md5: prior.md5 } : distribution
  })
  return { ...generated, distributions,
    contentUrl: distributions.length === 1 ? distributions[0].contentUrl : generated.contentUrl }
}

export async function prepareDatasetDrafts(
  sourceDatasets: DatasetDraft[],
  onCapacityWait: (wait: DatasetCapacityWait | null) => void,
  generateDataset: GenerateDataset = generateDatasetFromSelection,
  index = 0,
  prepared?: PreparedDatasets,
): Promise<PreparedDatasets> {
  const accumulator = prepared ?? { datasets: [], warnings: [] }
  const dataset = sourceDatasets[index]
  if (!dataset) return accumulator

  if (dataset.uploadedDocument && !dataset.sourceNeedsRegeneration) {
    accumulator.datasets.push(dataset)
  } else {
    if (!dataset.sourceSelection) {
      throw new Error('Select a source dataset file or folder first.')
    }
    const result = await generateDataset(dataset, { onCapacityWait })
    if (hasCollapsedPreviewColumns(dataset, result.metadata)) {
      throw new Error('The backend returned one combined field although the preview shows multiple columns. Restart the backend and regenerate this dataset; your previous metadata has not been replaced.')
    }
    accumulator.warnings.push(...result.warnings)
    const projectionInput = dataset.sourceNeedsRegeneration ? { ...dataset, contentUrl: '', sha256: '' } : dataset
    let generated = datasetUIStateDraftFromCroissantFile(result.metadata, projectionInput)
    if (dataset.sourceNeedsRegeneration) generated = preserveDistributionEdits(dataset, generated)
    accumulator.datasets.push({ ...generated, sourceNeedsRegeneration: false, sourceIdentityChanged: false })
  }

  return prepareDatasetDrafts(
    sourceDatasets,
    onCapacityWait,
    generateDataset,
    index + 1,
    accumulator,
  )
}
