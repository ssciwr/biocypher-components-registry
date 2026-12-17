import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CreatorEditor, DatasetGenerateEditor } from './MetadataGeneratorFields'
import { emptyDataset, emptyDatasetCreator, licenseOptions } from './options'
import { datasetAttributionError, datasetDraftToDocument, datasetUIStateDraftFromCroissantFile, normaliseDatasetCreatorRole } from './utils'

describe('dataset attribution form', () => {
  it('shows role choices only for dataset people', () => {
    const markup = renderToStaticMarkup(<CreatorEditor
      actionLabel="Add creator"
      draft={emptyDatasetCreator}
      datasetRole="publisher"
      onDatasetRoleChange={() => {}}
      onAdd={() => {}}
      onChange={() => {}}
    />)
    expect(markup).toContain('<option value="creator">Creator</option>')
    expect(markup).toContain('<option value="upstream_creator">Upstream creator</option>')
    expect(markup).toContain('<option value="publisher" selected="">Publisher</option>')
  })

  it('requests a parent URL and change summary for modified datasets', () => {
    const markup = renderToStaticMarkup(<DatasetGenerateEditor
      draft={{ ...emptyDataset, sourceRelation: 'modified' }}
      licenseOptions={licenseOptions}
      onChange={() => {}}
      onSourceFileChange={() => {}}
    />)
    expect(markup).toContain('Parent dataset URL')
    expect(markup).toContain('Changes from parent')
    expect(markup).toContain('<option value="modified" selected="">Modified derivative</option>')
  })
})

describe('upstream dataset attribution', () => {
  const person = (name: string, role: 'creator' | 'upstream_creator' | 'publisher') => ({
    ...emptyDatasetCreator, id: name, name, role,
  })
  const sourceUrl = 'https://example.org/scconnect/interactions.csv'

  it('keeps upstream authors off the modified dataset creator list', () => {
    const draft = {
      ...emptyDataset, sourceRelation: 'modified' as const, sourceUrl, changeSummary: 'Split rows',
      creators: [person('Jon', 'upstream_creator'), person('Elias', 'creator')],
    }
    expect(datasetAttributionError(draft)).toBeNull()
    const result = datasetDraftToDocument(draft)
    expect(result.creator).toEqual([{ '@type': 'sc:Person', name: 'Elias' }])
    expect(result).not.toHaveProperty('publisher')
    expect(result['prov:wasDerivedFrom']).toEqual({
      '@id': sourceUrl, creator: [{ '@type': 'sc:Person', name: 'Jon' }],
    })
  })

  it.each(['copy', 'modified'] as const)('blocks %s generation when the current dataset creator is unknown', (sourceRelation) => {
    const draft = {
      ...emptyDataset, sourceRelation, sourceUrl, changeSummary: 'Split rows',
      creators: [person('Jon', 'upstream_creator'), person('Elias', 'publisher')],
    }
    expect(datasetAttributionError(draft)).toContain('Creator role')
    const result = datasetDraftToDocument(draft)
    expect(result).not.toHaveProperty('creator')
    expect(result.publisher).toEqual([{ '@type': 'sc:Person', name: 'Elias' }])
    expect((result['prov:wasDerivedFrom'] as Record<string, unknown>).creator).toEqual([{ '@type': 'sc:Person', name: 'Jon' }])
  })

  it('requires a parent relationship for upstream authors', () => {
    expect(datasetAttributionError({ ...emptyDataset, creators: [person('Jon', 'upstream_creator')] })).toContain('copy or derivative')
  })

  it('preserves imported publisher-only attribution but blocks generation until a creator is supplied', () => {
    const document = {
      '@type': 'sc:Dataset', name: 'Fallback mappings',
      publisher: [{ '@type': 'sc:Person', name: 'Elias Farr' }],
      license: 'License unspecified',
    }
    const draft = datasetUIStateDraftFromCroissantFile(document, { ...emptyDataset, mode: 'upload' })
    expect(draft.creators.map(person => [person.name, person.role])).toEqual([['Elias Farr', 'publisher']])
    expect(datasetAttributionError(draft)).toContain('Creator role')
    expect(datasetDraftToDocument(draft)).toEqual(document)
    expect(datasetAttributionError({ ...draft, creators: [] })).toContain('Creator role')
    expect(datasetAttributionError({ ...draft, creators: [person('  ', 'creator')] })).toContain('Creator role')
    expect(datasetAttributionError({ ...draft, creators: [...draft.creators, person('Verified author', 'creator')] })).toBeNull()
  })

  it('imports, edits and removes upstream authors without losing parent metadata', () => {
    const original = {
      '@type': 'sc:Dataset', publisher: { '@type': 'sc:Person', name: 'Elias' },
      'prov:wasDerivedFrom': {
        '@type': 'sc:Dataset', '@id': sourceUrl, name: 'Parent table',
        creator: { '@type': 'sc:Person', name: 'Jon', image: 'portrait.png' },
      },
      'prov:wasGeneratedBy': { '@type': 'prov:Activity', 'prov:label': 'Unmodified copy' },
    }
    const draft = datasetUIStateDraftFromCroissantFile(original, { ...emptyDataset, mode: 'upload' })
    expect(draft.creators.map(person => [person.name, person.role])).toEqual([['Elias', 'publisher'], ['Jon', 'upstream_creator']])
    expect(datasetDraftToDocument(draft)).toEqual(original)
    const edited = { ...draft, uploadedDirtyFields: ['creators' as const], creators: draft.creators.map(person => (
      person.role === 'upstream_creator' ? { ...person, name: 'Jon Jakobsson' } : person
    )) }
    const result = datasetDraftToDocument(edited)
    expect(result).not.toHaveProperty('creator')
    expect(result['prov:wasDerivedFrom']).toEqual({
      ...original['prov:wasDerivedFrom'], creator: { '@type': 'sc:Person', name: 'Jon Jakobsson', image: 'portrait.png' },
    })
    const removed = datasetDraftToDocument({ ...edited, creators: edited.creators.filter(person => person.role !== 'upstream_creator') })
    expect(removed['prov:wasDerivedFrom']).toEqual({ '@type': 'sc:Dataset', '@id': sourceUrl, name: 'Parent table' })
  })

  it('moves an imported creator to the parent while preserving personal metadata', () => {
    const original = {
      '@type': 'sc:Dataset', creator: { '@type': 'sc:Person', name: 'Jon', image: 'portrait.png' },
      'prov:wasDerivedFrom': { '@id': sourceUrl },
    }
    const draft = datasetUIStateDraftFromCroissantFile(original, { ...emptyDataset, mode: 'upload' })
    const result = datasetDraftToDocument({
      ...draft, uploadedDirtyFields: ['creators'],
      creators: draft.creators.map(person => ({ ...person, role: 'upstream_creator' })),
    })
    expect(result).not.toHaveProperty('creator')
    expect((result['prov:wasDerivedFrom'] as Record<string, unknown>).creator).toEqual([original.creator])
  })
})


it('retains upstream roles when restoring a saved dataset attribution', () => {
  expect(normaliseDatasetCreatorRole('upstream_creator')).toBe('upstream_creator')
  expect(normaliseDatasetCreatorRole('publisher')).toBe('publisher')
  expect(normaliseDatasetCreatorRole(undefined)).toBe('creator')
})
