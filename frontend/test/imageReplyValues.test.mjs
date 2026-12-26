import assert from "node:assert/strict"
import test from "node:test"
import {
  addImageReplyValues,
  maskKnownImageValues,
  normalizeImageReplyValue,
  withImageReferences,
} from "../src/privacy/imageReplyValues.ts"
import { restore, withoutPartialPlaceholder } from "../src/privacy/privacy.ts"
import {
  countIdFields,
  refineIdMasks,
} from "../src/attachments/imageFieldMasks.ts"

test("reviewed image values use a new in-memory vault and safe exact placeholders", () => {
  const previous = new Map()
  const { references, vault } = addImageReplyValues(
    { Aadhaar: "012345678901", Name: "Fictional Person" },
    previous,
    new Set(["[NAME_1]"])
  )
  assert.equal(previous.size, 0)
  assert.deepEqual(references, ["[Aadhaar_1]", "[Name_2]"])
  assert.equal(normalizeImageReplyValue("PAN", "ABCDE 1234 F"), "ABCDE1234F")
  assert.equal(normalizeImageReplyValue("PAN", "ABCDE123F"), undefined)
  assert.equal(
    restore(references.join(" "), vault),
    "0123 4567 8901 Fictional Person"
  )
  assert.equal(
    maskKnownImageValues("fictional person [Name_2] 012345678901", vault),
    "[Name_2] [Name_2] [Aadhaar_1]"
  )
  assert.equal(withoutPartialPlaceholder("Hello [Aadhaa"), "Hello ")
  assert.doesNotMatch(
    withImageReferences("Use the requested details", references),
    /Fictional Person|0123/
  )
})

test("a corroborating portrait prevents a card-sized face mask and overlapping field duplicates count once", () => {
  const portrait = {
    kind: "FACE",
    box: { x: 10, y: 10, width: 50, height: 40 },
    sources: ["field model"],
  }
  const wideFace = {
    kind: "FACE",
    box: { x: 0, y: 0, width: 300, height: 200 },
    sources: ["face"],
  }
  const pan = {
    kind: "PAN",
    idNumber: true,
    box: { x: 80, y: 10, width: 120, height: 20 },
    sources: ["ocr"],
  }
  const modelId = { ...pan, kind: "ID_NUMBER", sources: ["field model"] }
  const regions = refineIdMasks([wideFace, pan], [portrait, modelId])
  assert.equal(regions.length, 2)
  assert.deepEqual(countIdFields(regions), { FACE: 1, ID_NUMBER: 1 })
  assert.deepEqual(regions[0].box, portrait.box)
})
