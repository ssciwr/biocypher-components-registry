import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  artifactModeForSize,
  generateDatasetFromSelection,
  requestAdmissionWithRetry,
  serializeDelimitedRow,
  sourceFormat,
  waitForGeneration,
} from './datasetUpload'
import { createGzipSample } from './gzipSampling'
import { emptyDataset } from './options'
import { inspectRheaFile } from './kegg'

describe('browser dataset preparation', () => {
  it('uploads cached complete-record KEGG samples without sending full-file statistics', async () => {
    vi.useFakeTimers()
    const text = Array.from({ length: 6000 }, (_, id) => `ENTRY       RHEA:${id}\nDEFINITION  ${'x'.repeat(160)}\n///\n`).join('')
    const file = new File([text], 'rhea-reactions.txt')
    const kegg = await inspectRheaFile(file)
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: { id: string; sha256: string } }) => void
      postMessage({ id }: { id: string }) { this.onmessage?.({ data: { id, sha256: 'a'.repeat(64) } }) }
      terminate() {}
    })
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
      url === '/api/v1/metadata/upload-sessions' ? { kind: 'session', session_id: 'test', token: 'token' }
        : url.endsWith('/test') ? { status: 'complete', result: { metadata: {}, warnings: [] } } : { status: 'ok' },
    ), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const pending = generateDatasetFromSelection({ ...emptyDataset,
      creators: [{ id: 'group', name: 'Group', creatorType: 'Organization', affiliation: '', email: '', orcid: '', url: '' }],
      sourceSelection: { kind: 'file', name: file.name, entries: [{ file, relativePath: file.name,
        txtInspection: { format: 'kegg', detected: true, preview: [], kegg },
      }] },
    })
    await vi.runAllTimersAsync()
    await pending
    const admission = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    const inventory = JSON.parse(admission)
    expect(inventory.entries[0]).toMatchObject({ logical_format: 'kegg', strategy: 'kegg-complete-records-v1', artifact_mode: 'sample', original_size: file.size })
    expect(admission).not.toContain('totalRecords')
    expect(admission).not.toContain('duplicateIdentifiers')
    const artifact = fetchMock.mock.calls.find(([url]) => url.includes('/artifacts/')) as unknown as [string, RequestInit]
    expect(artifact[1].body).toBe(kegg.sample)
    expect((artifact[1].headers as Record<string, string>)['X-Original-SHA256']).toBe(kegg.sha256)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('rejects an empty included selection before reading files or contacting the server', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(generateDatasetFromSelection({ ...emptyDataset, sourceSelection: {
      kind: 'file', name: 'data.csv', entries: [
        { file: new File(['id\n1'], 'data.csv'), relativePath: 'data.csv', excluded: true },
      ],
    } })).rejects.toThrow('Select at least one source file to include.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uploads and describes only included files, ignoring excluded unsupported files', async () => {
    vi.useFakeTimers()
    const hashedFiles: string[] = []
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: { id: string; sha256: string } }) => void
      postMessage({ id, blob }: { id: string; blob: File }) {
        hashedFiles.push(blob.name)
        this.onmessage?.({ data: { id, sha256: 'a'.repeat(64) } })
      }
      terminate() {}
    })
    const metadata = { name: 'Included dataset' }
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
      url === '/api/v1/metadata/upload-sessions'
        ? { kind: 'session', session_id: 'session-1', token: 'token' }
        : url.endsWith('/session-1')
          ? { status: 'complete', result: { metadata, warnings: [] } }
          : { status: 'ok' },
    ), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const pending = generateDatasetFromSelection({ ...emptyDataset,
      sourceRelation: 'copy', sourceUrl: 'https://example.org/parent',
      creators: [
        { id: 'creator', name: 'Example', creatorType: 'Organization', affiliation: '', email: '', orcid: '', url: '', role: 'creator' },
        { id: 'publisher', name: 'Publisher', creatorType: 'Organization', affiliation: '', email: '', orcid: '', url: '', role: 'publisher' },
        { id: 'upstream', name: 'Jon', creatorType: 'Person', affiliation: '', email: '', orcid: '', url: '', role: 'upstream_creator' },
      ],
      sourceSelection: { kind: 'folder', name: 'STITCH', entries: [
        { file: new File(['id\tname\n1\tone'], 'actions.tsv'), relativePath: 'nested/actions.tsv', txtInspection: { format: 'tsv', detected: true, preview: [['id', 'name'], ['1', 'one']] } },
        { file: new File(['citation'], 'citation.bibtex'), relativePath: 'citation.bibtex', excluded: true },
      ] },
    })
    await vi.runAllTimersAsync()
    await expect(pending).resolves.toEqual({ metadata, warnings: [] })
    const inventory = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(inventory.entries).toHaveLength(1)
    expect(inventory.entries[0].relative_path).toBe('nested/actions.tsv')
    expect(inventory.generation.creators.map((person: { name: string; role: string }) => [person.name, person.role])).toEqual([['Example', 'creator'], ['Publisher', 'publisher'], ['Jon', 'upstream_creator']])
    expect(inventory.generation.source_url).toBe('https://example.org/parent')
    expect(hashedFiles).toEqual(['actions.tsv', 'actions.tsv'])
    expect(fetchMock.mock.calls.filter(([url]) => url.includes('/artifacts/'))).toHaveLength(1)
  })

  it('lets the generation engine own the initial content URL', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: { id: string; sha256: string } }) => void
      postMessage({ id }: { id: string }) {
        this.onmessage?.({ data: { id, sha256: 'a'.repeat(64) } })
      }
      terminate() {}
    })
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
      url === '/api/v1/metadata/upload-sessions'
        ? { kind: 'session', session_id: 'session-1', token: 'token' }
        : url.endsWith('/session-1')
          ? { status: 'complete', result: { metadata: {}, warnings: [] } }
          : { status: 'ok' },
    ), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const pending = generateDatasetFromSelection({
      ...emptyDataset,
      contentUrl: 'https://example.org/pre-generation-override.csv',
      creators: [{ id: 'creator', name: 'Example', creatorType: 'Organization', affiliation: '', email: '', orcid: '', url: '' }],
      sourceSelection: { kind: 'file', name: 'data.csv', entries: [
        { file: new File(['id,name\n1,one'], 'data.csv'), relativePath: 'data.csv', txtInspection: { format: 'csv', detected: true, preview: [['id', 'name'], ['1', 'one']] } },
      ] },
    })
    await vi.runAllTimersAsync()
    await pending

    const inventory = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(inventory.entries[0]).not.toHaveProperty('content_url')
  })

  it('switches to sampling only above the 1 MiB boundary', () => {
    expect(artifactModeForSize(1 * 1024 * 1024)).toBe('complete')
    expect(artifactModeForSize(1 * 1024 * 1024 + 1)).toBe('sample')
  })

  it('serializes quoted delimiters and multiline values as one logical CSV row', () => {
    expect(serializeDelimitedRow(['1', 'Smith, Alice', 'first\nsecond'], ',')).toBe(
      '1,"Smith, Alice","first\nsecond"\n',
    )
  })

  it('serializes embedded tabs and multiline values as one logical TSV row', () => {
    expect(serializeDelimitedRow(['1', 'left\tright', 'first\nsecond'], '\t')).toBe(
      '1\t"left\tright"\t"first\nsecond"\n',
    )
  })

  it('recognizes Baker-compatible Gzip wrappers', () => {
    expect(sourceFormat('people.csv.gz')).toEqual({ format: 'csv', compression: 'gzip' })
    expect(sourceFormat('nested/people.tsv.gz')).toEqual({ format: 'tsv', compression: 'gzip' })
  })

  it('resolves TXT only with an explicit logical format and rejects TXT gzip', () => {
    expect(sourceFormat('human-sMOL.txt', 'tsv')).toEqual({ format: 'tsv', compression: undefined })
    expect(sourceFormat('TABLE.TXT', 'csv')).toEqual({ format: 'csv', compression: undefined })
    expect(sourceFormat('data.tsv', 'csv')).toEqual({ format: 'csv', compression: undefined })
    expect(() => sourceFormat('table.txt')).toThrow('selected separator')
    expect(() => sourceFormat('table.txt.gz', 'csv')).toThrow('Unsupported')
  })

  it('rejects unresolved TXT before hashing or creating an upload session', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(generateDatasetFromSelection({
      ...emptyDataset,
      creators: [{ id: 'creator', name: 'Example', creatorType: 'Organization', affiliation: '', email: '', orcid: '', url: '' }],
      sourceSelection: { kind: 'file', name: 'data.txt', entries: [{
        file: new File(['a,b\tc\n1,2\t3\n'], 'data.txt'), relativePath: 'data.txt',
        txtInspection: { detected: false, preview: [], error: 'Choose the separator to read this table.' },
      }] },
    })).rejects.toThrow('Choose the separator')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uploads the original TXT filename using its resolved TSV format', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: { id: string; sha256: string } }) => void
      postMessage({ id }: { id: string }) { this.onmessage?.({ data: { id, sha256: 'a'.repeat(64) } }) }
      terminate() {}
    })
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
      url === '/api/v1/metadata/upload-sessions' ? { kind: 'session', session_id: 'session-1', token: 'token' }
        : url.endsWith('/session-1') ? { status: 'complete', result: { metadata: {}, warnings: [] } } : { status: 'ok' },
    ), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const file = new File(['id\tname\n01\tone\n'], 'human-sMOL.txt')
    const pending = generateDatasetFromSelection({
      ...emptyDataset,
      creators: [{ id: 'creator', name: 'Example', creatorType: 'Organization', affiliation: '', email: '', orcid: '', url: '' }],
      sourceSelection: { kind: 'file', name: file.name, entries: [{ file, relativePath: file.name,
        txtInspection: { format: 'tsv', detected: true, preview: [['id', 'name'], ['01', 'one']] },
      }] },
    })
    await vi.runAllTimersAsync()
    await pending
    const inventory = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(inventory.entries[0]).toMatchObject({ relative_path: 'human-sMOL.txt', logical_format: 'tsv', artifact_mode: 'complete' })
    const artifactCall = fetchMock.mock.calls.find(([url]) => url.includes('/artifacts/')) as unknown as [string, RequestInit]
    expect(artifactCall[1].body).toBe(file)
  })

  it('decompresses, samples, and recompresses a TSV for Baker', async () => {
    const source = 'id\tnote\n1\t"first\nsecond"\n2\tdone\n'
    const compressed = await new Response(
      new Blob([source]).stream().pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer()
    const file = new File([compressed], 'people.tsv.gz', { type: 'application/gzip' })

    const sample = await createGzipSample(file, 'tsv')
    const restored = await new Response(
      sample.stream().pipeThrough(new DecompressionStream('gzip')),
    ).text()

    expect(sample.type).toBe('')
    expect(restored).toBe(source)
  })

  it('polls asynchronous generation until the terminal result is available', async () => {
    vi.useFakeTimers()
    const result = { metadata: { name: 'Dataset' }, warnings: [] }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: 'processing', next_poll_ms: 5,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: 'complete', next_poll_ms: 5, result,
      }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const pending = waitForGeneration({
      kind: 'session', session_id: 'session-1', token: 'session-token',
    })
    await vi.runAllTimersAsync()

    await expect(pending).resolves.toEqual(result)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries only admission and reuses the prepared request after capacity is full', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Queue full' }), {
        status: 429,
        headers: { 'Retry-After': '15', 'Content-Type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        kind: 'session', session_id: 'session-1', token: 'session-token',
      }), { status: 201, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    let retryNow: (() => void) | undefined
    const capacityStates: Array<{ attempt: number; isRetrying: boolean } | null> = []
    const request = { method: 'POST', body: 'prepared-request' }

    const pending = requestAdmissionWithRetry(request, {
      onCapacityWait: (wait) => {
        retryNow = wait?.retryNow
        capacityStates.push(wait ? {
          attempt: wait.attempt,
          isRetrying: wait.isRetrying,
        } : null)
      },
    })
    await vi.waitFor(() => expect(retryNow).toBeTypeOf('function'))
    retryNow?.()

    await expect(pending).resolves.toMatchObject({ session_id: 'session-1' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('prepared-request')
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe('prepared-request')
    expect(capacityStates).toEqual([
      { attempt: 1, isRetrying: false },
      { attempt: 1, isRetrying: true },
      null,
    ])
  })
})

