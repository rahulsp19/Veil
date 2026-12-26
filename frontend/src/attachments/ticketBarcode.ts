import type { Region } from "./imageRegions"

// A learned proposal can stop short of a barcode edge. Confirm the strip with
// repeated dark/light runs in the original raster and extend it to its actual ink.
export function findTicketBarcodes(source: HTMLCanvasElement): Region[] {
  const ctx = source.getContext("2d")
  if (!ctx) throw new Error("Could not verify ticket barcode edges.")
  const { width, height } = source
  const { data } = ctx.getImageData(0, 0, width, height)
  const dark = (x: number, y: number) => {
    const p = (y * width + x) * 4
    return Math.max(data[p], data[p + 1], data[p + 2]) < 110
  }
  type Run = { x: number; right: number }
  type Band = { top: number; bottom: number; span: Run; representative: Run }
  const bands: Band[] = []
  const minWidth = Math.max(70, width * 0.055)
  const gap = Math.min(24, Math.max(12, Math.floor(width / 62)))

  for (let y = 0; y < height; y += 2) {
    let start = 0
    let last = 0
    let runs = 0
    let ink = 0
    function capture() {
      const length = last - start
      if (
        runs < 19 ||
        length < minWidth ||
        ink < length * 0.24 ||
        ink > length * 0.83
      )
        return
      const candidate = { x: start, right: last }
      const existing = bands.find(
        (band) =>
          y - band.bottom <= 4 &&
          Math.abs(band.representative.x - start) <= length * 0.12 &&
          Math.abs(band.representative.right - last) <= length * 0.12
      )
      if (existing) {
        existing.bottom = y
        existing.span.x = Math.min(existing.span.x, start)
        existing.span.right = Math.max(existing.span.right, last)
      } else {
        bands.push({
          top: y,
          bottom: y,
          span: { ...candidate },
          representative: candidate,
        })
      }
    }
    let x = 0
    while (x < width) {
      if (!dark(x, y)) {
        x++
        continue
      }
      const left = x
      while (x < width && dark(x, y)) x++
      if (runs && left - last > gap) {
        capture()
        runs = 0
        ink = 0
      }
      if (!runs) start = left
      last = x
      runs++
      ink += x - left
    }
    if (runs) capture()
  }

  const result: Region[] = []
  for (const { top, bottom, span } of bands) {
    const wide = span.right - span.x
    const tall = bottom - top
    if (tall < Math.max(18, wide * 0.09) || wide < tall * 1.7) continue
    const first = Math.round(top + tall * 0.25)
    const second = Math.round(bottom - tall * 0.25)
    let agreement = 0
    for (let offset = -3; offset <= 3; offset++) {
      let same = 0
      for (let x = span.x + 4; x < span.right - 4; x++) {
        if (dark(x, first) === dark(x + offset, second)) same++
      }
      agreement = Math.max(agreement, same / (wide - 8))
    }
    if (agreement < 0.93) continue
    // Follow bars from the center to their ends, recovering a sloped edge
    // without masking the adjacent caption or public text.
    let firstInk = top
    let lastInk = bottom
    const center = Math.round((top + bottom) / 2)
    const range = Math.min(20, Math.ceil(wide * 0.055))
    for (let x = span.x; x < span.right; x++) {
      if (!dark(x, center)) continue
      let y = center
      while (y > Math.max(0, top - range) && dark(x, y - 1)) y--
      if (y < top + tall * 0.15) firstInk = Math.min(firstInk, y)
      y = center
      while (y < Math.min(height - 1, bottom + range) && dark(x, y + 1)) y++
      if (y > bottom - tall * 0.15) lastInk = Math.max(lastInk, y)
    }
    const x = Math.max(0, span.x - 3)
    const y = Math.max(0, firstInk - 3)
    result.push({
      kind: "BARCODE",
      sources: ["barcode geometry"],
      box: {
        x,
        y,
        width: Math.min(width, span.right + 3) - x,
        height: Math.min(height, lastInk + 4) - y,
      },
    })
  }
  return result
}

export function preferVerifiedTicketCodes(model: Region[], ink: Region[]) {
  return [
    ...model.filter(
      ({ kind, box }) =>
        !ink.some(({ kind: verifiedKind, box: other }) => {
          if (kind !== verifiedKind) return false
          const width =
            Math.min(box.x + box.width, other.x + other.width) -
            Math.max(box.x, other.x)
          const height =
            Math.min(box.y + box.height, other.y + other.height) -
            Math.max(box.y, other.y)
          return (
            width > 0 &&
            height > 0 &&
            width * height >=
              Math.min(box.width * box.height, other.width * other.height) *
                0.55
          )
        })
    ),
    ...ink,
  ]
}
