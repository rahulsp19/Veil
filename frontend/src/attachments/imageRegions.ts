import type { MaskSettings, NameDetector } from "../privacy/privacy.ts"
import { mask, placeholderKind } from "../privacy/privacy.ts"

export type Box = { x: number; y: number; width: number; height: number }
export type OcrWord = { text: string; confidence: number; box: Box }
export type Region = {
  kind: string
  box: Box
  idNumber?: boolean
  holderName?: boolean
  sources?: BoxSource[]
  anchored?: boolean
}
export type BoxSource =
  | "ocr"
  | "name model"
  | "field model"
  | "ticket model"
  | "face"
  | "qr"
  | "barcode geometry"

const idDocument =
  /government\s+of\s+india|unique\s+identification\s+authority|aadhaar|आधार|भारत\s+सरकार|\bpan\s+(?:card|number)\b|permanent\s+account\s+number|income\s+tax\s+department|\b[A-Z]{5}\d{4}[A-Z]\b/iu
export const idReviewFields = {
  id: "ID number",
  name: "cardholder name",
  hindiName: "name printed in the local script",
  dob: "date of birth",
  face: "portrait or face",
  qr: "QR code",
  signature: "signature",
  father: "parent's name",
  address: "address",
  gender: "gender",
  issued: "issue date",
  expiry: "expiry date",
  mrz: "machine-readable passport lines",
  financial: "account number or payment details",
  ifsc: "bank routing code",
  balance: "balance",
  payment: "payment reference",
  secret: "password, code or API key",
  otp: "one-time code",
  passenger: "passenger or attendee name",
  reference: "booking or ticket reference",
  ticketEmail: "contact email",
  ticketPhone: "contact phone number",
  barcode: "barcode",
} as const
export type IdReviewField = keyof typeof idReviewFields
export type IdReview = Partial<Record<IdReviewField, Box | "absent">>
export type IdReviewTargets = Partial<Record<IdReviewField, Box[]>>

export function canConfirmField(
  box: Box,
  boxes: Box[],
  protectedBoxes: Box[],
  targets: Box[]
) {
  if (!boxes.includes(box) || protectedBoxes.includes(box)) return false
  if (!targets.length) return true
  return (
    targets.some((target) => covers(box, target)) &&
    targets.every((target) => boxes.some((mask) => covers(mask, target)))
  )
}

export function unresolvedIdFields(
  fields: IdReviewField[],
  boxes: Box[],
  review: IdReview,
  protectedBoxes: Box[] = [],
  targets: IdReviewTargets = {},
  mustCover: IdReviewField[] = []
) {
  return fields.filter((field) => {
    const marked = review[field]
    const areas = targets[field] ?? []
    if (marked === "absent")
      return mustCover.includes(field) || areas.length > 0
    return !marked || !canConfirmField(marked, boxes, protectedBoxes, areas)
  })
}

