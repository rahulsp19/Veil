import { createWorker, OEM, PSM, type Block, type Worker } from "tesseract.js"
import workerPath from "tesseract.js/dist/worker.min.js?url"
import corePath from "tesseract.js-core/tesseract-core-lstm.wasm.js?url"
import simdCorePath from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url"
import type { MaskSettings, NameDetector } from "../privacy/privacy"
import {
  normalizeImageReplyValue,
  type ImageReplyKind,
  type ImageReplyValues,
} from "../privacy/imageReplyValues"
import { stripJpegMetadata } from "./imageBytes"
import { inspectImageQuality, type ImageQuality } from "./imageQuality"
import { countIdFields, refineIdMasks } from "./imageFieldMasks"
import {
  findTicketText,
  identifyTicket,
  type TicketKind,
  type TicketPass,
} from "./ticketRegions"
import { findTicketBarcodes, preferVerifiedTicketCodes } from "./ticketBarcode"
import {
  findDocumentText,
  identifyDocument,
  requiredDocumentFields,
} from "./documentRegions"
import {
  combineRegions,
  covers,
  keepsProtectedAreasCovered,
  locateImageText,
  locateIssueDates,
  locateIssueStrip,
  missingIdFields,
  unresolvedIdFields,
  type IdReviewField,
  type IdReview,
  type IdReviewTargets,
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
  reviewTargets: IdReviewTargets
  mustCoverFields: IdReviewField[]
  isId: boolean
  mode: MaskSettings["mode"]
  quality: ImageQuality
  documentKind?: "PAN" | "Aadhaar"
  ticketKind?: TicketKind
  replySuggestions?: ImageReplyValues
}

