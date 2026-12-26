export type Vault = Map<string, string>
export type PrivacyMode = "basic" | "balanced" | "strict"
export type MaskSettings = {
  mode: PrivacyMode
  manual: readonly string[]
  excluded: readonly string[]
  reservedTags?: ReadonlySet<string>
}

export type Match = {
  start: number
  end: number
  kind: string
  nameModel?: true
}
export type NameScan = { matches: Match[]; uncertain: boolean }
export type NameDetector = (text: string) => NameScan
export type MaskRange = {
  start: number
  end: number
  tag: string
  nameModel?: true
}
export type MaskedValue = { tag: string; value: string; kind: string }

const correctableKinds = new Set([
  "NAME",
  "GENDER",
  "ADDRESS",
  "EMAIL",
  "PHONE",
])
const balancedFields = new Set(["NAME", "ADDRESS", "DOB"])
const strictFields = new Set(["GENDER", "DATE"])

export function normalizeMode(mode: unknown): PrivacyMode {
  if (mode === "basic") return "basic"
  if (mode === "strict" || mode === "expanded") return "strict"
  return "balanced"
}

function enabled(kind: string, mode: PrivacyMode) {
  if (strictFields.has(kind)) return mode === "strict"
  if (balancedFields.has(kind)) return mode !== "basic"
  return true
}

export function canCorrect({ kind, value }: MaskedValue) {
  if (!correctableKinds.has(kind)) return false
  if (kind === "PHONE") return /^\+91[ -]?[6-9]\d{4}[ -]?\d{5}$/.test(value)
  const protectedValue =
    /\b[A-Z]{5}\d{4}[A-Z]\b|\b[A-Z]{4}0[A-Z0-9]{6}\b|(?:\d[ -]?){11}\d|\b(?:sk-|gh[pousr]_|eyJ[A-Za-z0-9_-]+\.)/i
  return !protectedValue.test(value)
}
export function placeholderKind(tag: string) {
  return tag.slice(1, tag.lastIndexOf("_")).toUpperCase()
}

const tagNames = [
  "EMAIL",
  "PAN",
  "PHONE",
  "AADHAAR",
  "TEXT",
  "NAME",
  "DOB",
  "GENDER",
  "ADDRESS",
  "ACCOUNT",
  "IFSC",
  "AMOUNT",
  "CERTIFICATE",
  "FOLIO",
  "SHARES",
  "PASSPORT",
  "LICENCE",
  "REFERENCE",
  "DATE",
  "EMPID",
  "SECRET",
  "CUSTOM",
]
const token =
  "\\[(?:" + [...tagNames, "Aadhaar", "Name"].join("|") + ")_\\d+\\]"
