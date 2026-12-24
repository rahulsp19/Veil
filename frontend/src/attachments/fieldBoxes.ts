import type { Box } from "./imageRegions.ts"

export const fieldClasses = [
  "id_number",
  "name",
  "father_name",
  "date_of_birth",
  "gender",
  "address",
  "mobile",
  "face",
  "qr_code",
  "signature",
] as const
export type FieldDetection = {
  label: (typeof fieldClasses)[number]
  score: number
  box: Box
}
export const fieldThreshold = 0.45

export function decodeFieldBoxes(
  logits: Float32Array,
  boxes: Float32Array,
  width: number,
  height: number
) {
  if (logits.length !== 300 * fieldClasses.length || boxes.length !== 300 * 4)
    throw new Error("Unexpected field detector output length")
  if (!logits.every(Number.isFinite) || !boxes.every(Number.isFinite))
    throw new Error("Invalid field detector output")
  const found: FieldDetection[] = []
  const clamp = (value: number) => Math.max(0, Math.min(1, value))
  for (let query = 0; query < 300; query++) {
    const start = query * fieldClasses.length
    let best = 0
    for (let label = 1; label < fieldClasses.length; label++) {
      if (logits[start + label] > logits[start + best]) best = label
    }
    const score = 1 / (1 + Math.exp(-logits[start + best]))
    const [centerX, centerY, w, h] = boxes.subarray(query * 4, query * 4 + 4)
    const x = clamp(centerX - w / 2) * width
    const y = clamp(centerY - h / 2) * height
    const right = clamp(centerX + w / 2) * width
    const bottom = clamp(centerY + h / 2) * height
    if (right > x && bottom > y)
      found.push({
        label: fieldClasses[best],
        score,
        box: { x, y, width: right - x, height: bottom - y },
      })
  }
  return found
}

export function selectFields(
  candidates: readonly FieldDetection[],
  threshold = fieldThreshold
) {
  return candidates.filter(({ score }) => score >= threshold)
}

export function paddedFieldBox(box: Box, width: number, height: number): Box {
  const padX = Math.max(2, box.width * 0.05)
  const padY = Math.max(2, box.height * 0.05)
  const x = Math.max(0, Math.floor(box.x - padX))
  const y = Math.max(0, Math.floor(box.y - padY))
  return {
    x,
    y,
    width: Math.min(width, Math.ceil(box.x + box.width + padX)) - x,
    height: Math.min(height, Math.ceil(box.y + box.height + padY)) - y,
  }
}
