import { inspectTextFile, type TextFormat } from './tabularText'

self.onmessage = async (event: MessageEvent<{ file: File; selected?: TextFormat }>) => {
  self.postMessage(await inspectTextFile(event.data.file, event.data.selected, progress => {
    self.postMessage({ kind: 'kegg-progress', progress })
  }))
}
