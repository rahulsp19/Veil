import type { IdReviewField, OcrWord, Region } from "./imageRegions.ts"
import {
  groupOcrWords,
  nearbyOcrGroups,
  wordBounds,
  type TicketPass,
} from "./ticketRegions.ts"

const labelled = [
  [
    "FATHER_NAME",
    /^(?:father['’]?s?|parent['’]?s?)\s+name\b/i,
    /^[\p{L}\p{M} .’'-]{2,80}$/u,
  ],
  [
    "NAME",
    /^(?:(?:full|cardholder|holder|customer)\s+)?name\b|^नाम(?=\s|[:：])/iu,
    /^[\p{L}\p{M} .’'-]{2,80}$/u,
  ],
  [
    "LICENCE",
    /^(?:(?:driving|driver['’]?s?)\s+)?licen[cs]e\s+(?:no\.?|number)\b/i,
    /^(?=.{5,36}$)(?=.*\d)[a-z0-9 /-]+$/i,
  ],
  ["PASSPORT", /^passport\s+(?:no\.?|number)\b/i, /^[a-z0-9]{6,12}$/i],
  [
    "PAN",
    /^(?:pan(?:\s+(?:no\.?|number))?|permanent\s+account\s+number)\b/i,
    /^[a-z]{5}\s*\d{4}\s*[a-z]$/i,
  ],
  [
    "AADHAAR",
    /^(?:aadhaar\s+(?:no\.?|number)|आधार\s+संख्या)(?=\s|[:：]|$)/iu,
    /^\d{4}[- ]?\d{4}[- ]?\d{4}$/,
  ],
  [
    "DOB",
    /^(?:dob|date\s+of\s+birth|birth\s+date)\b/i,
    /^\d{1,4}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,4}$/,
  ],
  [
    "EXPIRY",
    /^(?:(?:date\s+of\s+)?expir(?:y|ation)(?:\s+date)?|valid\s+until)\b/i,
    /^\d{1,4}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,4}$/,
  ],
  [
    "ISSUE_DATE",
    /^(?:date\s+of\s+issue|issu(?:e|ed)(?:\s+(?:date|on))?)\b/i,
    /^\d{1,4}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,4}$/,
  ],
  ["GENDER", /^(?:gender|sex)\b/i, /^(?:female|male|other|[mfx])$/i],
  [
    "ADDRESS",
    /^(?:(?:residential|mailing|postal)\s+)?address\b|^पता(?=\s|[:：])/iu,
    /^(?=.{5,110}$)(?=.*\p{L})[\p{L}\p{M}\d #,./’'-]+$/u,
  ],
  ["ACCOUNT", /^(?:bank\s+)?account\s+(?:no\.?|number)\b/i, /^[\d -]{8,25}$/],
  ["IFSC", /^ifsc(?:\s+code)?\b/i, /^[a-z]{4}[0o][a-z0-9]{6}$/i],
  [
    "AMOUNT",
    /^(?:(?:available|closing|opening)\s+)?balance\b/i,
    /^(?:(?:INR|Rs\.?|₹)\s*)?\d[\d,. ]*$/i,
  ],
  [
    "REFERENCE",
    /^(?:payment|booking|reservation|transaction)\s+(?:reference|ref|code|id)\b/i,
    /^[a-z0-9-]{5,32}$/i,
  ],
  ["EMAIL", /^e-?mail(?:\s+address)?\b/i, /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i],
  [
    "PHONE",
    /^(?:contact\s+)?(?:mobile|phone)(?:\s+(?:no\.?|number))?\b/i,
    /^\+?[\d(). -]{7,24}$/,
  ],
  [
    "SECRET",
    /^(?:otp|password|passcode|api\s+key|access\s+token|verification\s+code)\b/i,
    /^\S{4,120}$/,
  ],
] as const

const nonValue =
  /^(?:nationality|statement period|branch type|total|description|credits?|debits?|instructions?|scan code|signature|government|passport|access barcode|receipt)\b/i
const machineReadable =
  /^(?=.{18,58}$)(?=(?:[^<«‹]*[<«‹]){2})[A-Z0-9<«‹{}(/]+$/i
const uncertainNameLabel = /^[a-z"“]?(?:ame|ave|are|eme)\b/i
const otpLabel =
  /^(?:otp|one[- ]time (?:code|passcode|password)|verification code|o[tr][ef]|0tp)(?=[\s:：]|$)/i
const statementAmount = /(?<!\p{L})(?:INR|Rs\.?|₹)\s*\d(?:[\d,. ]*\d)?/iu
const statementIfsc = /\b[a-z]{4}[0o][a-z0-9]{6}\b/i
const receiptAddress =
  /^\d{1,6}[a-z]?\s+[\p{L}\p{M}\d .'’-]{2,72}\b(?:road|rd|street|st|lane|avenue|ave|drive|marg|nagar|sector)\b[,\p{L}\p{M}\d .'’/-]*$/iu
const phoneSpelling = /^(?:\+91[ -]?)?\d{5}[ -]\d{5}$/

function matchingWords(words: OcrWord[], match: RegExpMatchArray) {
  const start = match.index ?? 0
  const end = start + match[0].length
  let offset = 0
  return words.filter(({ text }) => {
    const left = offset
    offset += text.length + 1
    return left < end && offset - 1 > start
  })
}

export function identifyDocument(passes: TicketPass[]) {
  const rows = passes.flatMap(({ lines }) =>
    lines.map((line) => line.map(({ text }) => text).join(" "))
  )
  if (rows.some((row) => /\bpassport\b/i.test(row))) return "passport"
  if (
    rows.some((row) =>
      /\b(?:driving|driver['’]?s?)\s+licen[cs]e\b|\blicen[cs]e\s+(?:no\.?|number)\b/i.test(
        row
      )
    )
  )
    return "licence"
  if (
    rows.some((row) =>
      /\b(?:bank|account)\b[^\p{L}\p{N}]+statement\b/iu.test(row)
    ) ||
    (rows.some((row) => /\bstatement\b/i.test(row)) &&
      rows.some((row) => /\baccount\s+(?:no\.?|number)\b/i.test(row)) &&
      rows.some((row) => /\b(?:debit|credit|ifsc)\b/i.test(row)))
  )
    return "statement"
  if (
    rows.some((row) =>
      /\b(?:payment|sales|purchase|tax)\s+receipt\b/i.test(row)
    )
  )
    return "receipt"
}

export function findDocumentText(
  passes: TicketPass[],
  document: ReturnType<typeof identifyDocument>,
  identityContext = false
) {
  const regions: Region[] = []
  const unverified: Region[] = []
  const present = new Set<string>()
  const hasValue = new Set<string>()
  const mrzRows: Region[] = []
  const authScreen =
    !document &&
    passes.some(({ lines }) => {
      const text = lines
        .map((line) => line.map(({ text }) => text).join(" "))
        .join("\n")
      return (
        /\bscreenshot\b/i.test(text) &&
        /\b(?:api key|otp|verification code|two-factor)\b/i.test(text)
      )
    })
  function add(kind: string, words: OcrWord[]) {
    const box = wordBounds(words.map((word) => word.box))
    regions.push({
      kind,
      box,
      idNumber: /^(?:AADHAAR|PAN|PASSPORT|LICENCE)$/.test(kind),
      holderName: kind === "NAME",
      anchored: true,
      sources: ["ocr"],
    })
  }
  for (const { lines, turns } of passes) {
    const groups = groupOcrWords(lines, turns)
    if (document === "passport" && turns === 0) {
      for (const line of lines) {
        if (machineReadable.test(line.map(({ text }) => text).join("")))
          add("MRZ", line)
      }
    }
    for (const group of groups) {
      if (
        document === "passport" &&
        machineReadable.test(group.text.replace(/\s/g, ""))
      ) {
        add("MRZ", group.words)
        const region = regions[regions.length - 1]
        if (
          !mrzRows.some(
            ({ box }) =>
              Math.abs(box.y - region.box.y) <
              Math.min(box.height, region.box.height) * 0.75
          )
        )
          mrzRows.push(region)
        continue
      }
      const field =
        (authScreen && otpLabel.test(group.text)
          ? (["OTP", otpLabel, /^\d{4,8}$/] as const)
          : undefined) ??
        labelled.find(([, label]) => label.test(group.text)) ??
        ((identityContext || document === "statement") &&
        uncertainNameLabel.test(group.text)
          ? ([
              "NAME",
              uncertainNameLabel,
              /^\p{Lu}[\p{L}\p{M}’'-]*(?: +\p{Lu}[\p{L}\p{M}’'-]*){1,3}$/u,
            ] as const)
          : undefined)
      if (!field) continue
      const [kind, label, pattern] = field
      present.add(kind)
      const first = group.text.match(label)?.[0].length ?? 0
      const prefix =
        first +
        (group.text.slice(first).match(/^[\s:：=#–—.-]*/)?.[0].length ?? 0)
      let offset = 0
      const tail = group.words.filter(({ text }) => {
        offset += text.length + 1
        return offset - 1 > prefix
      })
      if (
        tail.length &&
        /[\p{L}\d]/u.test(group.text.slice(prefix)) &&
        !nonValue.test(group.text.slice(prefix))
      )
        hasValue.add(kind)
      const valid = (value: string) =>
        !nonValue.test(value) &&
        !(authScreen && otpLabel.test(value)) &&
        !labelled.some(([, other]) => other.test(value)) &&
        pattern.test(value)
      const recordUnverifiedValue = (words: OcrWord[], text: string) => {
        if (
          turns !== 0 ||
          !/^(?:AMOUNT|IFSC|ACCOUNT|PHONE|OTP)$/.test(kind) ||
          !/\d/.test(text) ||
          nonValue.test(text) ||
          labelled.some(([, other]) => other.test(text))
        )
          return
        unverified.push({
          kind,
          box: wordBounds(words.map(({ box }) => box)),
          sources: ["ocr"],
        })
        hasValue.add(kind)
      }
      if (tail.length && valid(group.text.slice(prefix))) {
        add(kind, tail)
      } else if (tail.length) {
        recordUnverifiedValue(tail, group.text.slice(prefix))
      } else if (!tail.length) {
        const neighbours = nearbyOcrGroups(group, groups)
        const neighbour = neighbours.find(({ text }) => valid(text))
        if (neighbour) add(kind, neighbour.words)
        else if (neighbours.length)
          recordUnverifiedValue(neighbours[0].words, neighbours[0].text)
      }
    }
    for (const group of groups) {
      // These shapes can identify sensitive values even when glare removes
      // the label. Keep the fallback scoped to the matching document context.
      if (document === "statement") {
        for (const [kind, shape] of [
          ["AMOUNT", statementAmount],
          ["IFSC", statementIfsc],
        ] as const) {
          const match = group.text.match(shape)
          if (match) add(kind, matchingWords(group.words, match))
        }
      }
      if (authScreen && phoneSpelling.test(group.text))
        add("PHONE", group.words)
      if (document === "receipt" && receiptAddress.test(group.text)) {
        const continuation = group.text.endsWith(",")
          ? nearbyOcrGroups(group, groups).find(
              ({ text, box }) =>
                box.x >= group.box.x + group.box.width - 5 &&
                /^[\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){1,3}$/u.test(text) &&
                !nonValue.test(text) &&
                !labelled.some(([, label]) => label.test(text))
            )
          : undefined
        add("ADDRESS", [...group.words, ...(continuation?.words ?? [])])
      }
    }
  }
  return {
    regions,
    unverified,
    present,
    hasValue,
    authScreen,
    mrzLines: mrzRows.length,
  }
}

export function requiredDocumentFields(
  document: ReturnType<typeof identifyDocument>,
  fields: ReturnType<typeof findDocumentText>,
  regions: Region[]
): IdReviewField[] {
  const present = (kind: string) => fields.present.has(kind)
  const anchored = (kind: string) =>
    regions.some((region) => region.kind === kind && region.anchored)
  const required: IdReviewField[] = []
  if (document === "passport" || document === "licence") {
    if (!anchored(document === "passport" ? "PASSPORT" : "LICENCE"))
      required.push("id")
    if (!anchored("NAME")) required.push("name")
    if (!anchored("DOB")) required.push("dob")
    // A face detector can locate facial features without locating the whole
    // portrait, particularly on an unfamiliar identity layout.
    required.push("face")
  }
  if (document === "passport") {
    if (!anchored("EXPIRY")) required.push("expiry")
    required.push("mrz")
  }
  if (
    (document === "licence" || document === "receipt" || present("ADDRESS")) &&
    !anchored("ADDRESS")
  )
    required.push("address")
  if ((document === "statement" || present("ACCOUNT")) && !anchored("ACCOUNT"))
    required.push("financial")
  if ((document === "statement" || present("IFSC")) && !anchored("IFSC"))
    required.push("ifsc")
  if ((document === "statement" || present("AMOUNT")) && !anchored("AMOUNT"))
    required.push("balance")
  if (
    (document === "receipt" || present("REFERENCE")) &&
    !anchored("REFERENCE")
  )
    required.push("payment")
  if ((document === "statement" || present("NAME")) && !anchored("NAME"))
    required.push("name")
  if (present("GENDER") && !anchored("GENDER")) required.push("gender")
  if (present("ISSUE_DATE") && !anchored("ISSUE_DATE")) required.push("issued")
  if (present("EMAIL") && !anchored("EMAIL")) required.push("ticketEmail")
  if ((fields.authScreen || present("PHONE")) && !anchored("PHONE"))
    required.push("ticketPhone")
  if (present("SECRET") && !anchored("SECRET")) required.push("secret")
  if (present("OTP") && !anchored("OTP")) required.push("otp")
  return [...new Set(required)]
}
