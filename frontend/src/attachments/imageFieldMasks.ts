import type { Box, Region } from "./imageRegions.ts"

const fieldKinds: Record<string, string> = {
  PAN: "ID_NUMBER",
  AADHAAR: "ID_NUMBER",
  DATE: "DOB",
}

const idKinds = new Set([
  "ID_NUMBER",
  "NAME",
  "HINDI_NAME",
  "FATHER_NAME",
  "DOB",
  "GENDER",
  "ADDRESS",
  "PHONE",
  "FACE",
  "QR",
  "SIGNATURE",
  "ISSUE_DATE",
])

function kindOf(region: Region) {
  return fieldKinds[region.kind] ?? region.kind
}

function area({ width, height }: Box) {
  return width * height
}

function intersection(a: Box, b: Box) {
  return (
    Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  )
}

function envelope(a: Box, b: Box) {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

export function refineIdMasks(ocrAndVisual: Region[], model: Region[]) {
  const regions = [...model]
  const parent = model.find(({ kind }) => kind === "FATHER_NAME")
  const holder = model.find(({ holderName }) => holderName)
  const id = model.find(({ idNumber }) => idNumber)
  const missingBirthDate = !model.some(({ kind }) => kind === "DOB")
  for (const region of ocrAndVisual) {
    const kind = kindOf(region)
    if (!idKinds.has(kind)) continue
    // An upright PAN name is under its header and above the aligned parent
    // name. Leave enough room for a second script above the supported name.
    if (
      kind === "NAME" &&
      holder &&
      parent &&
      parent.box.y > holder.box.y + holder.box.height &&
      Math.abs(parent.box.x - holder.box.x) < holder.box.height &&
      region.box.y + region.box.height + holder.box.height * 1.25 < holder.box.y
    )
      continue
    const related = model.filter((candidate) => kindOf(candidate) === kind)
    const matches = related.some(
      ({ box }) =>
        intersection(box, region.box) >=
        0.35 * Math.min(area(box), area(region.box))
    )
    // A low-quality PAN scan can misclassify the entire date row as a name.
    // Retain that enclosing mask between the aligned parent and PAN rows,
    // while keeping the missing-date review requirement.
    const possibleBirthDate =
      missingBirthDate &&
      parent &&
      id &&
      region.box.y >= parent.box.y + parent.box.height &&
      region.box.y < id.box.y &&
      region.box.x < parent.box.x + parent.box.width &&
      region.box.x + region.box.width > parent.box.x
    if (
      (kind === "NAME" || kind === "FATHER_NAME") &&
      (related.length || region.sources?.includes("name model")) &&
      !region.anchored &&
      !region.holderName &&
      !matches &&
      !possibleBirthDate
    )
      continue
    if (
      region.sources?.includes("face") &&
      related.length &&
      related.every(({ box }) => area(region.box) > 3.5 * area(box))
    )
      continue
    regions.push(region)
  }
  return mergeIdMasks(regions)
}

export function mergeIdMasks(regions: Region[]) {
  const merged: Region[] = []
  for (const original of regions) {
    let region = original
    for (let index = merged.length - 1; index >= 0; index--) {
      const other = merged[index]
      if (kindOf(region) !== kindOf(other)) continue
      const overlap = intersection(region.box, other.box)
      const box = envelope(region.box, other.box)
      if (
        overlap <= 0 ||
        area(region.box) + area(other.box) - overlap < area(box) * 0.97
      )
        continue
      region = {
        ...region,
        kind:
          region.kind === "DATE" && other.kind === "DOB" ? "DOB" : region.kind,
        box,
        idNumber: region.idNumber || other.idNumber,
        holderName: region.holderName || other.holderName,
        anchored: region.anchored || other.anchored,
        sources: [
          ...new Set([
            ...(region.sources ?? ["ocr"]),
            ...(other.sources ?? ["ocr"]),
          ]),
        ],
      }
      merged.splice(index, 1)
    }
    merged.push(region)
  }
  return merged
}

export function countIdFields(regions: Region[]) {
  return Object.fromEntries(
    [...new Set(regions.map(kindOf))].map((kind) => [kind, 1])
  )
}
