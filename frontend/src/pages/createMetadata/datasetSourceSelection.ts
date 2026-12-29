import type { DatasetSourceSelection } from './types'
import type { TextFormat } from './tabularText'

export function setSourceTextFormat(selection: DatasetSourceSelection, index: number, format?: TextFormat): DatasetSourceSelection {
  return {
    ...selection,
    entries: selection.entries.map((entry, entryIndex) => entryIndex === index
      ? { ...entry, txtOverride: format, txtInspection: undefined }
      : entry),
  }
}

export function includedSourceEntries(selection: DatasetSourceSelection) {
  return selection.entries.filter((entry) => !entry.excluded)
}

export function setSourceEntryIncluded(
  selection: DatasetSourceSelection,
  index: number,
  included: boolean,
): DatasetSourceSelection {
  return {
    ...selection,
    entries: selection.entries.map((entry, entryIndex) => (
      entryIndex === index ? { ...entry, excluded: !included } : entry
    )),
  }
}

export function selectionFromFile(file: File): DatasetSourceSelection {
  return {
    entries: [{ file, relativePath: file.name }],
    kind: 'file',
    name: file.name,
  }
}

export function selectionFromFolderFiles(files: FileList): DatasetSourceSelection {
  const selected = Array.from(files)
  if (!selected.length) throw new Error('The selected folder is empty.')

  const firstPath = selected[0].webkitRelativePath
  const rootName = firstPath.split('/')[0]
  if (!rootName) {
    throw new Error('The browser did not provide the selected folder path.')
  }

  return {
    entries: selected.map((file) => ({
      file,
      relativePath: stripRoot(file.webkitRelativePath, rootName),
    })),
    kind: 'folder',
    name: rootName,
  }
}

function stripRoot(path: string, expectedRoot: string): string {
  const [root, ...relativeParts] = path.split('/')
  if (root !== expectedRoot || !relativeParts.length) {
    throw new Error('The folder selection contains inconsistent paths.')
  }
  return relativeParts.join('/')
}

/** Ignore inspection progress; only a source or interpretation change requires regeneration. */
export function sameSourceFiles(a?: DatasetSourceSelection, b?: DatasetSourceSelection): boolean {
  if (!a || !b) return a === b
  return a.kind === b.kind && a.name === b.name && a.entries.length === b.entries.length
    && a.entries.every((entry, index) => {
      const other = b.entries[index]
      return other && entry.file === other.file && entry.relativePath === other.relativePath
        && Boolean(entry.excluded) === Boolean(other.excluded)
    })
}

export function sameSourceInterpretation(a?: DatasetSourceSelection, b?: DatasetSourceSelection): boolean {
  return sameSourceFiles(a, b) && (!a || !b || a.entries.every((entry, index) => entry.txtOverride === b.entries[index].txtOverride))
}
