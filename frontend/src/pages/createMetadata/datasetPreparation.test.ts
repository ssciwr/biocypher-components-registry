import { describe, expect, it, vi } from 'vitest'
import { emptyDataset } from './options'
import { prepareDatasetDrafts } from './datasetPreparation'
import type { DatasetDraft } from './types'

function generatedDraft(id: string): DatasetDraft {
  const file = new File(['id,name\n1,Alice\n'], `${id}.csv`, { type: 'text/csv' })
  return {
    ...emptyDataset,
    id,
    name: id,
    sourceSelection: {
      entries: [{ file, relativePath: file.name }],
      kind: 'file',
      name: file.name,
    },
  }
}

describe('dataset preparation order', () => {
  it('prepares generated datasets sequentially and preserves their order and warnings', async () => {
    const first = generatedDraft('first')
    const second = generatedDraft('second')
    let activeGenerations = 0
    let maximumActiveGenerations = 0
    const generate = vi.fn(async (dataset: DatasetDraft) => {
      activeGenerations += 1
      maximumActiveGenerations = Math.max(maximumActiveGenerations, activeGenerations)
      await Promise.resolve()
      activeGenerations -= 1
      return {
        metadata: { '@type': 'sc:Dataset', name: dataset.name },
        warnings: [`${dataset.id} warning`],
      }
    })

    const result = await prepareDatasetDrafts([first, second], vi.fn(), generate)

    expect(maximumActiveGenerations).toBe(1)
    expect(generate.mock.calls.map(([dataset]) => dataset.id)).toEqual(['first', 'second'])
    expect(result.datasets.map((dataset) => dataset.name)).toEqual(['first', 'second'])
    expect(result.warnings).toEqual(['first warning', 'second warning'])
  })

  it('keeps uploaded Croissant datasets unchanged and does not generate them again', async () => {
    const uploaded = {
      ...emptyDataset,
      id: 'uploaded',
      mode: 'upload' as const,
      uploadedDocument: { '@type': 'sc:Dataset', name: 'Uploaded' },
    }
    const generate = vi.fn()

    const result = await prepareDatasetDrafts([uploaded], vi.fn(), generate)

    expect(generate).not.toHaveBeenCalled()
    expect(result).toEqual({ datasets: [uploaded], warnings: [] })
    expect(result.datasets[0]).toBe(uploaded)
  })

  it('stops immediately when generation fails', async () => {
    const first = generatedDraft('first')
    const second = generatedDraft('second')
    const failure = new Error('Generation failed')
    const generate = vi.fn().mockRejectedValue(failure)

    await expect(prepareDatasetDrafts([first, second], vi.fn(), generate)).rejects.toBe(failure)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(generate.mock.calls[0]?.[0]).toBe(first)
  })

  it('rejects a generated dataset without a source selection before generation', async () => {
    const generate = vi.fn()

    await expect(prepareDatasetDrafts([
      { ...emptyDataset, id: 'missing-source' },
    ], vi.fn(), generate)).rejects.toThrow('Select a source dataset file or folder first.')
    expect(generate).not.toHaveBeenCalled()
  })
})

it('regenerates only a replaced dataset and preserves the existing one', async () => {
  const first = { ...generatedDraft('first'), uploadedDocument: { name: 'first' } }
  const previous = { name: 'second-old' }
  const second = { ...generatedDraft('second'), uploadedDocument: previous, sourceNeedsRegeneration: true, sourceIdentityChanged: true,
    contentUrl: 'https://old.example/data.csv', creators: [{ id: 'c', name: 'Author', creatorType: 'Person' as const, affiliation: '', email: '', orcid: '', url: '' }] }
  const generate = vi.fn().mockResolvedValue({ metadata: { name: 'second-new', distribution: [{ name: 'new.tsv', contentUrl: 'new.tsv', sha256: 'new-sha' }] }, warnings: [] })
  const result = await prepareDatasetDrafts([first, second], vi.fn(), generate)
  expect(generate).toHaveBeenCalledTimes(1)
  expect(generate.mock.calls[0][0]).toBe(second)
  expect(result.datasets[0]).toBe(first)
  expect(result.datasets[1].uploadedDocument).toEqual({ name: 'second-new', distribution: [{ name: 'new.tsv', contentUrl: 'new.tsv', sha256: 'new-sha' }] })
  expect(result.datasets[1].contentUrl).toBe('new.tsv')
  expect(result.datasets[1].creators).toEqual(second.creators)
  expect(second.uploadedDocument).toBe(previous)
})

it('keeps the previous dataset intact when replacement generation fails', async () => {
  const existing = { ...generatedDraft('second'), uploadedDocument: { name: 'original' }, sourceNeedsRegeneration: true }
  await expect(prepareDatasetDrafts([existing], vi.fn(), vi.fn().mockRejectedValue(new Error('failed')))).rejects.toThrow('failed')
  expect(existing.uploadedDocument).toEqual({ name: 'original' })
  expect(existing.sourceSelection).toBeDefined()
})

