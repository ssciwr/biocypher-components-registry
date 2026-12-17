import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'
import { createColumnCoverageSample } from './columnCoverageSample'
import { createGzipSample } from './gzipSampling'

function chunked(text: string, chunkSize = 17): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let offset = 0
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) controller.close()
      else {
        controller.enqueue(bytes.slice(offset, offset + chunkSize))
        offset += chunkSize
      }
    },
  })
}
function values(text: string, delimiter: ',' | '\t') {
  return Papa.parse<Record<string, string>>(text, { header: true, delimiter, skipEmptyLines: true }).data
}

describe.each([['csv', ','], ['tsv', '\t']] as const)('%s column coverage', (format, delimiter) => {
  it('finds sparse values after the prefix budget and retains original row order', async () => {
    const source = Papa.unparse([
      ['id', 'rare', 'empty', 'text'], ['0007', '', '', 'α\nquoted "value"'],
      ...Array.from({ length: 300 }, (_, index) => [String(index), '', '', 'prefix']),
      ['last', '  late value  ', '', 'tail'],
    ], { delimiter })
    const sample = await createColumnCoverageSample(chunked(source), format, 150)
    const rows = values(await sample.text(), delimiter)
    expect(sample.size).toBeLessThanOrEqual(150)
    expect(rows[0]!.id).toBe('0007')
    expect(rows[0]!.text).toBe('α\nquoted "value"')
    expect(rows.find(row => row.rare.trim())!.rare).toBe('  late value  ')
    expect(rows.every(row => row.empty === '')).toBe(true)
    expect(rows.at(-1)!.id).toBe('last')
  })
  it.each(['\n', '\r\n', '\r'])('handles %j newlines and byte-split Unicode and quotes', async (newline) => {
    const source = '\uFEFF' + Papa.unparse([
      ['id', 'text'], ['0', 'α' + delimiter + 'β\n"quoted"'], ['1', 'tail'],
    ], { delimiter, newline }) + newline
    const sample = await createColumnCoverageSample(chunked(source, 1), format)
    expect(values(await sample.text(), delimiter)).toEqual([
      { id: '0', text: 'α' + delimiter + 'β\n"quoted"' }, { id: '1', text: 'tail' },
    ])
  })
  it('fails explicitly when required example rows cannot fit', async () => {
    const source = Papa.unparse([['id', 'rare'], ['0', ''], ['1', 'x'.repeat(100)]], { delimiter })
    await expect(createColumnCoverageSample(chunked(source), format, 50)).rejects.toThrow('budget')
  })
})
it('finds sparse values beyond the old 8 MiB gzip scan limit', async () => {
  const source = 'id,rare,empty,text\n' + ('1,,,' + 'x'.repeat(1000) + '\n').repeat(8500) + '2,late,,tail\n'
  const compressed = await new Response(new Blob([source]).stream().pipeThrough(new CompressionStream('gzip'))).blob()
  const sample = await createGzipSample(new File([compressed], 'data.csv.gz'), 'csv')
  const text = await new Response(sample.stream().pipeThrough(new DecompressionStream('gzip'))).text()
  expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(768 * 1024)
  const rows = values(text, ',')
  expect(rows.find(row => row.rare)!.rare).toBe('late')
  expect(rows.every(row => row.empty === '')).toBe(true)
})
it('rejects unterminated quoted records instead of reporting an empty column', async () => {
  await expect(createColumnCoverageSample(chunked('id,rare\n1,"unfinished'), 'csv')).rejects.toThrow('quoting')
})
