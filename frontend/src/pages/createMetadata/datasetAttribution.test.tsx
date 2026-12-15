import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CreatorEditor, DatasetGenerateEditor } from './MetadataGeneratorFields'
import { emptyDataset, emptyDatasetCreator, licenseOptions } from './options'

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
