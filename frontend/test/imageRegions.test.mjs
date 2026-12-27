import assert from "node:assert/strict"
import test from "node:test"
import {
  combineRegions,
  keepsProtectedAreasCovered,
  locateImageText,
  locateIssueDates,
  locateIssueStrip,
  missingIdFields,
  unresolvedIdFields,
} from "../src/attachments/imageRegions.ts"

const privacy = (mode) => ({ mode, manual: [], excluded: [] })
const emptyNameModel = () => ({ matches: [], uncertain: false })
const line = (text, y, confidence = 95) => {
  let x = 0
  return text.split(" ").map((text) => {
    const width = text.length * 8
    const entry = { text, confidence, box: { x, y, width, height: 16 } }
    x += width + 6
    return entry
  })
}

test("missing-field review rejects unrelated and partial boxes until the area is covered", () => {
  const area = { x: 60, y: 35, width: 38, height: 12 }
  const detected = { x: 5, y: 5, width: 25, height: 12 }
  const short = { ...area, width: 25 }
  const covering = { ...area, width: 40 }
  const targets = { balance: [area] }
  const unresolved = (boxes, resolution) =>
    unresolvedIdFields(
      ["balance"],
      boxes,
      { balance: resolution },
      [detected],
      targets
    )
  assert.deepEqual(unresolved([detected], detected), ["balance"])
  assert.deepEqual(unresolved([detected], "absent"), ["balance"])
  assert.deepEqual(unresolved([detected, short], short), ["balance"])
  assert.deepEqual(unresolved([detected, covering], covering), [])
  assert.deepEqual(unresolved([detected], covering), ["balance"])
  assert.equal(keepsProtectedAreasCovered([short], [area], 120, 80), false)
  assert.equal(keepsProtectedAreasCovered([covering], [area], 120, 80), true)
  assert.equal(
    keepsProtectedAreasCovered(
      [{ ...covering, width: Infinity }],
      [area],
      120,
      80
    ),
    false
  )
})

test("covers spaced, compact, hyphenated, repeated and uncertain OCR Aadhaar shapes", () => {
  const rows = [
    line("Government of India", 0),
    line("1234 0000 9999", 32, 35),
    line("123400009999", 64),
    line("1234-0000-9999", 96),
    line("1234 O000 9999", 128, 45),
  ]
  const result = locateImageText(rows, privacy("basic"), emptyNameModel)
  const numbers = combineRegions(result.regions).filter(
    ({ kind }) => kind === "AADHAAR"
  )
  assert.equal(result.isId, true)
  assert.equal(result.uncertain, true)
  assert.deepEqual(
    numbers.map(({ box }) => box.y),
    [32, 64, 96, 128]
  )
  assert.equal(numbers[0].box.width, 108)
})

test("recognizes a sample ID without finding a number and leaves its notice alone", () => {
  const result = locateImageText(
    [
      line("भारत सरकार", 0),
      line("Aadhaar No: 1799 unreadable", 16),
      line("Aadhaar is proof of identity, not of citizenship.", 32, 42),
      line("Scan a QR code for offline verification.", 64, 18),
    ],
    privacy("strict"),
    emptyNameModel
  )
  assert.equal(result.isId, true)
  assert.equal(result.uncertain, true)
  assert.deepEqual(result.regions, [])
})

test("masks bilingual ID fields in every mode", () => {
  const rows = [
    line("Government of India", 0),
    line("आभा तरंग", 24),
    line("Aabha Tarang", 48),
    line("जन्म तिथि: 19/02/1994", 72),
    line("लिंग: महिला", 96),
    line("पता: नमूना गली", 120),
  ]
  for (const mode of ["basic", "balanced", "strict"])
    assert.deepEqual(
      combineRegions(
        locateImageText(rows, privacy(mode), emptyNameModel).regions
      ).map(({ kind }) => kind),
      ["HINDI_NAME", "DOB", "GENDER", "ADDRESS"]
    )
})

