import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DatasetSourceInput } from './MetadataGeneratorFields'
import type { DatasetSourceSelection } from './types'

function renderSelection(selection: DatasetSourceSelection) {
  return renderToStaticMarkup(<DatasetSourceInput selection={selection} onChange={() => {}} />)
}

describe('source file checklist', () => {
  it('shows a TXT delimiter control and parsed preview without renaming the original', () => {
    const markup = renderSelection({ kind: 'file', name: 'human-sMOL.txt', entries: [{
      file: new File(['id\tname\n1\tone\n'], 'human-sMOL.txt'), relativePath: 'human-sMOL.txt',
      txtInspection: { format: 'tsv', detected: true, preview: [['id', 'name'], ['1', 'one']] },
    }] })
    expect(markup).toContain('Separator for human-sMOL.txt')
    expect(markup).toContain('value="tsv" selected=""')
    expect(markup).toContain('Detected separator.')
    expect(markup).toContain('2 columns.')
    expect(markup).toContain('Preview of human-sMOL.txt')
    expect(markup).toContain('Your original filename is preserved.')
  })

  it('shows an ambiguous TXT error, while excluded files have no parsing controls', () => {
    const entry = {
      file: new File(['a,b\tc\n1,2\t3\n'], 'data.txt'), relativePath: 'data.txt',
      txtInspection: { detected: false, preview: [], error: 'Choose the separator to read this table.' },
    }
    const markup = renderSelection({ kind: 'file', name: 'data.txt', entries: [entry] })
    expect(markup).toContain('Choose the separator to read this table.')
    expect(renderSelection({ kind: 'file', name: 'data.txt', entries: [{ ...entry, excluded: true }] })).not.toContain('Separator for')
  })

  it('shows paths, checked state and the included count for folder selections', () => {
    const file = new File(['id\n1'], 'actions.tsv')
    const markup = renderSelection({ kind: 'folder', name: 'STITCH', entries: [
      { file, relativePath: 'actions.tsv' },
      { file, relativePath: 'nested/links.tsv', excluded: true },
    ] })
    expect(markup).toContain('actions.tsv</span>')
    expect(markup).toContain('nested/links.tsv</span>')
    expect(markup).toContain('1 of 2 files included.')
    expect(markup.match(/type="checkbox"/g)).toHaveLength(2)
    expect(markup.match(/checked=""/g)).toHaveLength(1)
  })

  it('keeps an excluded single file visible with an actionable empty-selection message', () => {
    const markup = renderSelection({ kind: 'file', name: 'actions.tsv', entries: [
      { file: new File(['id\n1'], 'actions.tsv'), relativePath: 'actions.tsv', excluded: true },
    ] })
    expect(markup).toContain('actions.tsv</span>')
    expect(markup).not.toContain('checked=""')
    expect(markup).toContain('Select at least one source file to include.')
  })
})
