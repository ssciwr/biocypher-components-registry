import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DatasetDetailsEditor } from './MetadataGeneratorFields'
import { inspectRheaFile } from './kegg'
import { isRheaRecordSet, rheaRecordSource } from './keggRecordStructure'
import { emptyDataset } from './options'
import { datasetDraftToDocument, datasetUIStateDraftFromCroissantFile, emptyDatasetManualField } from './utils'
import type { DatasetDraft } from './types'

const text = 'ENTRY       RHEA:1\nDEFINITION  first reaction\nENZYME      1.2.3.4\n///\nENTRY       RHEA:2\nDEFINITION  second reaction\n///\n'

async function fixture() {
  const file = new File([text], 'rhea.txt')
  const inspection = await inspectRheaFile(file)
  const document = {
    '@type': 'sc:Dataset', name: 'Rhea',
    distribution: [{ '@id': 'rhea-file', name: file.name, encodingFormat: 'text/plain', sha256: inspection.sha256 }],
    recordSet: [{ '@id': 'rhea', name: 'rhea-reactions',
      description: 'Rhea reaction records in KEGG text format, separated by ///. Field source links identify the original file.',
      field: ['ENTRY', 'DEFINITION', 'ENZYME'].map((name, index) => ({
        '@id': `rhea/${name}`, name, dataType: 'sc:Text', description: `Description of ${name}`,
        examples: [['RHEA:1'], ['first reaction'], ['1.2.3.4']][index],
        source: { fileObject: { '@id': 'rhea-file' } },
      })),
    }],
  }
  const draft = datasetUIStateDraftFromCroissantFile(document, { ...emptyDataset, id: 'rhea',
    sourceSelection: { kind: 'file', name: file.name, entries: [
      { file, relativePath: file.name, txtInspection: { format: 'kegg', detected: true, preview: [], kegg: inspection } },
    ] },
  })
  return { draft, document, inspection }
}

function render(dataset: DatasetDraft) {
  return renderToStaticMarkup(<DatasetDetailsEditor
    dataset={dataset} datasetManualField={emptyDatasetManualField()} licenseOptions={[]}
    onAddManualField={() => {}} onChange={() => {}} onDistributionChange={() => {}}
    onFieldChange={() => {}} onManualFieldChange={() => {}} onRemoveField={() => {}}
    onRecordSetNameChange={() => {}}
  />)
}

describe('KEGG record structure review', () => {
  it('replaces column controls with read-only structure, examples and complete browser coverage', async () => {
    const { draft } = await fixture()
    const markup = render(draft)
    expect(markup).toContain('KEGG record structure')
    expect(markup).toContain('Edit descriptions')
    expect(markup).toContain('50.0%') // ENZYME occurs in one of two full-source records.
    expect(markup).toContain('Total complete records')
    expect(markup).toContain('Observed examples from the uploaded artifact.')
    expect(markup).toMatch(/<details><summary[^>]*>Show observed examples/)
    expect(markup).toMatch(/<details><summary[^>]*>View full-file inspection statistics/)
    for (const control of ['Field entries', 'Column name for', 'Data type for', 'Remove ENTRY', 'Record set name', 'Manual fields']) {
      expect(markup).not.toContain(control)
    }
  })

  it('retains the KEGG view after restoring a draft without inventing full-source statistics', async () => {
    const { draft } = await fixture()
    expect(draft.recordSets[0]?.sourceFormat).toBe('rhea-kegg')
    const restored = { ...draft, sourceSelection: undefined }
    const markup = render(restored)
    expect(markup).toContain('KEGG record structure')
    expect(markup).toContain('Full-file browser statistics are unavailable in this session.')
    expect(markup).not.toContain('50.0%')
    expect(markup).not.toContain('Total complete records')
    // Older saved drafts have no source-format marker.
    expect(isRheaRecordSet(restored, { ...restored.recordSets[0]!, sourceFormat: undefined })).toBe(true)
  })

  it('exports description edits while preserving original tags, types, sources and examples', async () => {
    const { draft, document } = await fixture()
    const edited = { ...draft, recordSets: draft.recordSets.map(recordSet => ({ ...recordSet,
      fields: recordSet.fields.map(field => field.name === 'ENZYME'
        ? { ...field, description: 'EC numbers associated with this reaction' } : field),
    })) }
    const exported = datasetDraftToDocument(edited)
    expect(exported.recordSet).toEqual([{ ...document.recordSet[0],
      field: document.recordSet[0]!.field.map(field => field.name === 'ENZYME'
        ? { ...field, description: 'EC numbers associated with this reaction' } : field),
    }])
    expect(JSON.stringify(exported)).not.toContain('sourceFormat')
    expect(JSON.stringify(exported)).not.toContain('totalRecords')
  })

  it('matches inspection to the referenced source even when resource and selection order differ', async () => {
    const { draft, inspection } = await fixture()
    const other = { ...draft.distributions[0]!, id: 'other-file', sha256: 'b'.repeat(64) }
    const reordered = { ...draft, distributions: [other, ...draft.distributions] }
    expect(rheaRecordSource(reordered, reordered.recordSets[0]).inspection).toBe(inspection)
    expect(rheaRecordSource(reordered, { ...reordered.recordSets[0]!, sourceFileLabel: 'other-file' }).inspection).toBeUndefined()
  })

  it('keeps the existing field editor for a tabular TXT with an ENTRY column', async () => {
    const { document } = await fixture()
    const table = { ...document, recordSet: [{ ...document.recordSet[0], description: 'Tabular records',
      field: document.recordSet[0]!.field.map(field => ({ ...field,
        source: { ...field.source, extract: { column: field.name } },
      })),
    }] }
    const draft = datasetUIStateDraftFromCroissantFile(table, { ...emptyDataset, id: 'table' })
    const markup = render(draft)
    expect(markup).toContain('Field entries')
    expect(markup).toContain('Column name for ENTRY')
    expect(markup).toContain('Manual fields')
    expect(markup).not.toContain('KEGG record structure')
  })
})
