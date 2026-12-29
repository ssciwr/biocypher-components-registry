import { describe, expect, it } from 'vitest'
import { inspectText, inspectTextFile, TEXT_DETECTION_BYTES } from './tabularText'
import sharedCases from '../../../../tests/fixtures/tabular_txt/cases.json?raw'
import type { TextFormat } from './tabularText'

describe('tabular TXT interpretation', () => {
  it.each(JSON.parse(sharedCases) as { name: string; format: TextFormat; text: string; valid: boolean }[])('agrees with server fixtures: $name', ({ format, text, valid }) => {
    expect(!inspectText(text.replace(/^\uFEFF/, ''), false, format).error).toBe(valid || text === 'id,\n1,2\n')
  })
  it.each([['csv', ','], ['tsv', '\t']] as const)('detects %s with quoted separators and multiline cells', (format, delimiter) => {
    const result = inspectText(`id${delimiter}note\r\n0007${delimiter}"first${delimiter}second\nthird"\r\n`, false)
    expect(result.format).toBe(format)
    expect(result.preview[1]).toEqual(['0007', `first${delimiter}second\nthird`])
  })

  it('requires selection when both interpretations fit', () => {
    const text = 'a,b\tc\n1,2\t3\n'
    expect(inspectText(text, false).format).toBeUndefined()
    expect(inspectText(text, false, 'csv').preview[0]).toEqual(['a', 'b\tc'])
    expect(inspectText(text, false, 'tsv').preview[0]).toEqual(['a,b', 'c'])
  })

  it.each([
    ['prose\nand more prose\n', 'column headers'],
    ['id,id\n1,2\n', 'column headers'],
    ['id,note\n', 'data record'],
    ['id,note\n1,2,3\n', 'different numbers'],
    ['id,note\n1,"unfinished', 'quoting'],
    ['id,note\n1,\0binary\n', 'binary'],
  ])('rejects invalid text %j', (text, message) => {
    expect(inspectText(text, false, 'csv').error).toContain(message)
  })

  it('does not reject a partial quoted final record in a bounded prefix', () => {
    const result = inspectText('id,note\n1,done\n2,"unfinished', true, 'csv')
    expect(result.error).toBeUndefined()
    expect(result.preview).toEqual([['id', 'note'], ['1', 'done']])
  })

  it('rejects invalid UTF-8 but permits a BOM without changing source bytes', async () => {
    const file = new File(['\uFEFFid\tnote\r\n0007\tα\r\n'], 'table.txt')
    expect((await inspectTextFile(file)).preview[0]).toEqual(['id', 'note'])
    expect(new Uint8Array(await file.arrayBuffer()).slice(0, 3)).toEqual(new Uint8Array([239, 187, 191]))
    expect((await inspectTextFile(new File([new Uint8Array([255])], 'bad.txt'))).error).toContain('UTF-8')
  })

  it('bounds detection and leaves an incomplete Unicode suffix pending', async () => {
    const prefix = 'id,note\n1,done\n2,'
    const file = new File([prefix + 'x'.repeat(TEXT_DETECTION_BYTES - prefix.length - 1) + 'αtail'], 'large.txt')
    const result = await inspectTextFile(file)
    expect(result.format).toBe('csv')
    expect(result.error).toBeUndefined()
  })
})

describe('mismatched and unnamed source columns', () => {
  it('detects comma-separated content in a TSV-named file without changing it', async () => {
    const contents = 'id,name\n1,Alice\n'
    const file = new File([contents], 'data.tsv')
    const result = await inspectTextFile(file)
    expect(result.format).toBe('csv')
    expect(result.preview).toEqual([['id', 'name'], ['1', 'Alice']])
    expect(file.name).toBe('data.tsv')
    expect(await file.text()).toBe(contents)
  })

  it('keeps single-column CSV and TSV files usable', async () => {
    expect((await inspectTextFile(new File(['id\n1\n'], 'table.csv'))).format).toBe('csv')
    expect((await inspectTextFile(new File(['id\n1\n'], 'table.tsv'))).format).toBe('tsv')
  })

  it('detects and previews an unnamed index without blocking generation', () => {
    const result = inspectText(',RHEA_ID,DIRECTION,MASTER_ID,ID\n0,1,LR,1,P12345\n', false)
    expect(result.format).toBe('csv')
    expect(result.preview[0]).toEqual(['', 'RHEA_ID', 'DIRECTION', 'MASTER_ID', 'ID'])
    expect(result.error).toBeUndefined()
    expect(result.warning).toContain('placeholder')
    expect(result.warning).toContain('automatic extraction and examples will be unavailable')
  })
})
