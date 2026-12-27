import assert from "node:assert/strict"
import test from "node:test"
import {
  findDocumentText,
  identifyDocument,
  requiredDocumentFields,
} from "../src/attachments/documentRegions.ts"

const word = (text, x, y, width = text.length * 8) => ({
  text,
  confidence: 95,
  box: { x, y, width, height: 20 },
})

test("bank value shapes mask glare-obscured fields without using a public date", () => {
  const passes = [
    {
      turns: 0,
      lines: [
        [word("BANK STATEMENT", 20, 20)],
        [word("ABCDOVEIL39", 20, 100)],
        [word("INR", 325, 100), word("38,335.00", 363, 100)],
        [word("APRIL TO JUNE", 20, 145)],
      ],
    },
  ]
  const document = identifyDocument(passes)
  const fields = findDocumentText(passes, document)
  assert.deepEqual(
    fields.regions.map(({ kind }) => kind),
    ["IFSC", "AMOUNT"]
  )
  assert.deepEqual(requiredDocumentFields(document, fields, fields.regions), [
    "financial",
    "name",
  ])
  passes[0].lines.splice(1, 2)
  const missing = findDocumentText(passes, document)
  assert.deepEqual(requiredDocumentFields(document, missing, missing.regions), [
    "financial",
    "ifsc",
    "balance",
    "name",
  ])
})

test("a bank statement recovers a clear holder name from a misread label", () => {
  const passes = [
    {
      turns: 0,
      lines: [
        [word("BANK STATEMENT", 20, 20)],
        [
          word("Jame:", 20, 65),
          word("Ishaan", 69, 65),
          word("Dasvani", 127, 65),
        ],
      ],
    },
  ]
  const fields = findDocumentText(passes, "statement")
  assert.deepEqual(
    fields.regions.map(({ kind, box }) => [kind, box.x]),
    [["NAME", 69]]
  )
})

test("a stacked licence number is masked without using its label or the public column", () => {
  const passes = [
    {
      turns: 0,
      lines: [
        [word("DRIVING LICENCE", 20, 20)],
        [word("Licence", 20, 60), word("number", 83, 60)],
        [word("VEIL-TEST-157073", 22, 88), word("NATIONALITY", 325, 88)],
      ],
    },
  ]
  const document = identifyDocument(passes)
  assert.equal(document, "licence")
  const fields = findDocumentText(passes, document)
  assert.deepEqual(
    fields.regions.map(({ kind, box }) => [kind, box.x, box.y]),
    [["LICENCE", 22, 88]]
  )
  assert.deepEqual(requiredDocumentFields(document, fields, fields.regions), [
    "name",
    "dob",
    "face",
    "address",
  ])
})

test("a passport with only one machine-readable row requires explicit review", () => {
  const passes = [
    {
      turns: 0,
      lines: [
        [word("PASSPORT", 20, 20)],
        [word("P<VEILTEST<<SAMPLE<<FICTIONAL", 20, 100)],
      ],
    },
  ]
  const document = identifyDocument(passes)
  assert.equal(document, "passport")
  const fields = findDocumentText(passes, document)
  assert.equal(fields.mrzLines, 1)
  assert.equal(fields.regions[0].kind, "MRZ")
  assert.ok(
    requiredDocumentFields(document, fields, fields.regions).includes("mrz")
  )
})

test("an authentication screenshot masks an OTP despite a misread label", () => {
  const passes = [
    {
      turns: 0,
      lines: [
        [word("Screenshot", 20, 20)],
        [word("API key", 20, 60), word("synthetic-key", 93, 60)],
        [word("ote", 20, 100), word("571127", 56, 100)],
      ],
    },
  ]
  const fields = findDocumentText(passes, undefined)
  assert.equal(fields.regions.find(({ kind }) => kind === "OTP").box.x, 56)
  passes[0].lines[2].pop()
  const unreadable = findDocumentText(passes, undefined)
  assert.ok(
    requiredDocumentFields(undefined, unreadable, unreadable.regions).includes(
      "otp"
    )
  )
})
