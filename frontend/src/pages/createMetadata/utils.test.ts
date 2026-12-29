import { describe, expect, it } from 'vitest'
import { emptyDataset } from './options'
import { creatorToApiValue, datasetAttributionError, datasetDraftToDocument, datasetUIStateDraftFromCroissantFile, normaliseOrcid } from './utils'
import type { CreatorDraft } from './types'

describe('creator ORCID export', () => {
  const canonical = 'https://orcid.org/0000-0002-4441-6513'
  const creator: CreatorDraft = {
    id: 'creator', name: 'Elias Farr', creatorType: 'Person',
    affiliation: '', email: '', url: '', orcid: canonical,
  }

  it.each([
    canonical,
    '0000-0002-4441-6513',
    '0000000244416513',
    ' http://orcid.org/0000-0002-4441-6513/ ',
  ])('exports %s as a full URL for adapter and dataset creators', (orcid) => {
    const draft = { ...creator, orcid }
    expect(creatorToApiValue(draft).identifier).toBe(canonical)
    const document = datasetDraftToDocument({ ...emptyDataset, creators: [draft] })
    expect(document.creator).toEqual([{
      '@type': 'sc:Person', name: 'Elias Farr', identifier: canonical,
    }])
  })

  it('preserves check-digit X and does not truncate incomplete or unrelated identifiers', () => {
    expect(normaliseOrcid('000000017885715x')).toBe('https://orcid.org/0000-0001-7885-715X')
    expect(normaliseOrcid('https://orcid.org/0000-')).toBe('https://orcid.org/0000-')
    expect(normaliseOrcid('https://example.org/researcher/123456789')).toBe('https://example.org/researcher/123456789')
    expect(creatorToApiValue({ ...creator, orcid: '' }).identifier).toBeUndefined()
  })

  it('canonicalizes explicitly edited uploaded creators while preserving untouched identifiers', () => {
    const original = {
      '@type': 'sc:Dataset',
      creator: [{ '@type': 'sc:Person', name: 'Elias Farr', identifier: 'local-id', extra: 'retained' }],
    }
    const draft = datasetUIStateDraftFromCroissantFile(original, { ...emptyDataset, mode: 'upload' })
    const edited = {
      ...draft, uploadedDirtyFields: ['creators'] as const,
      creators: draft.creators.map(value => ({ ...value, orcid: '0000000244416513' })),
    }
    expect(datasetDraftToDocument({ ...edited, uploadedDirtyFields: ['creators'] }).creator).toEqual([
      { ...original.creator[0], identifier: canonical },
    ])
    expect(datasetDraftToDocument({ ...draft, uploadedDirtyFields: ['creators'] }).creator).toEqual(original.creator)
  })
})

