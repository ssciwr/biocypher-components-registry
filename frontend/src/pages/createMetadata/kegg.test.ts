import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { inspectRheaFile, looksLikeRhea } from './kegg'
import { inspectTextFile } from './tabularText'
import sharedCases from '../../../../tests/fixtures/kegg/cases.json?raw'

const cases = JSON.parse(sharedCases) as { name: string; valid: boolean; text: string }[]
const record = (id: string, value: string) => `ENTRY       RHEA:${id}\nDEFINITION  ${value}\nEQUATION    CHEBI:1 => CHEBI:2\n///\n`

describe('complete browser Rhea inspection', () => {
  it.skipIf(!process.env.RHEA_SOURCE)('matches the complete verified release-131 corpus', async () => {
    const bytes = await readFile(process.env.RHEA_SOURCE!)
    const result = await inspectRheaFile(new File([bytes], 'rhea-reactions.txt'))
    expect(result).toMatchObject({ totalRecords: 65080, uniqueIdentifiers: 65080,
      duplicateIdentifiers: 0, missingIdentifiers: 0, structuralIssues: 0,
      sha256: 'c02e3eace93462985ffa0729b2174112b7fda0a7d9903db9a292e2262923fac9' })
    expect(result.fields).toEqual([
      { name: 'ENTRY', present: 65080, nonblank: 65080 },
      { name: 'DEFINITION', present: 65080, nonblank: 65080 },
      { name: 'EQUATION', present: 65080, nonblank: 65080 },
      { name: 'ENZYME', present: 7347, nonblank: 7347 },
    ])
    expect(result.sample.size).toBeLessThanOrEqual(768 * 1024)
    if (process.env.RHEA_SAMPLE_OUTPUT) await writeFile(process.env.RHEA_SAMPLE_OUTPUT, new Uint8Array(await result.sample.arrayBuffer()))
  })
  it.each(cases)('agrees with server grammar: $name', async ({ text, valid }) => {
    const result = await inspectRheaFile(new File([text], 'rhea.txt'))
    expect(result.structuralIssues === 0).toBe(valid)
  })

  it('distinguishes identifier groups, identical repeats and conflicting content', async () => {
    const text = record('0001', 'original  ') + record('0001', 'original  ')
      + record('0001', 'changed') + record('0002', 'other')
    const result = await inspectRheaFile(new File([text], 'rhea.txt'))
    expect(result).toMatchObject({ complete: true, totalRecords: 4, uniqueIdentifiers: 2,
      duplicateIdentifiers: 1, duplicateOccurrences: 2, identicalRepeats: 1, conflictingIdentifiers: 1, structuralIssues: 0 })
    expect(result.sha256).toBe(createHash('sha256').update(text).digest('hex'))
    expect(result.diagnostics.map(issue => issue.entry)).toEqual(['RHEA:0001', 'RHEA:0001'])
  })

  it('keeps scanning beyond sample capacity and retains a late sparse-field witness', async () => {
    const prefix = Array.from({ length: 6000 }, (_, i) => record(String(i), 'x'.repeat(160))).join('')
    const text = prefix + 'ENTRY       RHEA:90000\nENZYME      1.2.3.4\n            2.3.4.5  \n///\n'
    const progress: number[] = []
    const result = await inspectRheaFile(new File([text], 'rhea.txt'), p => progress.push(p.bytesRead))
    expect(result.totalRecords).toBe(6001)
    expect(result.uniqueIdentifiers).toBe(6001)
    expect(result.fields.find(f => f.name === 'ENZYME')).toMatchObject({ present: 1, nonblank: 1 })
    expect(result.sample.size).toBeLessThanOrEqual(768 * 1024)
    const sample = await result.sample.text()
    expect(sample).toContain('ENTRY       RHEA:90000\nENZYME      1.2.3.4\n            2.3.4.5  \n///\n')
    expect((await inspectRheaFile(new File([sample], 'sample.txt'))).totalRecords).toBeLessThan(6001)
    expect(result.totalRecords).toBe(6001) // Sample inspection cannot overwrite full-file results.
    expect(progress.at(-1)).toBe(new TextEncoder().encode(text).length)
  })

  it('distinguishes absent from present-but-blank fields and counts repeated labels once per record', async () => {
    const result = await inspectRheaFile(new File([
      record('1', 'first') + 'ENTRY       RHEA:2\nCUSTOM      \nCUSTOM      populated\nEMPTY       \n///\n',
    ], 'rhea.txt'))
    expect(result.fields.find(f => f.name === 'CUSTOM')).toMatchObject({ present: 1, nonblank: 1 })
    expect(result.fields.find(f => f.name === 'EMPTY')).toMatchObject({ present: 1, nonblank: 0 })
  })

  it('detects Rhea without adding statistics to tabular TXT', async () => {
    expect(looksLikeRhea(cases[0].text)).toBe(true)
    const rhea = await inspectTextFile(new File([cases[0].text], 'rhea.txt'))
    expect(rhea.format).toBe('kegg')
    expect(rhea.preview).toEqual([])
    const tabular = await inspectTextFile(new File(['id\tvalue\n01\ttext\n'], 'table.txt'))
    expect(tabular.format).toBe('tsv')
    expect(tabular.kegg).toBeUndefined()
  })

  it('marks invalid UTF-8 as an incomplete inspection', async () => {
    const file = new File([record('1', 'good'), new Uint8Array([255])], 'rhea.txt')
    expect((await inspectTextFile(file)).error).toBeTruthy()
  })

  it('rejects a record larger than the artifact budget', async () => {
    await expect(inspectRheaFile(new File([record('1', 'x'.repeat(1024 * 1024))], 'large.txt'))).rejects.toThrow('1 MiB')
  })
})
