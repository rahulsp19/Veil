import { createWorker, OEM, PSM, type Block, type Worker } from "tesseract.js"
import workerPath from "tesseract.js/dist/worker.min.js?url"
import corePath from "tesseract.js-core/tesseract-core-lstm.wasm.js?url"
import simdCorePath from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url"
import type { MaskSettings, NameDetector } from "../privacy/privacy"
import { stripJpegMetadata } from "./imageBytes"
import { inspectImageQuality, type ImageQuality } from "./imageQuality"
import {
  combineRegions,
  covers,
  locateImageText,
  locateIssueDates,
  locateIssueStrip,
  missingIdFields,
  unresolvedIdFields,
  type IdReviewField,
  type IdReview,
  type Box,
  type OcrWord,
  type Region,
} from "./imageRegions"
import { findImageVisuals, supportsSimd } from "./imageVisuals"

export type { Box } from "./imageRegions"
export { covers } from "./imageRegions"
export type ImageDraft = {
  name: string
  canvas: HTMLCanvasElement
  boxes: Box[]
  protectedBoxes: Box[]
  types: Record<string, number>
  uncertain: boolean
  requiredFields: IdReviewField[]
  isId: boolean
  mode: MaskSettings["mode"]
  quality: ImageQuality
}

type ScanEvidence = {
  words: OcrWord[]
  existing: Region[]
  model: Region[]
  visual: Region[]
  candidates: Awaited<
    ReturnType<typeof import("./fieldModel").detectFields>
  >["candidates"]
  timings: Awaited<
    ReturnType<typeof import("./fieldModel").detectFields>
  >["timings"]
}

const fieldKinds = {
  id_number: "ID_NUMBER",
  name: "NAME",
  father_name: "FATHER_NAME",
  date_of_birth: "DOB",
  gender: "GENDER",
  address: "ADDRESS",
  mobile: "PHONE",
  face: "FACE",
  qr_code: "QR",
  signature: "SIGNATURE",
} as const

function insideImage(
  canvas: HTMLCanvasElement,
  left: number,
  top: number,
  right: number,
  bottom: number,
  pad = 4
): Box {
  const x = Math.max(0, Math.floor(left) - pad)
  const y = Math.max(0, Math.floor(top) - pad)
  const width = Math.min(canvas.width, Math.ceil(right) + pad) - x
  const height = Math.min(canvas.height, Math.ceil(bottom) + pad) - y
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0
  )
    throw new Error("A detected region could not be located safely.")
  return { x, y, width, height }
}

function scanVariant(
  original: HTMLCanvasElement,
  quarterTurns: number,
  crop?: Box
) {
  const { x, y, width, height } = crop ?? {
    x: 0,
    y: 0,
    width: original.width,
    height: original.height,
  }
  const output = document.createElement("canvas")
  const scale = Math.min(
    crop ? 4 : quarterTurns ? 1.7 : 2.5,
    (quarterTurns ? 1150 : 1500) / Math.max(width, height)
  )
  const sideways = quarterTurns % 2 === 1
  output.width = Math.ceil(scale * (sideways ? height : width))
  output.height = Math.ceil(scale * (sideways ? width : height))
  const ctx = output.getContext("2d")
  if (!ctx) throw new Error("Could not prepare the enhanced image scan.")
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, output.width, output.height)
  ctx.translate(output.width / 2, output.height / 2)
  ctx.rotate((quarterTurns * Math.PI) / 2)
  ctx.scale(scale, scale)
  ctx.translate(-x - width / 2, -y - height / 2)
  ctx.filter = "grayscale(1) contrast(1.65)"
  ctx.drawImage(original, x, y, width, height, x, y, width, height)
  return { input: output, toOriginal: ctx.getTransform().inverse() }
}

function readLines(
  blocks: Block[],
  original: HTMLCanvasElement,
  transform: DOMMatrix
): OcrWord[][] {
  return blocks.flatMap((block) =>
    block.paragraphs.flatMap((paragraph) =>
      paragraph.lines
        .map((line) =>
          line.words.flatMap((word) => {
            const text = word.text.trim()
            if (!text) return []
            const { x0, y0, x1, y1 } = word.bbox
            // Printed rules can be segmented as a single extremely wide OCR glyph.
            if (
              x1 - x0 > Math.max(16, (y1 - y0) * 4 * text.length) &&
              !/\d/.test(text)
            )
              return []
            const a = transform.transformPoint({ x: x0, y: y0 })
            const b = transform.transformPoint({ x: x1, y: y1 })
            const box = insideImage(
              original,
              Math.min(a.x, b.x),
              Math.min(a.y, b.y),
              Math.max(a.x, b.x),
              Math.max(a.y, b.y)
            )
            if (
              box.width * box.height >
              original.width * original.height * 0.12
            )
              return []
            return [
              {
                text,
                confidence: word.confidence,
                box,
              },
            ]
          })
        )
        .filter((line) => line.length)
    )
  )
}

