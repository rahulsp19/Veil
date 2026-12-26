import type { Box, OcrWord, Region } from "./imageRegions.ts"
import type { IdReviewField } from "./imageRegions.ts"

export type TicketKind = "train" | "boarding" | "event"
export type TicketPass = { lines: OcrWord[][]; turns: number }
type TicketField = "NAME" | "REFERENCE" | "EMAIL" | "PHONE"
type WordGroup = { words: OcrWord[]; box: Box; text: string }

const labels: [TicketField, RegExp][] = [
  [
    "NAME",
    /^(?:passenger(?:\s+name)?|travell?er(?:\s+name)?|traveler(?:\s+name)?|attendee(?:\s+name)?|ticket\s+holder|guest\s+name)\b/i,
  ],
  [
    "REFERENCE",
    /^(?:pnr(?:\s+(?:no\.?|number|status))?|record\s+locator|booking\s+(?:ref(?:erence)?|code|id|no\.?|number)|(?:order|ticket|reservation|confirmation|admission)\s+(?:id|no\.?|number|code|ref(?:erence)?))\b/i,
  ],
  ["EMAIL", /^(?:e[\s-]?mail(?:\s+address)?)\b/i],
  ["PHONE", /^(?:(?:contact\s+)?(?:mobile|phone)(?:\s+(?:no\.?|number))?)\b/i],
]

const publicLabel =
  /^(?:from|to|arrival|departure|boarding|flight|gate|class|seat|coach|event|venue|starts|access\s+barcode|access|scan\s+code|status|copies)\b/i
const codeHint = /\b(?:qr(?:\s+code)?|scan\s+code|barcode|bar\s+code)\b/i
const contactPatterns: [TicketField, RegExp][] = [
  ["EMAIL", /[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+/g],
  ["PHONE", /(?<!\d)(?:\+91\s?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g],
]

export function identifyTicket(passes: TicketPass[]): TicketKind | undefined {
  const lines = passes.flatMap(({ lines }) =>
    lines.map((words) => words.map(({ text }) => text).join(" "))
  )
  const page = lines.join(" ")
  if (
    /\bboarding\s+(?:pass|card)\b/i.test(page) ||
    (/\brecord\s+locator\b/i.test(page) &&
      /\btravell?er\b/i.test(page) &&
      /\b(?:departure|flight)\b/i.test(page))
  )
    return "boarding"
  if (
    /\b(?:train|rail|railway)\s+(?:e[\s-]?)?(?:ticket|reservation)\b/i.test(
      page
    ) ||
    (/\b(?:rail|railway|train)\b/i.test(page) && /\bpnr\b/i.test(page))
  )
    return "train"
  if (
    /\b(?:event|concert)\s+(?:ticket|pass|admission)\b/i.test(page) ||
    (/\badmit\s+one\b/i.test(page) &&
      /\b(?:order|attendee|venue|entry)\b/i.test(page))
  )
    return "event"
}

function frame(box: Box, turns: number): Box {
  if (turns === 1)
    return {
      x: -box.y - box.height,
      y: box.x,
      width: box.height,
      height: box.width,
    }
  if (turns === 3)
    return {
      x: box.y,
      y: -box.x - box.width,
      width: box.height,
      height: box.width,
    }
  return box
}

export function wordBounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  }
}

export function groupOcrWords(lines: OcrWord[][], turns: number): WordGroup[] {
  return lines.flatMap((line) => {
    const spans: OcrWord[][] = []
    for (const word of line) {
      const preceding = spans.at(-1)?.at(-1)
      if (preceding) {
        const left = frame(word.box, turns)
        const right = frame(preceding.box, turns)
        if (
          left.x - (right.x + right.width) <=
          Math.max(left.height, right.height) * 1.65
        ) {
          spans.at(-1)?.push(word)
          continue
        }
      }
      spans.push([word])
    }
    return spans.map((words) => ({
      text: words.map(({ text }) => text).join(" "),
      words,
      box: wordBounds(words.map(({ box }) => frame(box, turns))),
    }))
  })
}