it('uploads the original bytes and identity when the delimiter differs from the extension', async () => {
  vi.useFakeTimers()
  const file = new File(['id,name\n1,Alice\n'], 'data.tsv')
  vi.stubGlobal('Worker', class {
    onmessage?: (event: { data: { id: string; sha256: string } }) => void
    postMessage({ id }: { id: string }) { this.onmessage?.({ data: { id, sha256: 'a'.repeat(64) } }) }
    terminate() {}
  })
  const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
    url === '/api/v1/metadata/upload-sessions' ? { kind: 'session', session_id: 'test', token: 'token' }
      : url.endsWith('/test') ? { status: 'complete', result: { metadata: {}, warnings: [] } } : { status: 'ok' },
  ), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  try {
    const pending = generateDatasetFromSelection({ ...emptyDataset,
      creators: [{ id: 'group', name: 'Group', creatorType: 'Organization', affiliation: '', email: '', orcid: '', url: '' }],
      sourceSelection: { kind: 'file', name: file.name, entries: [{ file, relativePath: file.name,
        txtInspection: { format: 'csv', detected: true, preview: [['id', 'name'], ['1', 'Alice']] },
      }] },
    })
    await vi.runAllTimersAsync()
    await pending
    const admission = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(admission.entries[0]).toMatchObject({ relative_path: 'data.tsv', logical_format: 'csv', original_size: file.size })
    const upload = fetchMock.mock.calls.find(([url]) => url.includes('/artifacts/')) as unknown as [string, RequestInit]
    expect(upload[1].body).toBe(file)
    expect((upload[1].headers as Record<string, string>)['X-Original-SHA256']).toBe('a'.repeat(64))
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
