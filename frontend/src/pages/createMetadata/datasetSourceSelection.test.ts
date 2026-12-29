import { describe, expect, it } from 'vitest'
import { includedSourceEntries, sameSourceInterpretation, selectionFromFile, selectionFromFolderFiles, setSourceEntryIncluded, setSourceTextFormat } from './datasetSourceSelection'

describe('dataset source selection', () => {
  it('invalidates TXT previews on separator change while preserving original files and other entries', () => {
    const file = new File(['id\tname\n1\tone\n'], 'table.txt')
    const selection = selectionFromFile(file)
    selection.entries[0].txtInspection = { format: 'tsv', detected: true, preview: [['id', 'name']] }
    const changed = setSourceTextFormat(selection, 0, 'csv')
    expect(changed.entries[0].txtInspection).toBeUndefined()
    expect(changed.entries[0].txtOverride).toBe('csv')
    expect(changed.entries[0].file).toBe(file)
    expect(changed.entries[0].relativePath).toBe('table.txt')
    expect(selection.entries[0].txtInspection?.format).toBe('tsv')
    expect(setSourceTextFormat(changed, 0).entries[0].txtOverride).toBeUndefined()
  })

  it('includes files by default and allows exclusion and reselection without losing paths', () => {
    const file = new File(['id\n1'], 'first.csv')
    const selection = { kind: 'folder' as const, name: 'dataset', entries: [
      { file, relativePath: 'first.csv' },
      { file, relativePath: 'nested/first.csv' },
    ] }
    expect(includedSourceEntries(selection)).toHaveLength(2)
    const excluded = setSourceEntryIncluded(selection, 1, false)
    expect(includedSourceEntries(excluded).map(entry => entry.relativePath)).toEqual(['first.csv'])
    expect(excluded.entries).toHaveLength(2)
    expect(selection.entries[1]).not.toHaveProperty('excluded')
    expect(includedSourceEntries(setSourceEntryIncluded(excluded, 1, true))).toHaveLength(2)
  })

  it('creates a single-file selection', () => {
    const file = new File(['id,name\n1,Alice\n'], 'people.csv', { type: 'text/csv' })

    expect(selectionFromFile(file)).toEqual({
      entries: [{ file, relativePath: 'people.csv' }],
      kind: 'file',
      name: 'people.csv',
    })
  })

  it('creates a folder selection from a browser directory picker', () => {
    const first = new File(['id\n1\n'], 'first.csv')
    const second = new File(['id\n2\n'], 'second.csv')
    Object.defineProperty(first, 'webkitRelativePath', { value: 'dataset/first.csv' })
    Object.defineProperty(second, 'webkitRelativePath', { value: 'dataset/nested/second.csv' })

    const selection = selectionFromFolderFiles([first, second] as unknown as FileList)

    expect(selection.kind).toBe('folder')
    expect(selection.name).toBe('dataset')
    expect(selection.entries.map((entry) => entry.relativePath)).toEqual([
      'first.csv',
      'nested/second.csv',
    ])
  })
})


it('distinguishes source changes from inspection updates', () => {
  const file = new File(['id,name\n1,Alice\n'], 'table.tsv')
  const initial = selectionFromFile(file)
  const inspected = { ...initial, entries: [{ ...initial.entries[0], txtInspection: { format: 'csv' as const, detected: true, preview: [['id', 'name']] } }] }
  expect(sameSourceInterpretation(initial, inspected)).toBe(true)
  expect(sameSourceInterpretation(initial, setSourceTextFormat(inspected, 0, 'tsv'))).toBe(false)
  expect(sameSourceInterpretation(initial, selectionFromFile(new File(['id,name\n1,Alice\n'], 'table.tsv')))).toBe(false)
  expect(sameSourceInterpretation(initial, undefined)).toBe(false)
})