export async function scanImage(
  file: File,
  privacy: MaskSettings,
  detect: NameDetector,
  observe?: (evidence: ScanEvidence) => void
): Promise<ImageDraft> {
  if (!/\.(png|jpe?g|webp)$/i.test(file.name) || file.size > 10 * 1024 * 1024)
    throw new Error("Choose a PNG, JPEG or WebP image under 10 MB.")
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement("canvas")
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height))
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  let fieldScan: Awaited<ReturnType<typeof import("./fieldModel").detectFields>>
  let fieldRuntime: typeof import("./fieldModel")
  try {
    const context = canvas.getContext("2d")
    if (!context)
      throw new Error("Image preview is unavailable in this browser.")
    context.fillStyle = "#fff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    try {
      fieldRuntime = await import("./fieldModel")
      fieldScan = await fieldRuntime.detectFields(
        bitmap,
        canvas.width,
        canvas.height
      )
    } catch {
      throw new Error(
        "The local Aadhaar and PAN field detector could not run. Sending is blocked."
      )
    }
  } finally {
    bitmap.close()
  }

  // Tesseract requests a fixed filename from this same-origin directory.
  const langPath = new URL(
    import.meta.env.BASE_URL + "ocr/",
    window.location.href
  ).href
  let worker: Worker | undefined
  let expired = false
  let timer: number | undefined
  const failed = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      expired = true
      reject(
        new Error(
          "The local image scan timed out. Try a clearer or smaller image."
        )
      )
    }, 60000)
  })
  let rejectWorker: () => void = () => {}
  const workerError = new Promise<never>((_, reject) => {
    rejectWorker = () => {
      expired = true
      reject(new Error("On-device OCR could not start or complete."))
    }
  })
  try {
    const boot = supportsSimd()
      .then((simd) =>
        createWorker("eng+hin", OEM.LSTM_ONLY, {
          workerPath,
          corePath: simd ? simdCorePath : corePath,
          langPath,
          workerBlobURL: false,
          cacheMethod: "none",
          errorHandler: rejectWorker,
        })
      )
      .then((started) => {
        if (expired) void started.terminate()
        else worker = started
        return started
      })
    const local = await Promise.race([boot, failed, workerError])
    async function recognize(
      input: HTMLCanvasElement,
      transform: DOMMatrix,
      mode: PSM
    ) {
      await Promise.race([
        local.setParameters({ tessedit_pageseg_mode: mode }),
        failed,
        workerError,
      ])
      const result = await Promise.race([
        local.recognize(input, {}, { blocks: true }),
        failed,
        workerError,
      ])
      return readLines(result.data.blocks ?? [], canvas, transform)
    }
    const normal = await recognize(canvas, new DOMMatrix(), PSM.AUTO)
    // The first pass reads Hindi fields. Recovery scans focus on Latin text
    // and digits, which also avoids reclassifying vertical artwork as Hindi.
    await Promise.race([local.reinitialize("eng"), failed, workerError])
    const enhanced = scanVariant(canvas, 0)
    const retry = await recognize(
      enhanced.input,
      enhanced.toOriginal,
      PSM.SPARSE_TEXT
    )
    const layouts = [...normal, ...retry]
    const vertical = []
    const passes = [normal, retry]
    for (const turns of [1, 3]) {
      const rotated = scanVariant(canvas, turns)
      const lines = await recognize(
        rotated.input,
        rotated.toOriginal,
        PSM.SPARSE_TEXT
      )
      passes.push(lines)
      vertical.push(...lines)
    }
    const first = locateImageText(layouts, privacy, detect)
    const rotated = locateImageText(vertical, privacy, detect, first.isId)
    const upright =
      rotated.isId && !first.isId
        ? locateImageText(layouts, privacy, detect, true)
        : first
    const visual = await Promise.race([findImageVisuals(canvas), failed])
    const issueDates =
      first.isId || rotated.isId
        ? locateIssueDates([...layouts, ...vertical])
        : []
    const hasAadhaarNumber = [...first.regions, ...rotated.regions].some(
      ({ kind }) => kind === "AADHAAR"
    )
    let usedIssueStrip = false
    if (hasAadhaarNumber && !issueDates.length) {
      const context = canvas.getContext("2d")
      if (!context) throw new Error("Could not inspect the issue-date strip.")
      for (const { kind, box } of visual) {
        if (kind !== "FACE") continue
        // On Aadhaar fronts the small issue label can be printed vertically
        // beside the portrait and missed by both full-image OCR passes.
        const crop = insideImage(
          canvas,
          box.x - box.width * 0.38,
          box.y - box.height * 0.3,
          box.x + box.width * 0.06,
          box.y + box.height * 1.55,
          0
        )
        const ink = locateIssueStrip(
          context.getImageData(crop.x, crop.y, crop.width, crop.height)
        )
        const strip = ink && { ...ink, x: ink.x + crop.x, y: ink.y + crop.y }
        const previous = issueDates.length
        for (const turns of [1, 3]) {
          const side = scanVariant(canvas, turns, strip ?? crop)
          const text = await recognize(
            side.input,
            side.toOriginal,
            PSM.SINGLE_LINE
          )
          issueDates.push(...locateIssueDates(text, true))
          if (issueDates.length > previous) break
        }
        if (strip && issueDates.length === previous) {
          issueDates.push({ kind: "ISSUE_DATE", box: strip })
          usedIssueStrip = true
        }
      }
    }
    const rotatedRegions =
      first.regions.some(({ idNumber }) => idNumber) ||
      (!rotated.isId && layouts.length > vertical.length)
        ? rotated.regions.filter(({ kind }) => kind === "AADHAAR")
        : rotated.regions
    const existing = combineRegions([
      ...upright.regions,
      ...rotatedRegions,
      ...issueDates,
      ...visual,
    ]).map(({ box, ...region }) => {
      const pad =
        (first.isId || rotated.isId) &&
        /^(AADHAAR|PAN|PASSPORT|NAME|FATHER_NAME|ADDRESS)$/.test(region.kind)
          ? Math.ceil(Math.min(box.width, box.height) / 2)
          : 0
      return {
        ...region,
        box: insideImage(
          canvas,
          box.x,
          box.y,
          box.x + box.width,
          box.y + box.height,
          pad
        ),
      }
    })
    const detections = fieldRuntime.selectFields(fieldScan.candidates)
    const model = detections.map(({ label, box }): Region => ({
      kind: fieldKinds[label],
      idNumber: label === "id_number",
      holderName: label === "name",
      box: fieldRuntime.paddedFieldBox(box, canvas.width, canvas.height),
    }))
    const modelId =
      detections.some(({ label }) => label === "id_number") &&
      detections.some(
        ({ label }) =>
          label === "name" || label === "date_of_birth" || label === "qr_code"
      )
    const recognized = first.isId || rotated.isId || modelId
    const additional =
      modelId && !first.isId && !rotated.isId
        ? locateImageText([...layouts, ...vertical], privacy, detect, true)
            .regions
        : []
    const regions = [...existing, ...additional, ...model]
    const quality = inspectImageQuality(canvas, passes)
    observe?.({
      words: passes.flat(2),
      existing,
      model,
      visual,
      candidates: fieldScan.candidates,
      timings: fieldScan.timings,
    })
    const protectedBoxes = regions.map(({ box }) => box)
    const types: Record<string, number> = {}
    for (const { kind } of regions) types[kind] = (types[kind] ?? 0) + 1
    return {
      name: file.name,
      canvas,
      boxes: protectedBoxes,
      protectedBoxes,
      types,
      uncertain: first.uncertain || rotated.uncertain || usedIssueStrip,
      isId: recognized,
      requiredFields: missingIdFields(
        regions,
        recognized,
        first.isPan ||
          rotated.isPan ||
          (modelId && detections.some(({ label }) => label === "father_name"))
      ),
      mode: privacy.mode,
      quality,
    }
  } finally {
    window.clearTimeout(timer)
    await worker?.terminate()
  }
}