describe('dataset attribution and provenance', () => {
  const person = (name: string, role: 'creator' | 'publisher') => ({
    id: name, name, role, creatorType: 'Person' as const,
    affiliation: '', email: '', orcid: '', url: '',
  })

  it('exports Jon as creator, Elias as publisher, and the immediate source', () => {
    const document = datasetDraftToDocument({
      ...emptyDataset,
      creators: [person('Jon Jakobsson', 'creator'), person('Elias Farr', 'publisher')],
      sourceRelation: 'modified',
      sourceUrl: 'https://example.org/scconnect/interactions.csv',
      changeSummary: 'Split rows with two UniProt target IDs.',
    })
    expect(document.creator).toEqual([{ '@type': 'sc:Person', name: 'Jon Jakobsson' }])
    expect(document.publisher).toEqual([{ '@type': 'sc:Person', name: 'Elias Farr' }])
    expect(document['prov:wasDerivedFrom']).toEqual({ '@id': 'https://example.org/scconnect/interactions.csv' })
    expect(document['prov:wasGeneratedBy']).toEqual({
      '@type': 'prov:Activity', 'prov:label': 'Split rows with two UniProt target IDs.',
    })
    expect(document['@context']).toMatchObject({ prov: 'http://www.w3.org/ns/prov#' })
  })

  it('imports publisher and source details without changing an untouched document', () => {
    const original = {
      '@type': 'sc:Dataset',
      creator: { '@type': 'sc:Person', name: 'Jon', image: 'portrait.png' },
      publisher: { '@type': 'sc:Person', name: 'Elias', image: 'publisher.png' },
      'prov:wasDerivedFrom': { '@id': 'https://example.org/source' },
      'prov:wasGeneratedBy': { '@type': 'prov:Activity', 'prov:label': 'Split rows' },
    }
    const draft = datasetUIStateDraftFromCroissantFile(original, { ...emptyDataset, mode: 'upload' })
    expect(draft.creators.map((item) => [item.name, item.role])).toEqual([
      ['Jon', 'creator'], ['Elias', 'publisher'],
    ])
    expect(draft.sourceRelation).toBe('modified')
    expect(draft.sourceUrl).toBe('https://example.org/source')
    expect(datasetDraftToDocument(draft)).toEqual(original)
    const edited = { ...draft, uploadedDirtyFields: ['creators' as const], creators: draft.creators.map((item) => (
      item.name === 'Elias' ? { ...item, name: 'Elias Farr' } : item
    )) }
    expect(datasetDraftToDocument(edited).publisher).toEqual({
      '@type': 'sc:Person', name: 'Elias Farr', image: 'publisher.png',
    })
    expect(datasetDraftToDocument(edited).creator).toEqual(original.creator)
    const moved = { ...draft, uploadedDirtyFields: ['creators' as const], creators: draft.creators.map((item) => (
      item.name === 'Jon' ? { ...item, role: 'publisher' as const } : item
    )) }
    expect(datasetDraftToDocument(moved)).not.toHaveProperty('creator')
    expect(datasetDraftToDocument(moved).publisher).toEqual([
      { ...original.creator, image: 'portrait.png' }, original.publisher,
    ])
  })

  it('requires a creator and complete provenance for a modified copy', () => {
    expect(datasetAttributionError({ ...emptyDataset, creators: [person('Elias', 'publisher')] })).toContain('Creator role')
    const draft = { ...emptyDataset, creators: [person('Jon', 'creator')], sourceRelation: 'modified' as const }
    expect(datasetAttributionError(draft)).toContain('parent dataset URL')
    expect(datasetAttributionError({ ...draft, sourceUrl: 'https://example.org/source' })).toContain('changes')
    expect(datasetAttributionError({ ...draft, sourceUrl: 'https://example.org/source', changeSummary: 'Split rows' })).toBeNull()
  })

  it('retains existing provenance details when changing the transformation summary', () => {
    const original = {
      '@type': 'sc:Dataset',
      creator: { '@type': 'sc:Person', name: 'Jon' },
      'prov:wasDerivedFrom': { '@id': 'https://example.org/source', name: 'Source file' },
      'prov:wasGeneratedBy': {
        '@type': 'prov:Activity', 'prov:label': 'Earlier summary', 'prov:endedAtTime': '2024-03-31',
      },
    }
    const draft = datasetUIStateDraftFromCroissantFile(original, { ...emptyDataset, mode: 'upload' })
    const edited = { ...draft, changeSummary: 'Split UniProt IDs', uploadedDirtyFields: ['provenance' as const] }
    expect(datasetDraftToDocument(edited)['prov:wasGeneratedBy']).toEqual({
      '@type': 'prov:Activity', 'prov:label': 'Split UniProt IDs', 'prov:endedAtTime': '2024-03-31',
    })
    expect(datasetDraftToDocument(edited)['prov:wasDerivedFrom']).toEqual(original['prov:wasDerivedFrom'])
  })
})

describe('generated dataset metadata merge', () => {
  it('keeps separately generated tables distinct when they share a landing page', () => {
    const landingPage = 'https://stitch-db.org/cgi/download.pl?species_text=Homo+sapiens'
    const drafts = ['actions', 'details'].map((table) => ({
      ...emptyDataset,
      mode: 'generate' as const,
      name: `STITCH ${table}`,
      url: landingPage,
      uploadedDocument: {
        '@type': 'sc:Dataset',
        '@id': landingPage,
        url: landingPage,
        distribution: [{ '@id': `${table}-file`, contentUrl: `${table}.tsv` }],
      },
    }))
    for (const draft of drafts) {
      const document = datasetDraftToDocument(draft)
      expect(document).not.toHaveProperty('@id')
      expect(document.url).toBe(landingPage)
      expect(document.distribution).toEqual(draft.uploadedDocument.distribution)
      expect(draft.uploadedDocument['@id']).toBe(landingPage)
    }
  })

  it('preserves an explicitly distinct generated dataset identifier', () => {
    const document = datasetDraftToDocument({
      ...emptyDataset,
      mode: 'generate',
      uploadedDocument: { '@id': 'stitch-actions-dataset', url: 'https://stitch-db.org/' },
      url: 'https://stitch-db.org/',
    })
    expect(document['@id']).toBe('stitch-actions-dataset')
  })

  it('preserves the dataset license explicitly selected by the user', () => {
    const draft = {
      ...emptyDataset,
      license: 'CC-BY-4.0',
    }

    const merged = datasetUIStateDraftFromCroissantFile(
      { license: 'https://creativecommons.org/licenses/by/4.0/' },
      draft,
    )

    expect(merged.license).toBe('CC-BY-4.0')
  })

  it('uses the generated license when the user did not select one', () => {
    const merged = datasetUIStateDraftFromCroissantFile(
      { license: 'https://creativecommons.org/licenses/by/4.0/' },
      { ...emptyDataset },
    )

    expect(merged.license).toBe('https://creativecommons.org/licenses/by/4.0/')
  })

  it('preserves the mandatory download URL supplied by the user', () => {
    const merged = datasetUIStateDraftFromCroissantFile(
      { distribution: [{ contentUrl: 'people.csv' }] },
      { ...emptyDataset, contentUrl: 'https://example.org/datasets/people.csv' },
    )

    expect(merged.contentUrl).toBe('https://example.org/datasets/people.csv')
  })
})