type ScanEvidence = {
  final: Region[]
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

const reviewedRegionKinds: Record<IdReviewField, string[]> = {
  id: ["ID_NUMBER", "AADHAAR", "PAN", "PASSPORT", "LICENCE"],
  name: ["NAME"],
  hindiName: ["HINDI_NAME"],
  dob: ["DOB"],
  face: ["FACE"],
  qr: ["QR"],
  signature: ["SIGNATURE"],
  father: ["FATHER_NAME"],
  address: ["ADDRESS"],
  gender: ["GENDER"],
  issued: ["ISSUE_DATE"],
  expiry: ["EXPIRY"],
  mrz: ["MRZ"],
  financial: ["ACCOUNT"],
  ifsc: ["IFSC"],
  balance: ["AMOUNT"],
  payment: ["REFERENCE"],
  secret: ["SECRET"],
  otp: ["OTP"],
  passenger: ["NAME"],
  reference: ["REFERENCE"],
  ticketEmail: ["EMAIL"],
  ticketPhone: ["PHONE"],
  barcode: ["BARCODE"],
}

function reviewAreas(required: IdReviewField[], regions: Region[]) {
  const targets: IdReviewTargets = {}
  for (const field of required) {
    const boxes = regions
      .filter(
        (region) =>
          reviewedRegionKinds[field].includes(region.kind) &&
          (field !== "face" || region.sources?.includes("face"))
      )
      .map(({ box }) => box)
    if (boxes.length) targets[field] = boxes
  }
  return targets
}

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
    const ticketPasses: TicketPass[] = [
      { lines: normal, turns: 0 },
      { lines: retry, turns: 0 },
    ]
    for (const turns of [1, 3]) {
      const rotated = scanVariant(canvas, turns)
      const lines = await recognize(
        rotated.input,
        rotated.toOriginal,
        PSM.SPARSE_TEXT
      )
      passes.push(lines)
      ticketPasses.push({ lines, turns })
      vertical.push(...lines)
    }
    const ticketKind = identifyTicket(ticketPasses)
    if (ticketKind) {
      const ticket = findTicketText(ticketPasses)
      let model: Region[]
      try {
        const { detectTicketCodes } = await import("./ticketCodeModel")
        model = await Promise.race([
          detectTicketCodes(canvas),
          failed,
          workerError,
        ])
      } catch {
        throw new Error(
          "The on-device ticket code detector could not run. Sending is blocked."
        )
      }
      const ink = findTicketBarcodes(canvas)
      const visual = await Promise.race([findImageVisuals(canvas), failed])
      const verified = [
        ...ink,
        ...visual
          .filter(({ kind }) => kind === "QR")
          .map(({ box, ...region }) => ({
            ...region,
            box: insideImage(
              canvas,
              box.x,
              box.y,
              box.x + box.width,
              box.y + box.height,
              4
            ),
          })),
      ]
      model = preferVerifiedTicketCodes(model, verified)
      const portraits = visual.filter(({ kind }) => kind === "FACE")
      const faces = portraits.filter(
        ({ box }) =>
          box.width * box.height <= canvas.width * canvas.height * 0.14
      )
      const generic = locateImageText(
        passes.flat(),
        { ...privacy, excluded: [] },
        detect
      ).regions.filter(({ kind }) =>
        /^(SECRET|ACCOUNT|IFSC|CUSTOM)$/.test(kind)
      )
      const existing = [...ticket.regions, ...generic, ...faces]
      const regions = combineRegions([...existing, ...model]).map(
        ({ box, ...region }) => ({
          ...region,
          box: insideImage(
            canvas,
            box.x,
            box.y,
            box.x + box.width,
            box.y + box.height,
            0
          ),
        })
      )
      const requiredFields = [...ticket.required]
      if (portraits.length > faces.length) requiredFields.push("face")
      if (ticket.expectsQr && !regions.some(({ kind }) => kind === "QR"))
        requiredFields.push("qr")
      if ((ticket.expectsBarcode || ticketKind === "boarding") && !ink.length)
        requiredFields.push("barcode")
      const boxes = regions.map(({ box }) => box)
      const types = { ...ticket.counts }
      for (const { kind } of regions) if (!types[kind]) types[kind] = 1
      observe?.({
        final: regions,
        words: passes.flat(2),
        existing,
        model,
        visual,
        candidates: [],
        timings: fieldScan.timings,
      })
      return {
        name: file.name,
        canvas,
        boxes,
        protectedBoxes: boxes,
        types,
        uncertain: requiredFields.length > 0,
        isId: false,
        ticketKind,
        requiredFields,
        reviewTargets: reviewAreas(requiredFields, regions),
        mustCoverFields: ticket.expectsBarcode ? ["barcode"] : [],
        mode: privacy.mode,
        quality: inspectImageQuality(canvas, passes),
      }
    }
    const document = identifyDocument(ticketPasses)
    const identityContext =
      document === "licence" ||
      document === "passport" ||
      layouts.some((line) =>
        /\b(?:aadhaar|permanent\s+account|pan\s+card)\b|आधार/iu.test(
          line.map(({ text }) => text).join(" ")
        )
      )
    const documentText = findDocumentText(
      ticketPasses,
      document,
      identityContext
    )
    const structured = document !== undefined || documentText.present.size >= 2
    // A labelled form supplies stronger name evidence than a name prediction
    // made on an isolated header or table cell.
    const imageNames = structured
      ? () => ({ matches: [], uncertain: false })
      : detect
    const first = locateImageText(layouts, privacy, imageNames)
    const rotated = locateImageText(vertical, privacy, imageNames, first.isId)
    const upright =
      rotated.isId && !first.isId
        ? locateImageText(layouts, privacy, imageNames, true)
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
    const supportedId = first.isPan || rotated.isPan || hasAadhaarNumber
    const alternateId = document === "licence" || document === "passport"
    const candidates = fieldRuntime.selectFields(fieldScan.candidates)
    const detections = alternateId
      ? candidates.filter(({ label }) => label === "face")
      : !document && (!structured || first.isId || rotated.isId)
        ? candidates
        : []
    const hasModelBirthDate = detections.some(
      ({ label }) => label === "date_of_birth"
    )
    const existing = combineRegions([
      ...upright.regions,
      ...rotatedRegions,
      ...issueDates,
      ...visual,
      ...documentText.regions,
    ]).map(({ box, ...region }) => {
      const side = Math.min(box.width, box.height)
      let pad = 0
      if (region.kind === "QR") pad = 4
      else if (region.kind === "MRZ") pad = Math.ceil(side * 0.55)
      else if (region.anchored) pad = Math.max(2, Math.ceil(side * 0.24))
      else if (
        (first.isId || rotated.isId) &&
        /^(AADHAAR|PAN|PASSPORT|NAME|FATHER_NAME|ADDRESS)$/.test(region.kind)
      ) {
        const supportedName =
          supportedId &&
          hasModelBirthDate &&
          /^(NAME|FATHER_NAME)$/.test(region.kind)
        pad = Math.ceil(side * (supportedName ? 0.25 : 0.5))
      }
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
    const model = detections.map(({ label, box }): Region => ({
      kind: fieldKinds[label],
      idNumber: label === "id_number",
      holderName: label === "name",
      sources: ["field model"],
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
        ? locateImageText([...layouts, ...vertical], privacy, imageNames, true)
            .regions
        : []
    const frameFace = model.find(({ kind }) => kind === "FACE")
    const broadFace =
      frameFace &&
      visual.some(
        ({ kind, box }) =>
          kind === "FACE" &&
          box.width * box.height >
            3.5 * frameFace.box.width * frameFace.box.height
      )
    // A face detector can treat an entire card as a face. When that box is
    // removed, allow local margins or corroborated low-score field boxes
    // without replacing the original missing-field checks with those guesses.
    if (
      broadFace &&
      !first.isPan &&
      !rotated.isPan &&
      (supportedId || modelId)
    ) {
      const weak = fieldRuntime.selectFields(fieldScan.candidates, 0.25)
      const dob = weak.find(({ label }) => label === "date_of_birth")
      const phone = weak.find(({ label }) => label === "mobile")
      for (const region of model) {
        const { box, kind } = region
        if (
          kind !== "ADDRESS" &&
          kind !== "ID_NUMBER" &&
          !(kind === "NAME" && !hasModelBirthDate && dob && phone)
        )
          continue
        const horizontal = kind === "NAME" ? Math.ceil(box.height * 0.45) : 0
        const vertical = kind === "ADDRESS" ? Math.ceil(box.height * 0.21) : 3
        region.box = insideImage(
          canvas,
          box.x - horizontal,
          box.y - vertical,
          box.x + box.width + horizontal,
          box.y + box.height + vertical,
          0
        )
      }
      if (dob && phone && dob.box.y < phone.box.y) {
        if (!model.some(({ kind }) => kind === "DOB")) {
          const { x, y, width, height } = dob.box
          model.push({
            kind: "DATE",
            box: insideImage(
              canvas,
              x - 4,
              y - 5,
              x + Math.max(width, phone.box.width * 1.12),
              y + height + 5,
              0
            ),
            sources: ["field model"],
          })
        }
        if (!model.some(({ kind }) => kind === "PHONE")) {
          const { x, y, width, height } = phone.box
          model.push({
            kind: "PHONE",
            box: insideImage(canvas, x, y, x + width, y + height, 7),
            sources: ["field model"],
          })
        }
      }
    }
    const regions =
      !document && recognized
        ? refineIdMasks([...existing, ...additional], model)
        : combineRegions([...existing, ...model])
    const quality = inspectImageQuality(canvas, passes)
    const documentKind =
      first.isPan ||
      rotated.isPan ||
      (modelId && detections.some(({ label }) => label === "father_name"))
        ? "PAN"
        : hasAadhaarNumber ||
            (modelId && detections.some(({ label }) => label === "address"))
          ? "Aadhaar"
          : undefined
    if (documentKind || alternateId) {
      for (const region of regions) {
        const { box, kind } = region
        if (
          kind !== "FACE" ||
          box.width * box.height > canvas.width * canvas.height * 0.24
        )
          continue
        // A face box can stop at the chin. Leave a margin for the rest of the
        // printed portrait, along its long axis, without masking the nearby rows.
        const x = Math.ceil(box.width * (box.width > box.height ? 0.09 : 0.025))
        const y = Math.ceil(
          box.height * (box.height >= box.width ? 0.09 : 0.025)
        )
        region.box = insideImage(
          canvas,
          box.x - x,
          box.y - y,
          box.x + box.width + x,
          box.y + box.height + y,
          0
        )
      }
    }
    const replySuggestions: ImageReplyValues = {}
    if (documentKind && quality.level !== "retake") {
      // Keep crop OCR optional. The user can type or skip a value if the crop
      // is unreadable. Review and the image send gates are evaluated separately.
      async function readField(
        kind: ImageReplyKind,
        field: "id_number" | "name"
      ) {
        const candidate = detections
          .filter(({ label }) => label === field)
          .sort((a, b) => b.score - a.score)[0]
        const region = regions.find((item) =>
          field === "id_number" ? item.idNumber : item.holderName
        )
        const box = candidate?.box ?? region?.box
        if (!box) return
        const crop = insideImage(
          canvas,
          box.x,
          box.y,
          box.x + box.width,
          box.y + box.height,
          3
        )
        for (const turn of crop.height > crop.width ? [1, 3] : [0, 2]) {
          const view = scanVariant(canvas, turn, crop)
          const lines = await recognize(
            view.input,
            view.toOriginal,
            kind === "Name" ? PSM.SINGLE_BLOCK : PSM.SINGLE_LINE
          )
          for (const line of lines) {
            if (line.some(({ confidence }) => confidence < 60)) continue
            const text = line.map(({ text }) => text).join(" ")
            const candidate =
              kind === "PAN"
                ? text.match(/\b[A-Z]{5}\s*\d{4}\s*[A-Z]\b/i)?.[0]
                : kind === "Aadhaar"
                  ? text.match(/(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)/)?.[0]
                  : text.replace(/^(?:name|नाम)\s*[:：/]\s*/iu, "")
            const value = candidate && normalizeImageReplyValue(kind, candidate)
            if (value) return value
          }
        }
      }
      try {
        replySuggestions[documentKind] = await readField(
          documentKind,
          "id_number"
        )
        await Promise.race([local.reinitialize("eng+hin"), failed, workerError])
        replySuggestions.Name = await readField("Name", "name")
      } catch {
        // A crop can fail independently of the earlier successful safety scan.
      }
    }
    observe?.({
      final: regions,
      words: passes.flat(2),
      existing,
      model,
      visual,
      candidates: fieldScan.candidates,
      timings: fieldScan.timings,
    })
    const protectedBoxes = regions.map(({ box }) => box)
    const types: Record<string, number> =
      supportedId || modelId ? countIdFields(regions) : {}
    if (!supportedId && !modelId)
      for (const { kind } of regions) types[kind] = (types[kind] ?? 0) + 1
    const verifiedPortrait = regions.some(
      ({ kind, sources }) =>
        kind === "FACE" &&
        sources?.includes("face") &&
        sources.includes("field model")
    )
    const parentNameLocated = regions.some(
      ({ kind, sources }) => kind === "FATHER_NAME" && sources?.includes("ocr")
    )
    const unverified = documentText.unverified.map(({ box, ...rest }) => ({
      ...rest,
      box: insideImage(
        canvas,
        box.x,
        box.y,
        box.x + box.width,
        box.y + box.height,
        Math.max(2, Math.ceil(Math.min(box.width, box.height) * 0.24))
      ),
    }))
    const required = requiredDocumentFields(document, documentText, regions)
    const unresolvedKinds = unverified
      .filter(({ box }) => !protectedBoxes.some((mask) => covers(mask, box)))
      .map(({ kind }) => kind)
    for (const field of [
      "balance",
      "ifsc",
      "financial",
      "ticketPhone",
      "otp",
    ] as const) {
      if (
        reviewedRegionKinds[field].some((kind) =>
          unresolvedKinds.includes(kind)
        )
      )
        required.push(field)
    }
    if (documentKind === "PAN" && !parentNameLocated) required.push("father")
    if (
      documentKind === "Aadhaar" &&
      !regions.some(({ kind }) => kind === "HINDI_NAME")
    )
      required.push("hindiName")
    if (recognized && !document && !verifiedPortrait) required.push("face")
    const requiredFields = [
      ...new Set([
        ...missingIdFields(
          regions,
          recognized && !document,
          first.isPan ||
            rotated.isPan ||
            (modelId && detections.some(({ label }) => label === "father_name"))
        ),
        ...required,
      ]),
    ]
    return {
      name: file.name,
      canvas,
      boxes: protectedBoxes,
      protectedBoxes,
      types,
      uncertain:
        first.uncertain ||
        rotated.uncertain ||
        usedIssueStrip ||
        Boolean(broadFace),
      isId: recognized,
      requiredFields,
      reviewTargets: reviewAreas(requiredFields, [...regions, ...unverified]),
      mustCoverFields: requiredFields.filter(
        (field) =>
          reviewedRegionKinds[field].some((kind) =>
            documentText.hasValue.has(kind)
          ) ||
          (field === "mrz" && documentText.present.has("PASSPORT"))
      ),
      mode: privacy.mode,
      quality,
      documentKind,
      replySuggestions,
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
    !keepsProtectedAreasCovered(
      boxes,
      image.protectedBoxes,
      image.canvas.width,
      image.canvas.height
    ) ||
    unresolvedIdFields(
      image.requiredFields,
      boxes,
      review,
      image.protectedBoxes,
      image.reviewTargets,
      image.mustCoverFields
    ).length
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