export function renderMaskedImage(
  image: ImageDraft,
  boxes: Box[],
  target: HTMLCanvasElement
) {
  target.width = image.canvas.width
  target.height = image.canvas.height
  const context = target.getContext("2d")
  if (!context) throw new Error("Could not render the masked image.")
  context.drawImage(image.canvas, 0, 0)
  context.fillStyle = "#000"
  for (const box of boxes) {
    const left = Math.floor(box.x)
    const top = Math.floor(box.y)
    context.fillRect(
      left,
      top,
      Math.ceil(box.x + box.width) - left,
      Math.ceil(box.y + box.height) - top
    )
  }
}

export async function exportMaskedImage(
  image: ImageDraft,
  boxes: Box[],
  review: IdReview = {}
) {
  if (
    image.quality.level === "retake" ||
    !boxes.length ||
    unresolvedIdFields(image.requiredFields, boxes, review).length ||
    !image.protectedBoxes.every((required) =>
      boxes.some((box) => covers(box, required))
    )
  )
    throw new Error(
      "Keep every detected sensitive area covered before sending."
    )
  const canvas = document.createElement("canvas")
  renderMaskedImage(image, boxes, canvas)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (result) =>
        result
          ? resolve(result)
          : reject(new Error("Could not encode the masked image.")),
      "image/jpeg",
      0.85
    )
  )
  const bytes = stripJpegMetadata(new Uint8Array(await blob.arrayBuffer()))
  if (bytes.length > 2 * 1024 * 1024)
    throw new Error("The masked image is too large. Choose a smaller image.")
  let binary = ""
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return "data:image/jpeg;base64," + btoa(binary)
}
