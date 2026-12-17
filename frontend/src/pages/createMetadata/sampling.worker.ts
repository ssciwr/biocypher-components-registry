import { createColumnCoverageSample, type DelimitedFormat } from './columnCoverageSample'
import { createGzipSample } from './gzipSampling'

type SampleRequest = { id: string; file: File; format: DelimitedFormat; compressed: boolean }

self.onmessage = async (event: MessageEvent<SampleRequest>) => {
  const { file, format, id, compressed } = event.data
  try {
    const artifact = compressed
      ? await createGzipSample(file, format)
      : await createColumnCoverageSample(file.stream(), format)
    const buffer = await artifact.arrayBuffer()
    self.postMessage({ id, artifact: buffer }, { transfer: [buffer] })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
