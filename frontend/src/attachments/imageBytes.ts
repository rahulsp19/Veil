// Canvas produces a fresh JPEG. Strip its generated APP and comment segments too.
export function stripJpegMetadata(jpeg: Uint8Array) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8)
    throw new Error("Image encoding failed.")
  const chunks = [jpeg.subarray(0, 2)]
  for (let offset = 2; offset + 3 < jpeg.length;) {
    const marker = jpeg[offset + 1]
    if (jpeg[offset] !== 0xff) break
    if (marker === 0xda) {
      chunks.push(jpeg.subarray(offset))
      const result = new Uint8Array(
        chunks.reduce((length, chunk) => length + chunk.length, 0)
      )
      let position = 0
      for (const chunk of chunks) {
        result.set(chunk, position)
        position += chunk.length
      }
      return result
    }
    const length = jpeg[offset + 2] * 256 + jpeg[offset + 3]
    const next = offset + 2 + length
    if (length < 2 || next > jpeg.length) break
    if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe)
      chunks.push(jpeg.subarray(offset, next))
    offset = next
  }
  throw new Error("Image encoding failed.")
}