test("missing ID fields require separate resolutions and deleted boxes reopen review", () => {
  const pan = locateImageText(
    [
      line("SAMPLE PAN CARD", 0),
      line("ABCDE1234F", 24),
      line("Father's Name: Fictional Parent", 48),
    ],
    privacy("basic"),
    emptyNameModel
  )
  assert.deepEqual(missingIdFields(pan.regions, pan.isId, pan.isPan), [
    "name",
    "dob",
    "face",
    "qr",
    "signature",
  ])
  const box = { x: 10, y: 10, width: 60, height: 34 }
  const resolutions = { name: box, dob: "absent", signature: "absent" }
  assert.deepEqual(
    unresolvedIdFields(["name", "dob", "signature"], [box], resolutions),
    []
  )
  assert.deepEqual(
    unresolvedIdFields(["name", "dob", "signature"], [], resolutions),
    ["name"]
  )
})

test("an Aadhaar-shaped line can identify a card even when OCR misses its header", () => {
  const result = locateImageText(
    [line("Name: Sample Person", 0), line("1234 0000 9999", 25)],
    privacy("basic"),
    emptyNameModel
  )
  assert.equal(result.isId, true)
  assert.deepEqual(missingIdFields(result.regions, result.isId, result.isPan), [
    "dob",
    "face",
    "qr",
  ])
})

test("preserves intervening printed notice lines while keeping name and ID masks", () => {
  const detect = (text) => ({
    matches: [...text.matchAll(/Sampleton|Replica/g)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
      kind: "NAME",
    })),
    uncertain: false,
  })
  const rows = [
    line("Government of India", 0),
    line("Sampleton", 30),
    line("Aadhaar is proof of identity", 70),
    line("Replica garbled notice text", 86, 45),
    line("Use authentication or offline XML", 102),
    line("1234 0000 9999", 140),
  ]
  const { regions } = locateImageText(rows, privacy("balanced"), detect)
  assert.deepEqual(
    regions.map(({ kind, box }) => [kind, box.y]),
    [
      ["NAME", 30],
      ["AADHAAR", 140],
    ]
  )
})

test("recognized ID OCR handles uppercase bilingual names and postal lines", () => {
  const rows = [
    line("AADHAAR", 0),
    line("आभा तरंग", 24),
    line("AABHA TARANG", 48),
    line("/ 187, Sample Bagh, Testnagar - 006510", 72),
  ]
  const types = locateImageText(
    rows,
    privacy("basic"),
    emptyNameModel
  ).regions.map(({ kind }) => kind)
  assert.deepEqual(types, ["HINDI_NAME", "ADDRESS"])
})

test("recognizes a labeled issue date or a date in the dedicated side scan", () => {
  const labeled = line("Aadhaar number issued: 09/04/2001", 12)
  const ordinary = line("09/04/2001", 36)
  const regions = locateIssueDates([labeled, ordinary])
  assert.deepEqual(
    regions.map(({ kind, box }) => [kind, box.y]),
    [["ISSUE_DATE", 12]]
  )
  assert.equal(regions[0].box.x, labeled.at(-1).box.x)
  assert.equal(locateIssueDates([ordinary], true)[0].box.y, 36)
})

test("finds vertical printed ink beside a portrait and ignores a solid edge", () => {
  const width = 40
  const height = 150
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  assert.equal(locateIssueStrip({ data, width, height }), undefined)
  for (let y = 0; y < height; y++) {
    const frameOffset = (y * width + 4) * 4
    data.fill(0, frameOffset, frameOffset + 3)
    if (Math.floor(y / 3) % 2 === 0) {
      for (let x = 18; x < 24; x++) {
        const offset = (y * width + x) * 4
        data.fill(0, offset, offset + 3)
      }
    }
  }
  const strip = locateIssueStrip({ data, width, height })
  assert.ok(strip.x <= 18 && strip.x + strip.width >= 24)
  assert.ok(strip.x > 4)
})