export function nearbyOcrGroups(group: WordGroup, rows: WordGroup[]) {
  const right = rows
    .filter(({ box }) => {
      const dx = box.x - group.box.x - group.box.width
      return (
        dx >= -5 &&
        dx <= Math.max(36, group.box.height * 2.6) &&
        Math.abs(box.y + box.height / 2 - group.box.y - group.box.height / 2) <=
          Math.max(box.height, group.box.height) * 0.65
      )
    })
    .sort((a, b) => a.box.x - b.box.x)
  const below = rows
    .filter(({ box }) => {
      const dy = box.y - group.box.y
      return (
        dy >= group.box.height * 0.7 &&
        dy <= Math.max(42, group.box.height * 2.8) &&
        Math.abs(box.x - group.box.x) <= Math.max(19, group.box.height * 1.18)
      )
    })
    .sort((a, b) => a.box.y - b.box.y)
  return [...right, ...below]
}

function isFieldLabel(text: string) {
  return labels.some(([, pattern]) => pattern.test(text))
}

function valueFor(kind: TicketField, words: OcrWord[]) {
  const value = words
    .map(({ text }) => text)
    .join(" ")
    .trim()
  if (
    !value ||
    publicLabel.test(value) ||
    isFieldLabel(value) ||
    codeHint.test(value)
  )
    return
  const compact = value.replace(/[\s-]/g, "")
  switch (kind) {
    case "NAME":
      if (/^[\p{L}\p{M}][\p{L}\p{M} .’'-]{1,78}$/u.test(value))
        return value.toLowerCase()
      break
    case "REFERENCE":
      if (/^[A-Z0-9]{5,19}$/i.test(compact)) return compact.toUpperCase()
      break
    case "EMAIL":
      if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(compact))
        return compact.toLowerCase()
      break
    case "PHONE":
      if (
        /^\+?[\d(). -]{7,22}$/.test(value) &&
        /^\d{7,15}$/.test(value.replace(/\D/g, ""))
      )
        return value.replace(/\D/g, "")
      break
  }
}

export function findTicketText(passes: TicketPass[]) {
  const regions: Region[] = []
  const detected = new Map<TicketField, Set<string>>()
  let expectsEmail = false
  let expectsQr = false
  let expectsBarcode = false
  function add(kind: TicketField, words: OcrWord[], value: string) {
    const entries = detected.get(kind) ?? new Set()
    entries.add(value)
    detected.set(kind, entries)
    regions.push({
      kind,
      sources: ["ocr"],
      box: wordBounds(words.map(({ box }) => box)),
    })
  }
  for (const { lines, turns } of passes) {
    const rows = groupOcrWords(lines, turns)
    for (const group of rows) {
      const text = group.text
      expectsQr ||= /\b(?:qr(?:\s+code)?|scan\s+code)\b/i.test(text)
      expectsBarcode ||= /\b(?:barcode|bar\s+code)\b/i.test(text)
      for (const [kind, pattern] of contactPatterns) {
        for (const match of text.matchAll(pattern)) {
          let offset = 0
          const words = group.words.filter(({ text }) => {
            const start = offset
            offset += text.length + 1
            return (
              start < match.index + match[0].length &&
              start + text.length > match.index
            )
          })
          const value = valueFor(kind, words)
          if (value) add(kind, words, value)
        }
      }
      const label = labels.find(([, pattern]) => pattern.test(text))
      if (!label) continue
      const [kind, pattern] = label
      expectsEmail ||= kind === "EMAIL"
      const end = text.match(pattern)?.[0].length ?? 0
      const prefix =
        (text.slice(end).match(/^[\s:–—#.-]*/)?.[0].length ?? 0) + end
      let offset = 0
      const tail = group.words.filter(({ text }) => {
        const start = offset
        offset += text.length + 1
        return start + text.length > prefix
      })
      let words = tail
      let value = valueFor(kind, words)
      if (!value && !tail.length) {
        // Tesseract may put an inline label and value in different lines or
        // chunks. Prefer a tightly aligned value to the right over a value
        // under the label so an adjoining label never enters the mask.
        const next = nearbyOcrGroups(group, rows).find((row) =>
          valueFor(kind, row.words)
        )
        if (next) {
          words = next.words
          value = valueFor(kind, words)
        }
      }
      if (!value) continue
      add(kind, words, value)
    }
  }
  const required: IdReviewField[] = []
  if (!detected.has("NAME")) required.push("passenger")
  if (!detected.has("REFERENCE")) required.push("reference")
  if (expectsEmail && !detected.has("EMAIL")) required.push("ticketEmail")
  if (!detected.has("PHONE")) required.push("ticketPhone")
  return {
    regions,
    required,
    expectsQr,
    expectsBarcode,
    counts: Object.fromEntries(
      [...detected].map(([kind, values]) => [kind, values.size])
    ),
  }
}