const pattern =
  token +
  "|" +
  /[\w.!#$%&'*+\-/=?^_`{|}~]+@[\w-]+(?:\.[\w-]+)+|\b[A-Z]{5}\d{4}[A-Z]\b|(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)|(?<!\d)(?:\+91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/
    .source
const placeholder = new RegExp("(" + token + ")")
export function collectPlaceholders(texts: readonly string[]) {
  const tags = new RegExp(token, "g")
  return new Set(texts.flatMap((text) => text.match(tags) ?? []))
}
const protectedPatterns: [string, RegExp][] = [
  [
    "SECRET",
    /\b(?:sk-(?:proj-|ant-|live-|svcacct-)?|gsk_|gh[pousr]_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{12,}|\bAIza[A-Za-z0-9_-]{35}\b|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  ],
  [
    "SECRET",
    /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY-----|$)/g,
  ],
  ["IFSC", /\b[A-Z]{4}0[A-Z0-9]{6}\b/gi],
  ["ACCOUNT", /(?<!\d)(?:\d[ -]?){12,18}\d(?![ -]?\d)/g],
]
const addressPattern =
  /(?<![\w/])\d{1,6}[A-Za-z]?\s+(?:[\p{L}][\p{L}\p{M}.'-]*\s+){1,6}(?:Road|Rd\.?|Street|St\.?|Avenue|Ave\.?|Lane|Drive|Boulevard|Way|Nagar|Sector|Marg)\b/giu
const datePattern =
  /\b(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4})\b/gi

function validCard(value: string) {
  const digits = value.replace(/\D/g, "")
  if (/^(\d)\1+$/.test(digits)) return false
  return (
    [...digits].reverse().reduce((total, digit, index) => {
      const score = Number(digit) * (index % 2 ? 2 : 1)
      return total + (score > 9 ? score - 9 : score)
    }, 0) %
      10 ===
    0
  )
}

const labels: Record<string, string> = {
  name: "NAME",
  "full name": "NAME",
  "father's name": "NAME",
  "father’s name": "NAME",
  email: "EMAIL",
  "email address": "EMAIL",
  phone: "PHONE",
  "phone number": "PHONE",
  mobile: "PHONE",
  "mobile number": "PHONE",
  dob: "DOB",
  "date of birth": "DOB",
  gender: "GENDER",
  address: "ADDRESS",
  "aadhaar no": "AADHAAR",
  "aadhaar number": "AADHAAR",
  pan: "PAN",
  "pan no": "PAN",
  "pan number": "PAN",
  "account no": "ACCOUNT",
  "account number": "ACCOUNT",
  iban: "ACCOUNT",
  ifsc: "IFSC",
  "ifsc code": "IFSC",
  balance: "AMOUNT",
  "net pay": "AMOUNT",
  "certificate no": "CERTIFICATE",
  "certificate number": "CERTIFICATE",
  "folio no": "FOLIO",
  "folio number": "FOLIO",
  shares: "SHARES",
  passport: "PASSPORT",
  "passport no": "PASSPORT",
  "passport number": "PASSPORT",
  "licence no": "LICENCE",
  "licence number": "LICENCE",
  "license no": "LICENCE",
  "license number": "LICENCE",
  pnr: "REFERENCE",
  "pnr no": "REFERENCE",
  "pnr number": "REFERENCE",
  "booking reference": "REFERENCE",
  "booking ref": "REFERENCE",
  "booking code": "REFERENCE",
  "booking id": "REFERENCE",
  "record locator": "REFERENCE",
  "reservation code": "REFERENCE",
  "reservation number": "REFERENCE",
  "confirmation number": "REFERENCE",
  "admission code": "REFERENCE",
  "ticket number": "REFERENCE",
  "ticket id": "REFERENCE",
  "ticket code": "REFERENCE",
  "यात्री का नाम": "NAME",
  "मेरा नाम": "NAME",
  नाम: "NAME",
  expiry: "DATE",
  "expiry date": "DATE",
  "date of expiry": "DATE",
  "employee id": "EMPID",
  "credit card": "ACCOUNT",
  "card number": "ACCOUNT",
  password: "SECRET",
  passcode: "SECRET",
  pin: "SECRET",
  otp: "SECRET",
  "api key": "SECRET",
  "access token": "SECRET",
  "client secret": "SECRET",
  "bearer token": "SECRET",
  "secret key": "SECRET",
  cvv: "SECRET",
}
const fieldName = "(?:" + Object.keys(labels).join("|") + ")\\.?"
const colon = "[ \\t]*[:=：＝][ \\t]*"
const fieldPattern =
  "((?:^|[|\\t]|[;,][ \\t]*|(?<! )[ ]+(?=" +
  fieldName +
  colon +
  "))[ \\t]*(" +
  fieldName +
  ")" +
  colon +
  ")([^\\r\\n|\\t]+?)(?=[\\r\\n|\\t]|(?<![;, ])[;, ]+[ \\t]*" +
  fieldName +
  colon +
  "|$)"

function kindOf(value: string) {
  if (value.startsWith("[")) return "TEXT"
  if (value.includes("@")) return "EMAIL"
  if (/^[A-Z]{5}/i.test(value)) return "PAN"
  if (value.replace(/\D/g, "").length === 12 && !value.startsWith("+"))
    return "AADHAAR"
  return "PHONE"
}

export function mask(
  text: string,
  previous: Vault,
  settings?: MaskSettings,
  nameDetector?: NameDetector,
  preservePlaceholders = false
) {
  const mode = normalizeMode(settings?.mode)
  const vault = new Map(previous)
  const inverse = new Map(
    [...vault].map(([tag, value]) => [placeholderKind(tag) + "\0" + value, tag])
  )
  const matches: Match[] = []
  const detected = new Set<string>()
  const entries = new Map<string, MaskedValue>()
  const ranges: MaskRange[] = []
  const nameExclusions: { start: number; end: number }[] = []
  let uncertain = false
  const placeholderValue = new RegExp("^" + token + "[.,;!?]?$")

  function overlaps(start: number, end: number) {
    return matches.some((match) => match.start < end && match.end > start)
  }

  for (const field of text.matchAll(new RegExp(fieldPattern, "gim"))) {
    const [, prefix, label, raw] = field
    const kind = labels[label.toLowerCase().replace(/\.$/, "")]
    const start = field.index + prefix.length
    const end = start + raw.trimEnd().length
    nameExclusions.push({
      start: field.index,
      end: enabled(kind, mode) ? start : end,
    })
    if (!enabled(kind, mode)) continue
    if (preservePlaceholders && placeholderValue.test(raw.trim()))
      continue
    if (end > start) {
      matches.push({ start, end, kind })
      if (kind === "EMAIL" && !/\S+@\S+\.\S+/.test(raw)) uncertain = true
      if (kind === "PHONE" && !/\d{7,15}/.test(raw.replace(/\D/g, "")))
        uncertain = true
    }
  }
  if (mode !== "basic") {
    const introduction =
      /(?:^|[\s।])(?:मेरा|इनका|उनका)\s+नाम\s+([\p{Script=Devanagari}\p{M}]+(?:[ \t]+[\p{Script=Devanagari}\p{M}]+){0,4}?)[ \t]+(?:है|था|हैं)(?=$|[\s।,.!?])/gmu
    for (const value of text.matchAll(introduction)) {
      const start = value.index + value[0].lastIndexOf(value[1])
      const end = start + value[1].length
      if (!overlaps(start, end)) matches.push({ start, end, kind: "NAME" })
    }
  }
  for (const [kind, regex] of protectedPatterns) {
    for (const match of text.matchAll(regex)) {
      const start = match.index
      const end = start + match[0].length
      if (kind === "ACCOUNT" && !validCard(match[0])) continue
      // A protected value wins even if it crosses a less sensitive match.
      let combinedStart = start
      let combinedEnd = end
      for (let i = matches.length - 1; i >= 0; i--) {
        const prior = matches[i]
        if (prior.end <= combinedStart || prior.start >= combinedEnd) continue
        combinedStart = Math.min(prior.start, combinedStart)
        combinedEnd = Math.max(prior.end, combinedEnd)
        matches.splice(i, 1)
      }
      matches.push({ start: combinedStart, end: combinedEnd, kind })
    }
  }
  for (const value of text.matchAll(new RegExp(pattern, "gi"))) {
    const start = value.index
    const end = start + value[0].length
    const kind = kindOf(value[0])
    if (
      !(kind === "TEXT" && preservePlaceholders) &&
      enabled(kind, mode) &&
      !overlaps(start, end)
    )
      matches.push({ start, end, kind })
  }
  if (mode !== "basic") {
    const birthDate = new RegExp(
      "\\b(?:born(?:[ \\t]+on)?|date of birth|dob)[ \\t]*[:=]?[ \\t]*(" +
        datePattern.source +
        ")",
      "gi"
    )
    for (const value of text.matchAll(birthDate)) {
      const end = value.index + value[0].length
      const start = end - value[1].length
      if (!overlaps(start, end)) matches.push({ start, end, kind: "DOB" })
    }
    for (const [kind, regex] of [
      ["ADDRESS", addressPattern],
      ["DATE", datePattern],
    ] as const) {
      if (!enabled(kind, mode)) continue
      for (const value of text.matchAll(regex)) {
        const start = value.index
        const end = start + value[0].length
        if (!overlaps(start, end)) matches.push({ start, end, kind })
      }
    }
  }
  if (mode !== "basic" && nameDetector) {
    // Preserve string offsets while keeping already classified tokens out of the name model.
    const classified = [...nameExclusions, ...matches]
    if (preservePlaceholders) {
      for (const match of text.matchAll(new RegExp(token, "g")))
        classified.push({
          start: match.index,
          end: match.index + match[0].length,
        })
    }
    let modelInput = text
    for (const { start, end } of classified) {
      modelInput =
        modelInput.slice(0, start) +
        modelInput.slice(start, end).replace(/[^\r\n]/g, " ") +
        modelInput.slice(end)
    }
    const names = nameDetector(modelInput)
    uncertain ||= names.uncertain
    for (const match of names.matches) {
      if (!overlaps(match.start, match.end))
        matches.push({ ...match, nameModel: true })
    }
  }

  // A manual rule can extend an automatic match without exposing any part of it.
  for (const value of settings?.manual ?? []) {
    if (!value) continue
    for (
      let start = text.indexOf(value);
      start >= 0;
      start = text.indexOf(value, start + value.length)
    ) {
      let end = start + value.length
      let combinedStart = start
      for (let i = matches.length - 1; i >= 0; i--) {
        const match = matches[i]
        if (match.start >= end || match.end <= combinedStart) continue
        combinedStart = Math.min(combinedStart, match.start)
        end = Math.max(end, match.end)
        matches.splice(i, 1)
      }
      matches.push({ start: combinedStart, end, kind: "CUSTOM" })
    }
  }

  let masked = ""
  let cursor = 0
  for (const { start, end, kind, nameModel } of matches.sort(
    (a, b) => a.start - b.start
  )) {
    if (start < cursor) continue
    const value = text.slice(start, end)
    if (
      settings?.excluded.includes(value) &&
      canCorrect({ tag: "", value, kind })
    )
      continue
    const key = kind + "\0" + value
    let tag = inverse.get(key)
    if (!tag) {
      let count = 0
      do {
        tag = "[" + kind + "_" + ++count + "]"
      } while (
        vault.has(tag) ||
        settings?.reservedTags?.has(tag) ||
        text.includes(tag)
      )
      vault.set(tag, value)
      inverse.set(key, tag)
    }
    if (kind !== "TEXT") {
      detected.add(tag)
      ranges.push({ start, end, tag, ...(nameModel && { nameModel }) })
      entries.set(tag, { tag, kind, value })
    }
    masked += text.slice(cursor, start) + tag
    cursor = end
  }
  return {
    masked: masked + text.slice(cursor),
    vault,
    count: detected.size,
    detected,
    entries,
    ranges,
    uncertain,
  }
}
export function withoutPartialPlaceholder(text: string) {
  const tail = text.match(/\[([A-Za-z0-9_]{0,32})$/)
  if (!tail) return text
  const stem = tail[1].toUpperCase()
  return tagNames.some(
    (name) =>
      (name + "_").startsWith(stem) ||
      new RegExp("^" + name + "_\\d+$").test(stem)
  )
    ? text.slice(0, tail.index)
    : text
}

export function replyParts(text: string, vault: Vault) {
  const visible = withoutPartialPlaceholder(text)
  return visible.split(placeholder).map((part, index) => {
    const original = index % 2 === 1 ? vault.get(part) : undefined
    return original === undefined
      ? { text: part }
      : { text: original, tag: part }
  })
}

export function restore(text: string, vault: Vault) {
  return replyParts(text, vault)
    .map((part) => part.text)
    .join("")
}
