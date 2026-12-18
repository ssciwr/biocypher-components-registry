import type { TextFormat, TextInspection } from './tabularText'
import type { KeggProgress } from './kegg'

export function inspectTextInWorker(file: File, selected?: TextFormat, signal?: AbortSignal, onProgress?: (progress: KeggProgress) => void): Promise<TextInspection> {
  const worker = new Worker(new URL('./tabularText.worker.ts', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    const cleanup = () => { worker.terminate(); signal?.removeEventListener('abort', abort) }
    const abort = () => { cleanup(); reject(new DOMException('Inspection cancelled', 'AbortError')) }
    if (signal?.aborted) { abort(); return }
    signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = (event: MessageEvent<TextInspection | { kind: 'kegg-progress'; progress: KeggProgress }>) => {
      if (signal?.aborted) return
      if ('kind' in event.data) { onProgress?.(event.data.progress); return }
      cleanup(); resolve(event.data)
    }
    worker.onerror = () => { cleanup(); reject(new Error('Could not inspect the text table.')) }
    worker.postMessage({ file, selected })
  })
}