export function keepsProtectedAreasCovered(
  boxes: Box[],
  protectedBoxes: Box[],
  width: number,
  height: number
) {
  return (
    boxes.length > 0 &&
    boxes.every(
      (box) =>
        [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.width >= 1 &&
        box.height >= 1 &&
        box.x + box.width <= width &&
        box.y + box.height <= height
    ) &&
    protectedBoxes.every((required) =>
      boxes.some((box) => covers(box, required))
    )
  )
}

export function missingIdFields(
  regions: Region[],
  isId: boolean,
  isPan: boolean
): IdReviewField[] {
  if (!isId) return []
  const missing: IdReviewField[] = []
  if (!regions.some((region) => region.idNumber)) missing.push("id")
  if (!regions.some(({ holderName }) => holderName)) missing.push("name")
  if (!regions.some(({ kind }) => kind === "DOB")) missing.push("dob")
  if (!regions.some(({ kind }) => kind === "FACE")) missing.push("face")
  if (!regions.some(({ kind }) => kind === "QR")) missing.push("qr")
  if (isPan && !regions.some(({ kind }) => kind === "SIGNATURE"))
    missing.push("signature")
  return missing
}
const printedNotice =
  /aadhaar\s+is\s+proof|proof\s+of\s+identity|not\s+of\s+citizenship|date\s+of\s+birth.*verification|should\s+be\s+used\s+with|authentication|scann?(?:ing)?\s+(?:of\s+|a\s+)?qr|offline\s+(?:xml|verification)|मेरा\s+आधार|पहचान\s+का\s+प्रमाण/iu
const noticeAnchor =
  /proof.{0,35}(?:identity|citizenship)|not\s+of\s+citizenship|authentication|offline\s+xml|पहचान.{0,18}प्रमाण/iu
const issueLabel = /\b(?:[il]ssu(?:e|ed|ance)|date\s+of\s+[il]ssue)\b|जारी/iu
const numericDate =
  /(?<!\d)(?:0?[1-9]|[12]\d|3[01])\s*[./-]\s*(?:0?[1-9]|1[0-2])\s*[./-]\s*(?:19|20)\d{2}(?!\d)/g
const hindiFields = /^\s*(नाम|जन्म\s*तिथि|पता|लिंग|पुरुष|महिला)\s*[:/：-]?\s*/u
const addressLabel = /(?:\baddress\b|पता)\s*[:：]/iu
const postalAddressLine =
  /^\s*[/|]?\s*\d{1,6}[a-z]?[\s,]+(?=.*\p{L}{3})[^\n]*\b\d{6}\s*[.,]?\s*$/iu
const aadhaarShape =
  /(?<![A-Za-z0-9])[0-9OIlSBZ](?:[ \t\-–]*[0-9OIlSBZ]){11}(?![ \t\-–]*\d|[A-Za-z0-9])/giu
const digitPermutation = [1, 5, 7, 6, 2, 8, 3, 0, 9, 4]

function validVerhoeff(digits: string) {
  let state = 0
  for (const [index, character] of Array.from(digits).reverse().entries()) {
    let digit = Number(character)
    for (let turn = 0; turn < index % 8; turn++) digit = digitPermutation[digit]
    // Product in the dihedral group of order 10, with reflections at 5–9.
    const reflected = state >= 5 !== digit >= 5
    state =
      (((state % 5) + (state >= 5 ? -(digit % 5) : digit % 5) + 5) % 5) +
      (reflected ? 5 : 0)
  }
  return state === 0
}

export function covers(outer: Box, inner: Box) {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  )
}

function union(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  }
}

function horizontalOverlap(a: Box, b: Box) {
  return Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  )
}

function isNoticeName(box: Box, zones: Box[]) {
  return zones.some((zone) => {
    const height =
      Math.min(box.y + box.height, zone.y + zone.height) -
      Math.max(box.y, zone.y)
    return (
      height > 0 &&
      height * horizontalOverlap(box, zone) >= 0.5 * box.width * box.height
    )
  })
}

function findPrintedNotices(lines: OcrWord[][], page: string[]) {
  const anchors = lines.flatMap((line, index) => {
    if (!line.length || !noticeAnchor.test(page[index])) return []
    const box = union(line.map((word) => word.box))
    return box.width >= box.height * 4 ? [box] : []
  })
  // Anchor the exclusion to a block of printed instructions, so a noisy Hindi
  // line between two recognized notice lines does not become a name.
  return anchors.flatMap((anchor) => {
    const aligned = anchors.filter(
      (line) =>
        horizontalOverlap(anchor, line) >=
          0.6 * Math.min(anchor.width, line.width) &&
        Math.abs(anchor.y - line.y) <=
          4.5 * Math.max(anchor.height, line.height)
    )
    if (aligned.length < 2) return []
    const box = union(aligned)
    return [
      {
        x: box.x - 6,
        y: box.y - 4,
        width: box.width + 12,
        height: box.height + 8,
      },
    ]
  })
}

export function locateIssueDates(
  lines: OcrWord[][],
  besidePortrait = false
): Region[] {
  return lines.flatMap((line) => {
    let text = ""
    const words = line.map((word) => {
      const start = text.length
      text += word.text + " "
      return { box: word.box, start, end: text.length - 1 }
    })
    if ((!besidePortrait && !issueLabel.test(text)) || printedNotice.test(text))
      return []
    return [...text.matchAll(numericDate)].flatMap((match) => {
      const boxes = words.filter(
        (word) =>
          word.start < match.index + match[0].length && word.end > match.index
      )
      return boxes.length
        ? [{ kind: "ISSUE_DATE", box: union(boxes.map((word) => word.box)) }]
        : []
    })
  })
}