it('rejects a collapsed header from the backend and keeps the previous dataset unchanged', async () => {
  const file = new File([',RHEA_ID,DIRECTION,MASTER_ID,ID\n0,1,LR,1,P12345\n'], 'rhea2uniprot_human.tsv')
  const header = ['', 'RHEA_ID', 'DIRECTION', 'MASTER_ID', 'ID']
  const previous = { name: 'previous metadata' }
  const second = { ...generatedDraft('second'), uploadedDocument: previous, sourceNeedsRegeneration: true,
    sourceSelection: { kind: 'file' as const, name: file.name, entries: [{ file, relativePath: file.name,
      txtInspection: { format: 'csv' as const, detected: true, preview: [header] },
    }] },
  }
  const first = { ...generatedDraft('first'), uploadedDocument: { name: 'first' } }
  const malformed = { recordSet: [{ field: [{ name: header.join(',') }] }] }
  await expect(prepareDatasetDrafts([first, second], vi.fn(), vi.fn().mockResolvedValue({ metadata: malformed, warnings: [] })))
    .rejects.toThrow('one combined field')
  expect(first.uploadedDocument).toEqual({ name: 'first' })
  expect(second.uploadedDocument).toBe(previous)
})

it('preserves the entered Content URL when the reselected file has the same checksum', async () => {
  const checksum = 'a'.repeat(64)
  const previous = { ...generatedDraft('second'), uploadedDocument: { name: 'old' }, sourceNeedsRegeneration: true, sourceIdentityChanged: true,
    distributions: [{ id: 'old', uploadedIndex: 0, filename: 'data.tsv', encodingFormat: 'text/csv', contentUrl: 'https://example.org/data.tsv', sha256: checksum, md5: 'known-md5', containedInLabel: '' }],
  }
  const result = await prepareDatasetDrafts([previous], vi.fn(), vi.fn().mockResolvedValue({
    metadata: { name: 'new', distribution: [{ name: 'data.tsv', contentUrl: 'data.tsv', sha256: checksum }] }, warnings: [],
  }))
  expect(result.datasets[0].distributions[0].contentUrl).toBe('https://example.org/data.tsv')
  expect(result.datasets[0].distributions[0].md5).toBe('known-md5')
})

it('does not apply an old Content URL to a different file during replacement', async () => {
  const previous = { ...generatedDraft('second'), uploadedDocument: { name: 'old' }, sourceNeedsRegeneration: true, sourceIdentityChanged: true,
    distributions: [{ id: 'old', uploadedIndex: 0, filename: 'data.tsv', encodingFormat: 'text/csv', contentUrl: 'https://old.example/data.tsv', sha256: 'a'.repeat(64), md5: '', containedInLabel: '' }],
  }
  const result = await prepareDatasetDrafts([previous], vi.fn(), vi.fn().mockResolvedValue({
    metadata: { name: 'new', distribution: [{ name: 'data.tsv', contentUrl: 'data.tsv', sha256: 'b'.repeat(64) }] }, warnings: [],
  }))
  expect(result.datasets[0].distributions[0].contentUrl).toBe('data.tsv')
})

it('accepts properly generated fields for the Rhea mapping preview', async () => {
  const file = new File([',RHEA_ID,DIRECTION,MASTER_ID,ID\n0,1,LR,1,P12345\n'], 'rhea2uniprot_human.tsv')
  const header = ['', 'RHEA_ID', 'DIRECTION', 'MASTER_ID', 'ID']
  const dataset = { ...generatedDraft('rhea'), sourceSelection: {
    kind: 'file' as const, name: file.name, entries: [{ file, relativePath: file.name,
      txtInspection: { format: 'csv' as const, detected: true, preview: [header] },
    }],
  } }
  const metadata = { recordSet: [{ field: ['Unnamed_column_1', ...header.slice(1)].map(name => ({ name })) }] }
  const result = await prepareDatasetDrafts([dataset], vi.fn(), vi.fn().mockResolvedValue({ metadata, warnings: [] }))
  expect(result.datasets[0].recordSets[0].fields.map(field => field.name)).toEqual([
    'Unnamed_column_1', 'RHEA_ID', 'DIRECTION', 'MASTER_ID', 'ID',
  ])
})

it('does not retain an old URL if known checksums differ even for an unchanged selection', async () => {
  const previous = { ...generatedDraft('second'), uploadedDocument: { name: 'old' }, sourceNeedsRegeneration: true,
    distributions: [{ id: 'old', uploadedIndex: 0, filename: 'data.tsv', encodingFormat: 'text/csv', contentUrl: 'https://old.example/data.tsv', sha256: 'a'.repeat(64), md5: '', containedInLabel: '' }],
  }
  const result = await prepareDatasetDrafts([previous], vi.fn(), vi.fn().mockResolvedValue({
    metadata: { name: 'new', distribution: [{ name: 'data.tsv', contentUrl: 'data.tsv', sha256: 'b'.repeat(64) }] }, warnings: [],
  }))
  expect(result.datasets[0].distributions[0].contentUrl).toBe('data.tsv')
})
