import { placeholderKind, type Vault } from "./privacy.ts"

export type ImageReplyKind = "PAN" | "Aadhaar" | "Name"
export type ImageReplyValues = Partial<Record<ImageReplyKind, string>>

export function normalizeImageReplyValue(kind: ImageReplyKind, text: string) {
  const value = text.trim().replace(/\s+/g, " ")
  if (kind === "PAN") {
    const pan = value.toUpperCase().replace(/ /g, "")
    return /^[A-Z]{5}\d{4}[A-Z]$/.test(pan) ? pan : undefined
  }
  if (kind === "Aadhaar") {
    const number = value.replace(/[ -]/g, "")
    return /^\d{12}$/.test(number)
      ? number.replace(/(\d{4})(?=\d)/g, "$1 ")
      : undefined
  }
  return value.length <= 100 &&
    /^(?=.*\p{L})[\p{L}\p{M}]+(?:[ .'’-][\p{L}\p{M}]+)*\.?$/u.test(value)
    ? value
    : undefined
}

export function addImageReplyValues(
  values: ImageReplyValues,
  previous: Vault,
  reserved: ReadonlySet<string>
) {
  const vault = new Map(previous)
  const blocked = new Set(
    [...vault.keys(), ...reserved].map((tag) => tag.toUpperCase())
  )
  const references: string[] = []
  for (const kind of ["PAN", "Aadhaar", "Name"] as const) {
    if (!values[kind]) continue
    const value = normalizeImageReplyValue(kind, values[kind])
    if (!value)
      throw new Error("Check the reviewed document values before sending.")
    let tag = [...vault].find(
      ([tag, original]) =>
        placeholderKind(tag) === kind.toUpperCase() &&
        normalizeImageReplyValue(kind, original) === value
    )?.[0]
    if (!tag) {
      let suffix = 0
      do tag = "[" + kind + "_" + ++suffix + "]"
      while (blocked.has(tag.toUpperCase()))
      vault.set(tag, value)
      blocked.add(tag.toUpperCase())
    }
    references.push(tag)
  }
  return { vault, references }
}

export function withImageReferences(
  prompt: string,
  tags: readonly string[] = []
) {
  return tags.length
    ? prompt +
        "\n\nUse these document placeholders exactly wherever the corresponding details belong: " +
        tags.join(", ") +
        "."
    : prompt
}

export function maskKnownImageValues(text: string, vault: Vault) {
  for (const [tag, value] of [...vault].sort((a, b) => b[1].length - a[1].length)) {
    if (!/^\[(?:Name|PAN|Aadhaar|AADHAAR)_/.test(tag)) continue
    const literal = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const pattern =
      placeholderKind(tag) === "AADHAAR"
        ? literal.replace(/ /g, "[ -]?")
        : literal.replace(/ /g, "\\s+")
    const match = new RegExp(
      "(?<![\\p{L}\\p{N}])" + pattern + "(?![\\p{L}\\p{N}])",
      "giu"
    )
    text = text
      .split(/(\[[A-Za-z]+_\d+\])/g)
      .map((part, index) => (index % 2 ? part : part.replace(match, tag)))
      .join("")
  }
  return text
}
