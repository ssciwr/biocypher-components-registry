import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectTextInWorker } from './inspectTabularText'

describe('KEGG worker lifecycle', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('does not finish on progress and terminates the worker when cancelled', async () => {
    const terminate = vi.fn()
    let send: (data: unknown) => void = () => undefined
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: unknown }) => void
      constructor() { send = data => this.onmessage?.({ data }) }
      postMessage() {}
      terminate = terminate
    })
    const controller = new AbortController()
    const progress = vi.fn()
    const pending = inspectTextInWorker(new File(['ENTRY       RHEA:1\n///\n'], 'rhea.txt'), undefined, controller.signal, progress)
    send({ kind: 'kegg-progress', progress: { bytesRead: 10, totalBytes: 20, recordsScanned: 0 } })
    expect(progress).toHaveBeenCalledOnce()
    expect(terminate).not.toHaveBeenCalled()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(terminate).toHaveBeenCalledOnce()
  })
})
