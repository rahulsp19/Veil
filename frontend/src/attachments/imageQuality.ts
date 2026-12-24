import type { OcrWord } from "./imageRegions.ts"

export type QualitySignals = {
  shortSide: number
  sharpness: number
  contrast: number
  highlights: number
  readableWords: number
  readRatio: number
}
export type ImageQuality = QualitySignals & {
  level: "clear" | "check" | "retake"
  reason: string
}

export function classifyImageQuality(signals: QualitySignals): ImageQuality {
  const {
    shortSide,
    sharpness,
    contrast,
    highlights,
    readableWords,
    readRatio,
  } = signals
  let reason = ""
  if (shortSide < 240)
    reason = "The image resolution is too low to check safely."
  else if (contrast < 13 || (highlights > 0.6 && readableWords < 5))
    reason = "There is too little readable detail in this image."
  else if (sharpness < 0.22) reason = "This image is too blurry to mask safely."
  else if (readableWords < 3)
    reason = "Too little of this image could be read safely."
  if (reason)
    return {
      ...signals,
      level: "retake",
      reason: reason + " Retake it in good light.",
    }
  if (
    sharpness < 0.62 ||
    readRatio < 0.65 ||
    (highlights > 0.55 && readableWords < 9)
  )
    return {
      ...signals,
      level: "check",
      reason:
        "Some details may be hard to read. Check the whole image and cover anything the scan missed.",
    }
  return { ...signals, level: "clear", reason: "" }
}

export function inspectImageQuality(
  canvas: HTMLCanvasElement,
  passes: OcrWord[][][]
) {
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Image quality could not be checked safely.")
  const { width, height } = canvas
  const { data } = context.getImageData(0, 0, width, height)
  const gray = new Float32Array(width * height)
  let sum = 0,
    sumSquares = 0,
    clipped = 0
  for (let i = 0; i < gray.length; i++) {
    const offset = 4 * i
    const luma =
      data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114
    gray[i] = luma
    sum += luma
    sumSquares += luma * luma
    if (luma > 249) clipped++
  }
  let gradient = 0,
    secondDifference = 0
  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * width + x
      const center = gray[i]
      gradient += (gray[i + 1] - center) ** 2 + (gray[i + width] - center) ** 2
      secondDifference +=
        (gray[i - 1] + gray[i + 1] - 2 * center) ** 2 +
        (gray[i - width] + gray[i + width] - 2 * center) ** 2
    }
  }
  const pass = passes
    .map((lines) => {
      const words = lines
        .flat()
        .filter(({ text }) => /[\p{L}\p{N}]{2}/u.test(text))
      const readable = words.filter(({ confidence }) => confidence >= 70).length
      return { readable, ratio: readable / Math.max(1, words.length) }
    })
    .sort((a, b) => b.readable - a.readable)[0] ?? { readable: 0, ratio: 0 }
  return classifyImageQuality({
    shortSide: Math.min(width, height),
    sharpness: secondDifference / Math.max(1, gradient),
    contrast: Math.sqrt(
      Math.max(0, sumSquares / gray.length - (sum / gray.length) ** 2)
    ),
    highlights: clipped / gray.length,
    readableWords: pass.readable,
    readRatio: pass.ratio,
  })
}