describe('uploaded Croissant metadata', () => {
  it('submits the uploaded document unchanged', () => {
    const uploadedDocument = {
      '@context': { '@vocab': 'https://schema.org/' },
      '@type': 'sc:Dataset',
      '@id': 'https://example.org/dataset',
      url: 'https://example.org/dataset',
      distribution: [
        { '@id': 'archive.zip', '@type': 'cr:FileObject' },
        { '@id': 'data.csv_fileobject', '@type': 'cr:FileObject' },
      ],
      recordSet: [{
        '@id': 'data.csv',
        field: [{
          '@id': 'data.csv/value',
          dataType: ['sc:Text'],
          name: 'value',
          source: {
            extract: { column: 'value' },
            fileObject: { '@id': 'data.csv_fileobject' },
          },
        }],
      }],
    }
    const draft = datasetUIStateDraftFromCroissantFile(
      uploadedDocument,
      { ...emptyDataset, mode: 'upload' },
      'dataset.jsonld',
    )

    const submitted = datasetDraftToDocument({
      ...draft,
      // Changes to the display projection must not rewrite an uploaded file.
      fields: [],
      filename: 'different.csv',
      name: 'Different title',
    })

    expect(submitted).not.toBe(uploadedDocument)
    expect(submitted).toEqual(uploadedDocument)
    expect(draft.fields[0]?.dataType).toBe('sc:Text')
  })

  it('applies only explicitly edited uploaded fields', () => {
    const uploadedDocument = {
      '@type': 'sc:Dataset',
      name: 'Original title',
      version: 3,
      datePublished: '2025-02-03T14:30:00Z',
      license: { name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
      creator: {
        '@type': 'sc:Person',
        image: 'https://example.org/avatar.png',
        name: 'Original creator',
      },
      thumbnailUrl: 'https://example.org/card.png',
    }
    const projected = datasetUIStateDraftFromCroissantFile(
      uploadedDocument,
      { ...emptyDataset, mode: 'upload' },
      'dataset.jsonld',
    )
    const submitted = datasetDraftToDocument({
      ...projected,
      datasetVersion: '4',
      name: 'Edited title',
      uploadedDirtyFields: ['name', 'datasetVersion'],
    })

    expect(submitted).toEqual({
      ...uploadedDocument,
      name: 'Edited title',
      version: 4,
    })
    expect(submitted.license).toEqual(uploadedDocument.license)
    expect(submitted.datePublished).toBe(uploadedDocument.datePublished)
  })

  it('preserves unsupported creator properties while applying creator edits', () => {
    const uploadedDocument = {
      '@type': 'sc:Dataset',
      creator: {
        '@type': 'sc:Person',
        image: 'https://example.org/avatar.png',
        name: 'Original creator',
        url: 'https://example.org/profile',
      },
    }
    const projected = datasetUIStateDraftFromCroissantFile(
      uploadedDocument,
      { ...emptyDataset, mode: 'upload' },
      'dataset.jsonld',
    )
    const submitted = datasetDraftToDocument({
      ...projected,
      creators: [{ ...projected.creators[0]!, name: 'Edited creator', url: '' }],
      uploadedDirtyFields: ['creators'],
    })

    expect(submitted.creator).toEqual({
      '@type': 'sc:Person',
      image: 'https://example.org/avatar.png',
      name: 'Edited creator',
    })
  })

  it('does not inherit values from a previous draft when another file is uploaded', () => {
    const projected = datasetUIStateDraftFromCroissantFile(
      { '@type': 'sc:Dataset', name: 'Replacement dataset' },
      {
        ...emptyDataset,
        citation: 'Old citation',
        contentUrl: 'https://old.example/data.csv',
        creators: [{
          affiliation: '', creatorType: 'Person', email: '', id: 'old', name: 'Old creator', orcid: '', url: '',
        }],
        description: 'Old description',
        license: 'MIT',
        mode: 'upload',
        url: 'https://old.example',
      },
      'replacement.jsonld',
    )

    expect(projected.name).toBe('Replacement dataset')
    expect(projected.description).toBe('')
    expect(projected.citation).toBe('')
    expect(projected.contentUrl).toBe('')
    expect(projected.license).toBe('')
    expect(projected.url).toBe('')
    expect(projected.creators).toEqual([])
  })

  it('preserves creator values the form cannot represent when another creator field changes', () => {
    const uploadedDocument = {
      '@type': 'sc:Dataset',
      creator: {
        '@type': 'sc:Person',
        affiliation: { '@type': 'sc:Organization', name: 'Example Institute' },
        identifier: { '@type': 'sc:PropertyValue', value: 'local-id' },
        name: 'Original creator',
      },
    }
    const projected = datasetUIStateDraftFromCroissantFile(
      uploadedDocument,
      { ...emptyDataset, mode: 'upload' },
      'dataset.jsonld',
    )
    const submitted = datasetDraftToDocument({
      ...projected,
      creators: [{ ...projected.creators[0]!, name: 'Edited creator' }],
      uploadedDirtyFields: ['creators'],
    })

    expect(submitted.creator).toEqual({
      ...uploadedDocument.creator,
      name: 'Edited creator',
    })
  })

  it('edits uploaded fields losslessly and keeps source columns aligned', () => {
    const uploadedDocument = {
      '@type': 'sc:Dataset',
      recordSet: [{
        '@id': 'sentimentdataset.csv',
        customProperty: 'preserve me',
        field: [{
          '@id': 'sentimentdataset.csv/',
          '@type': 'cr:Field',
          dataType: ['sc:Integer'],
          description: 'Index',
          name: '',
          source: {
            extract: { column: '' },
            fileObject: { '@id': 'sentimentdataset.csv_fileobject' },
          },
        }],
      }],
    }
    const projected = datasetUIStateDraftFromCroissantFile(
      uploadedDocument,
      { ...emptyDataset, mode: 'upload' },
      'dataset.jsonld',
    )
    const submitted = datasetDraftToDocument({
      ...projected,
      recordSets: projected.recordSets.map((recordSet, index) => index === 0
        ? {
          ...recordSet,
          fields: [{
            ...recordSet.fields[0]!,
            description: 'Row number',
            name: 'row_id',
          }],
        }
        : recordSet),
      uploadedDirtyFields: ['fields'],
    })
    const recordSet = (submitted.recordSet as Record<string, unknown>[])[0]!
    const field = (recordSet.field as Record<string, unknown>[])[0]!

    expect(recordSet.customProperty).toBe('preserve me')
    expect(field).toMatchObject({
      '@id': 'sentimentdataset.csv/',
      dataType: ['sc:Integer'],
      description: 'Row number',
      name: 'row_id',
      source: {
        extract: { column: 'row_id' },
        fileObject: { '@id': 'sentimentdataset.csv_fileobject' },
      },
    })
  })

  it('edits one uploaded distribution without changing its container or siblings', () => {
    const uploadedDocument = {
      '@type': 'sc:Dataset',
      distribution: [
        {
          '@id': 'archive.zip',
          '@type': 'cr:FileObject',
          contentSize: '50.925 KB',
          contentUrl: 'https://example.org/archive.zip',
          encodingFormat: 'application/zip',
          md5: 'sTkxKpM2Ps0MuOBXXXmHFA==',
          name: 'archive.zip',
        },
        {
          '@id': 'data.csv_fileobject',
          '@type': 'cr:FileObject',
          containedIn: { '@id': 'archive.zip' },
          contentUrl: 'data.csv',
          encodingFormat: 'text/csv',
          name: 'data.csv',
        },
      ],
    }
    const projected = datasetUIStateDraftFromCroissantFile(
      uploadedDocument,
      { ...emptyDataset, mode: 'upload' },
      'dataset.jsonld',
    )

    expect(projected.distributions).toHaveLength(2)
    expect(projected.distributions[0]).toMatchObject({
      filename: 'archive.zip',
      md5: 'sTkxKpM2Ps0MuOBXXXmHFA==',
    })
    expect(projected.distributions[1]).toMatchObject({
      containedInLabel: 'archive.zip',
      contentUrl: 'data.csv',
    })

    const submitted = datasetDraftToDocument({
      ...projected,
      distributions: projected.distributions.map((distribution, index) => (
        index === 1 ? { ...distribution, sha256: 'published-checksum-value' } : distribution
      )),
      uploadedDirtyFields: ['distributions'],
    })
    const distributions = submitted.distribution as Record<string, unknown>[]

    expect(distributions[0]).toEqual(uploadedDocument.distribution[0])
    expect(distributions[1]).toEqual({
      ...uploadedDocument.distribution[1],
      sha256: 'published-checksum-value',
    })
  })

  it('projects and edits multiple record sets independently', () => {
    const uploadedDocument = {
      '@type': 'sc:Dataset',
      recordSet: [
        {
          '@id': 'first.csv',
          customProperty: 'first-value',
          field: [{ '@id': 'first.csv/id', dataType: ['sc:Integer'], name: 'id' }],
          name: 'first.csv',
        },
        {
          '@id': 'second.csv',
          customProperty: 'second-value',
          field: [{
            '@id': 'second.csv/value',
            dataType: ['sc:Text'],
            description: 'Original description',
            name: 'value',
            source: {
              extract: { column: 'value' },
              fileObject: { '@id': 'second.csv_fileobject' },
            },
          }],
          name: 'second.csv',
        },
      ],
    }
    const projected = datasetUIStateDraftFromCroissantFile(
      uploadedDocument,
      { ...emptyDataset, mode: 'upload' },
      'dataset.jsonld',
    )

    expect(projected.recordSets.map((recordSet) => recordSet.name)).toEqual([
      'first.csv',
      'second.csv',
    ])
    const submitted = datasetDraftToDocument({
      ...projected,
      recordSets: projected.recordSets.map((recordSet, index) => index === 1
        ? {
          ...recordSet,
          fields: recordSet.fields.map((field) => ({
            ...field,
            description: 'Edited description',
          })),
        }
        : recordSet),
      uploadedDirtyFields: ['fields'],
    })
    const recordSets = submitted.recordSet as Record<string, unknown>[]

    expect(recordSets[0]).toEqual(uploadedDocument.recordSet[0])
    expect(recordSets[1]).toMatchObject({
      '@id': 'second.csv',
      customProperty: 'second-value',
      field: [{
        '@id': 'second.csv/value',
        description: 'Edited description',
        source: {
          extract: { column: 'value' },
          fileObject: { '@id': 'second.csv_fileobject' },
        },
      }],
    })
  })
})

describe('generated Croissant metadata', () => {
  it('preserves additional distributions and record sets while applying form values', () => {
    const generatedDocument = {
      distribution: [
        { '@id': 'first.csv', '@type': 'cr:FileObject', name: 'first.csv' },
        { '@id': 'second.csv', '@type': 'cr:FileObject', name: 'second.csv' },
      ],
      recordSet: [
        { '@id': 'first-records', field: [], name: 'First records' },
        { '@id': 'second-records', field: [], name: 'Second records' },
      ],
    }
    const draft = datasetUIStateDraftFromCroissantFile(
      generatedDocument,
      {
        ...emptyDataset,
        contentUrl: 'https://example.org/first.csv',
        mode: 'generate',
        name: 'Edited dataset title',
      },
    )

    const submitted = datasetDraftToDocument(draft)

    expect(submitted.name).toBe('Edited dataset title')
    expect(submitted.distribution).toHaveLength(2)
    expect((submitted.distribution as Record<string, unknown>[])[1]?.['@id']).toBe('second.csv')
    expect(submitted.recordSet).toHaveLength(2)
    expect((submitted.recordSet as Record<string, unknown>[])[1]?.['@id']).toBe('second-records')
  })
})

it('retains the descriptive unnamed-column placeholder without fabricating an extract rule', () => {
  const original = {
    name: 'Rhea table',
    distribution: [{ '@id': 'file_1', '@type': 'cr:FileObject', name: 'data.tsv' }],
    recordSet: [{ '@id': 'records', name: 'records', field: [{
      '@id': 'records/unnamed', name: 'Unnamed_column_1', dataType: 'sc:Integer',
      description: 'Column 1 has a blank header in the original file. The field name is a generated placeholder; no executable column extraction is specified.',
      source: { fileObject: { '@id': 'file_1' } },
    }] }],
  }
  const draft = datasetUIStateDraftFromCroissantFile(original, emptyDataset)
  const output = datasetDraftToDocument(draft)
  const recordSet = (output.recordSet as Array<{ field: Array<{ source: Record<string, unknown>; description: string }> }>)[0]
  expect(recordSet.field[0].source).toEqual({ fileObject: { '@id': 'file_1' } })
  expect(recordSet.field[0].source).not.toHaveProperty('extract')
  expect(recordSet.field[0].description).toContain('generated placeholder')
})