export function locateIssueStrip({
  data,
  width,
  height,
}: ImageData): Box | undefined {
  // A column through many small printed characters repeatedly switches
  // between dark ink and paper. The card's solid frame has few transitions.
  const transitions = Array.from({ length: width }, (_, x) => {
    let previous = false
    let changes = 0
    let darkPixels = 0
    for (let y = 0; y < height; y++) {
      const offset = (y * width + x) * 4
      const dark =
        data[offset] * 0.299 +
          data[offset + 1] * 0.587 +
          data[offset + 2] * 0.114 <
        112
      if (dark) darkPixels++
      if (y > 0 && previous !== dark) changes++
      previous = dark
    }
    return darkPixels < height * 0.67 ? changes : 0
  })
  const peak = Math.max(...transitions)
  if (peak < Math.max(12, height * 0.12)) return undefined
  const cutoff = peak * 0.35
  let left = transitions.indexOf(peak)
  let right = left + 1
  while (left > 0 && transitions[left - 1] >= cutoff) left--
  while (right < width && transitions[right] >= cutoff) right++
  if (right - left > width * 0.65) return undefined
  const x = Math.max(0, left - 6)
  return { x, y: 0, width: Math.min(width, right + 6) - x, height }
}

export function locateImageText(
  lines: OcrWord[][],
  privacy: MaskSettings,
  detect: NameDetector,
  knownIdDocument = false
) {
  const page = lines.map((line) => line.map((word) => word.text).join(" "))
  const isId =
    knownIdDocument ||
    page.some(
      (line) =>
        idDocument.test(line) ||
        [...line.matchAll(aadhaarShape)].some(
          ([value]) => value.replace(/\D/g, "").length >= 11
        )
    )
  const isPan = page.some((line) =>
    /\bpan\s+(?:card|number)\b|permanent\s+account\s+number|income\s+tax\s+department|\b[A-Z]{5}\d{4}[A-Z]\b/i.test(
      line
    )
  )
  const fieldPolicy: MaskSettings = isId
    ? { ...privacy, mode: "strict", excluded: [] }
    : privacy
  const notices = isId ? findPrintedNotices(lines, page) : []
  const rowBounds = lines.map((line) => union(line.map(({ box }) => box)))
  let uncertain = lines.some((line) =>
    line.some((word) => word.confidence < 75)
  )
  const regions: Region[] = []
  for (const [index, row] of page.entries()) {
    let offset = 0
    const words = lines[index].map((word) => {
      const start = offset
      offset += word.text.length + 1
      return { box: word.box, start, end: offset - 1 }
    })
    function region(
      kind: string,
      start: number,
      end: number,
      idNumber = false,
      source: BoxSource = "ocr",
      anchored = false
    ) {
      const boxes = words.filter((word) => word.start < end && word.end > start)
      if (!boxes.length) return
      const box = union(boxes.map((word) => word.box))
      if (
        kind === "AADHAAR" &&
        Math.max(box.width, box.height) < 2.5 * Math.min(box.width, box.height)
      ) {
        uncertain = true
        return
      }
      const holderName =
        kind === "NAME" &&
        /^\s*(?:(?:full\s+)?name\s*[:=：]|नाम\s*[:：])/iu.test(row)
      regions.push({
        kind,
        box,
        idNumber,
        holderName,
        sources: [source],
        anchored,
      })
    }
    for (const match of row.matchAll(aadhaarShape)) {
      // Correct for likely OCR substitutions by covering the original pixels.
      // Never require a valid first digit, confidence score or checksum.
      const digits = match[0].replace(/\D/g, "")
      if (digits.length < (isId ? 8 : 11)) continue
      region("AADHAAR", match.index, match.index + match[0].length, true)
      uncertain ||= digits.length !== 12 || !validVerhoeff(digits)
    }
    if (
      printedNotice.test(row) ||
      (isId && idDocument.test(row) && !/\d/.test(row))
    )
      continue

    const label = hindiFields.exec(row)
    if (isId && label) {
      const field = label[1]
      const kind =
        field === "नाम"
          ? "HINDI_NAME"
          : field === "पता"
            ? "ADDRESS"
            : field.startsWith("जन्म")
              ? "DOB"
              : "GENDER"
      region(
        kind,
        /^(पुरुष|महिला)$/.test(field) ? 0 : label[0].length,
        row.length
      )
    }
    // Aadhaar fronts can list an unlabelled local-script name on either
    // side of the Latin-script name. Use the identity rows as anchors.
    const hindiName =
      /^(?:SAMPLE\s+)?([\p{Script=Devanagari}\p{M}]+(?:\s+[\p{Script=Devanagari}\p{M}]+){1,3})\s*$/u.exec(
        row
      )
    const next = page[index + 1] ?? ""
    const beforeLatinName =
      /^[A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’-]+){1,3}\s*$/u.test(next)
    if (isId && hindiName) {
      const current = rowBounds[index]
      const near = (i: number) => {
        const box = rowBounds[i]
        const size = Math.max(box.height, current.height)
        return (
          Math.abs(box.x - current.x) <= size * 2 &&
          Math.abs(box.y - current.y) <= size * 6
        )
      }
      const afterLatinName =
        page.some(
          (line, i) =>
            rowBounds[i].y < current.y &&
            near(i) &&
            /^[^\p{L}]*(?:n?ame|full name)[ .:：=]+[A-Z][\p{L}'’-]+/iu.test(
              line
            )
        ) &&
        page.some(
          (line, i) =>
            rowBounds[i].y > current.y &&
            near(i) &&
            /\b(?:date\s+of\s+(?:birth|birt)|dob)\b/i.test(line)
        )
      if (beforeLatinName || afterLatinName) {
        const start = row.indexOf(hindiName[1])
        region(
          "HINDI_NAME",
          start,
          start + hindiName[1].length,
          false,
          "ocr",
          true
        )
      }
    }
    if (
      isId &&
      /^(?:\s|पुरुष|महिला|लिंग|[/:-])*(?:male|female|other)\s*$/iu.test(row)
    )
      region("GENDER", 0, row.length)

    // OCR may put a bilingual Address label on a different line, or report
    // a postal line beginning with a slash and house number as ordinary prose.
    if (isId) {
      const address = addressLabel.exec(row)
      if (address)
        region("ADDRESS", address.index + address[0].length, row.length)
      else if (postalAddressLine.test(row)) region("ADDRESS", 0, row.length)
      if (address && !row.slice(address.index + address[0].length).trim()) {
        const anchor = rowBounds[index]
        const next = rowBounds
          .map((box, rowIndex) => ({ box, rowIndex }))
          .filter(
            ({ box, rowIndex }) =>
              rowIndex !== index &&
              box.y >= anchor.y + anchor.height / 2 &&
              box.y - anchor.y <= anchor.height * 2 &&
              Math.abs(box.x - anchor.x) <= Math.max(anchor.height * 2, 12) &&
              postalAddressLine.test(page[rowIndex])
          )
          .sort((a, b) => a.box.y - b.box.y)[0]
        if (next) regions.push({ kind: "ADDRESS", box: next.box })
      }
    }

    const searchable = row.replace(/^\s*SAMPLE\b/iu, (marker) =>
      " ".repeat(marker.length)
    )
    const signature =
      isId && /^\s*(?:signature|हस्ताक्षर)\s*[:：]\s*\S/iu.exec(row)
    if (signature) region("SIGNATURE", signature.index, row.length)
    const found = mask(searchable, new Map(), fieldPolicy, detect)
    uncertain ||= found.uncertain
    for (const range of found.ranges) {
      const kind = placeholderKind(range.tag)
      // The image-specific detector above handles Aadhaar. A misread value
      // following an Aadhaar label must never satisfy the image review gate.
      if (kind === "AADHAAR") continue
      const value = row.slice(range.start, range.end).trim()
      region(
        kind === "NAME" && /father['’]?s?\s+name/i.test(row)
          ? "FATHER_NAME"
          : kind === "DATE" &&
              (label?.[1].startsWith("जन्म") ||
                /\b(?:DOB|date of birth)\b/i.test(row))
            ? "DOB"
            : kind,
        range.start,
        range.end,
        (kind === "PAN" && /^[A-Z]{5}\d{4}[A-Z]$/i.test(value)) ||
          (kind === "PASSPORT" && /^[A-Z]\d{7}$/i.test(value)),
        range.nameModel ? "name model" : "ocr"
      )
    }
  }
  return {
    regions: regions.filter(
      ({ kind, box }) => kind !== "NAME" || !isNoticeName(box, notices)
    ),
    isId,
    isPan,
    uncertain,
  }
}

export function combineRegions(regions: Region[]) {
  const groups: Region[] = []
  for (const region of regions) {
    const existing = groups.find(({ kind, box }) => {
      if (kind !== region.kind) return false
      const w =
        Math.min(box.x + box.width, region.box.x + region.box.width) -
        Math.max(box.x, region.box.x)
      const h =
        Math.min(box.y + box.height, region.box.y + region.box.height) -
        Math.max(box.y, region.box.y)
      return (
        w > 0 &&
        h > 0 &&
        w * h >=
          0.7 *
            Math.max(
              box.width * box.height,
              region.box.width * region.box.height
            )
      )
    })
    if (!existing) groups.push(region)
    else {
      existing.box = union([existing.box, region.box])
      existing.idNumber ||= region.idNumber
      existing.holderName ||= region.holderName
      existing.anchored ||= region.anchored
      existing.sources = [
        ...new Set([
          ...(existing.sources ?? ["ocr"]),
          ...(region.sources ?? ["ocr"]),
        ]),
      ]
    }
  }
  return groups
}
