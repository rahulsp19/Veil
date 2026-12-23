export type Vault = Map<string, string>
export type PrivacyMode = "standard" | "expanded"
export type MaskSettings = {
  mode: PrivacyMode
  manual: readonly string[]
  excluded: readonly string[]
}

type Match = { start: number; end: number; kind: string }
export type MaskRange = { start: number; end: number; tag: string }
export type MaskedValue = { tag: string; value: string; kind: string }

const correctableKinds = new Set([
  "NAME",
  "GENDER",
  "ADDRESS",
  "EMAIL",
  "PHONE",
])
const ordinaryFields = new Set(["NAME", "GENDER", "ADDRESS", "DOB", "DATE"])

export function canCorrect({ kind, value }: MaskedValue) {
  if (!correctableKinds.has(kind)) return false
  if (kind === "PHONE") return /^\+91[ -]?[6-9]\d{4}[ -]?\d{5}$/.test(value)
  const protectedValue =
    /\b[A-Z]{5}\d{4}[A-Z]\b|\b[A-Z]{4}0[A-Z0-9]{6}\b|(?:\d[ -]?){11}\d|\b(?:sk-|gh[pousr]_|eyJ[A-Za-z0-9_-]+\.)/i
  return !protectedValue.test(value)
}
export function placeholderKind(tag: string) {
  return tag.slice(1, tag.lastIndexOf("_"))
}

const tagNames =
  "EMAIL|PAN|PHONE|AADHAAR|TEXT|NAME|DOB|GENDER|ADDRESS|ACCOUNT|IFSC|AMOUNT|CERTIFICATE|FOLIO|SHARES|PASSPORT|DATE|EMPID|SECRET|CUSTOM"
const token = "\\[(?:" + tagNames + ")_\\d+\\]"
const pattern =
  token +
  "|" +
  /[\w.!#$%&'*+\-/=?^_`{|}~]+@[\w-]+(?:\.[\w-]+)+|\b[A-Z]{5}\d{4}[A-Z]\b|(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)|(?<!\d)(?:\+91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/
    .source
const placeholder = new RegExp("(" + token + ")")

const labels: Record<string, string> = {
  name: "NAME",
  "full name": "NAME",
  "father's name": "NAME",
  "father’s name": "NAME",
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
  ifsc: "IFSC",
  "ifsc code": "IFSC",
  balance: "AMOUNT",
  "net pay": "AMOUNT",
  "certificate no": "CERTIFICATE",
  "certificate number": "CERTIFICATE",
  "folio no": "FOLIO",
  "folio number": "FOLIO",
  shares: "SHARES",
  "passport no": "PASSPORT",
  "passport number": "PASSPORT",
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
  "secret key": "SECRET",
  cvv: "SECRET",
}
const fieldName = "(?:" + Object.keys(labels).join("|") + ")\\.?"
const colon = "[ \\t]*[:=][ \\t]*"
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
  document = false,
  settings?: MaskSettings
) {
  const vault = new Map(previous)
  const inverse = new Map(
    [...vault].map(([tag, value]) => [placeholderKind(tag) + "\0" + value, tag])
  )
  const matches: Match[] = []
  const detected = new Set<string>()
  const entries = new Map<string, MaskedValue>()
  const ranges: MaskRange[] = []

  function overlaps(start: number, end: number) {
    return matches.some((match) => match.start < end && match.end > start)
  }

  for (const field of text.matchAll(new RegExp(fieldPattern, "gim"))) {
    const [, prefix, label, raw] = field
    const kind = labels[label.toLowerCase().replace(/\.$/, "")]
    if (!document && settings?.mode !== "expanded" && ordinaryFields.has(kind))
      continue
    const start = field.index + prefix.length
    const end = start + raw.trimEnd().length
    if (end > start) matches.push({ start, end, kind })
  }
  for (const value of text.matchAll(new RegExp(pattern, "gi"))) {
    const start = value.index
    const end = start + value[0].length
    if (!overlaps(start, end))
      matches.push({ start, end, kind: kindOf(value[0]) })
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
  for (const { start, end, kind } of matches.sort(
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
      } while (vault.has(tag) || text.includes(tag))
      vault.set(tag, value)
      inverse.set(key, tag)
    }
    if (kind !== "TEXT") {
      detected.add(tag)
      ranges.push({ start, end, tag })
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
  }
}
export function replyParts(text: string, vault: Vault, streaming = false) {
  const tail = streaming ? text.match(/\[[A-Z_0-9]*$/)?.[0] : undefined
  const visible =
    tail && [...vault.keys()].some((key) => key.startsWith(tail))
      ? text.slice(0, -tail.length)
      : text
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
