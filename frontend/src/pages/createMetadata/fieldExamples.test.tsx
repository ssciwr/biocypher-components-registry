import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DatasetDetailsEditor } from './MetadataGeneratorFields'
import { emptyDataset } from './options'
import type { DatasetDraft } from './types'
import { datasetDraftToDocument, datasetUIStateDraftFromCroissantFile, emptyDatasetManualField } from './utils'

describe.each(['generate', 'upload'] as const)('%s dataset examples', (mode) => {
  it('displays source values and preserves all examples after deleting descriptions', () => {
    const examples = [['0007'], [0], [false], ['  α\nvalue  ', 'second'], undefined]
    const document = {
      '@type': 'sc:Dataset', name: 'Example',
      distribution: [{ '@id': 'file', contentUrl: 'data.csv' }],
      recordSet: [{ '@id': 'records', name: 'records', field: examples.map((value, index) => ({
        '@id': `records/${index}`, name: `column${index}`, dataType: 'sc:Text',
        description: 'Generated description', ...(value ? { examples: value } : {}),
        source: { fileObject: { '@id': 'file' }, extract: { column: `column${index}` } },
      })) }],
    }
    const draft = datasetUIStateDraftFromCroissantFile(document, { ...emptyDataset, mode })
    const markup = renderToStaticMarkup(<DatasetDetailsEditor
      dataset={draft} datasetManualField={emptyDatasetManualField()} licenseOptions={[]}
      onAddManualField={() => {}} onChange={() => {}} onDistributionChange={() => {}}
      onFieldChange={() => {}} onManualFieldChange={() => {}} onRemoveField={() => {}}
      onRecordSetNameChange={() => {}}
    />)
    expect(markup).toContain('>0007</span>')
    expect(markup).toContain('>0</span>')
    expect(markup).toContain('>false</span>')
    expect(markup).toContain('No example found')
    expect(markup).toContain('Examples are observed source values')
    const edited: DatasetDraft = {
      ...draft, uploadedDirtyFields: ['fields'],
      fields: draft.fields.map(field => ({ ...field, description: '' })),
      recordSets: draft.recordSets.map(rs => ({ ...rs, fields: rs.fields.map(field => ({ ...field, description: '' })) })),
    }
    const exported = datasetDraftToDocument(edited)
    const fields = (exported.recordSet as Array<{ field: Array<Record<string, unknown>> }>)[0]!.field
    expect(fields.map(field => field.examples)).toEqual(examples)
    expect(fields.every(field => !field.description)).toBe(true)
  })
})
