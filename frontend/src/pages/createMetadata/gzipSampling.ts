import { createColumnCoverageSample, type DelimitedFormat } from './columnCoverageSample'

const MAX_GZIP_ARTIFACT_BYTES = 1 * 1024 * 1024
export type GzipLogicalFormat = DelimitedFormat

export async function createGzipSample(file: File, format: GzipLogicalFormat): Promise<Blob> {
  if (typeof DecompressionStream === 'undefined' || typeof CompressionStream === 'undefined') {
    throw new TypeError('This browser cannot safely process Gzip datasets. Use the CLI.')
  }
  const plainSample = await createColumnCoverageSample(
    file.stream().pipeThrough(new DecompressionStream('gzip')), format,
  )
  const compressed = await new Response(
    plainSample.stream().pipeThrough(new CompressionStream('gzip')),
  ).blob()
  if (compressed.size > MAX_GZIP_ARTIFACT_BYTES) {
    throw new Error('The compressed browser sample exceeds 1 MiB. Use the CLI.')
  }
  return compressed
}
