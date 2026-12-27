import assert from "node:assert/strict"
import test from "node:test"
import { performance } from "node:perf_hooks"
import {
  mask,
  normalizeMode,
  replyParts,
  withoutPartialPlaceholder,
} from "../src/privacy/privacy.ts"
import { createNameDetector } from "../src/privacy/nameDetection.ts"
import { stripJpegMetadata } from "../src/attachments/imageBytes.ts"

const started = performance.now()
const detect = createNameDetector()
const initMs = performance.now() - started
const settings = (mode) => ({ mode, manual: [], excluded: [] })
const apply = (text, mode = "balanced", vault = new Map()) =>
  mask(text, vault, settings(mode), detect)

test("privacy modes cover the intended detail types, including a bare name", () => {
  const text =
    "Remind Rahul.\nEmail: sample@example.test\nPhone: +91 98765 43210\nPAN: ABCDE1234F\nDOB: 18/02/1994\nAddress: 12 Willow Road\nPassword: demo-password"
  const basic = apply(text, "basic")
  assert.equal(basic.count, 4)
  assert.match(basic.masked, /\[EMAIL_1\]/)
  assert.match(basic.masked, /\[PHONE_1\]/)
  assert.match(basic.masked, /Rahul/)
  assert.match(basic.masked, /\[PAN_1\].*\n.*\n.*\nPassword: \[SECRET_1\]/)
  const balanced = apply(text)
  assert.match(balanced.masked, /Remind \[NAME_1\]/)
  assert.match(balanced.masked, /Email: \[EMAIL_1\]/)
  assert.match(balanced.masked, /Phone: \[PHONE_1\]/)
  assert.match(balanced.masked, /Address: \[ADDRESS_1\]/)
  assert.match(balanced.masked, /DOB: \[DOB_1\]/)
  assert.match(apply("born on 18/02/1994").masked, /born on \[DOB_1\]/)
  assert.match(apply("Due 18/02/1994", "balanced").masked, /18\/02\/1994/)
  assert.match(apply("Due 18/02/1994", "strict").masked, /\[DATE_1\]/)
  const strict = apply(text, "strict")
  assert.match(strict.masked, /DOB: \[DOB_1\]/)
  assert.match(strict.masked, /Address: \[ADDRESS_1\]/)
  assert.equal(normalizeMode("standard"), "balanced")
  assert.equal(normalizeMode("expanded"), "strict")
})

test("secrets, IFSC and a synthetic card number work in Basic", () => {
  const result = apply(
    "Use sk-fake_0123456789abcdef at MOCK0000001; 4111 1111 1111 1111.",
    "basic"
  )
  assert.match(result.masked, /\[SECRET_1\].+\[IFSC_1\].+\[ACCOUNT_1\]/)
  assert.doesNotMatch(result.masked, /0123456789abcdef|MOCK0000001|4111/)
})

test("uncertain names are masked and marked for review", () => {
  const found = apply("Please contact Zephyra Onyx.")
  assert.equal(found.uncertain, true)
  assert.match(found.masked, /\[NAME_1\]/)
  assert.equal(apply("Send a note to aravind.").uncertain, true)
  assert.equal(apply("Please review the draft Monday.").count, 0)
})

test("masks travel identifiers across modes and Hindi introductions in name modes", () => {
  const identifiers =
    "Passport No：Q7000001\nPNR: 0044560701\nAdmission code: ZTNDXY43"
  for (const mode of ["basic", "balanced", "strict"]) {
    const result = apply(identifiers, mode)
    assert.equal(
      result.masked,
      "Passport No：[PASSPORT_1]\nPNR: [REFERENCE_1]\nAdmission code: [REFERENCE_2]"
    )
    assert.equal(result.vault.get("[REFERENCE_1]"), "0044560701")
  }
  assert.match(apply("मेरा नाम मीरा सेनवेल है।").masked, /मेरा नाम \[NAME_1\] है।/u)
})

test("vaults are per chat and known values are restored without leaking partial tags", () => {
  const first = apply("Rahul")
  const second = apply("Maya")
  assert.equal(first.masked, second.masked)
  assert.notEqual(first.vault.get("[NAME_1]"), second.vault.get("[NAME_1]"))
  for (const partial of ["[", "[E", "[EMA", "[EMAIL_", "[EMAIL_99"]) {
    assert.equal(withoutPartialPlaceholder("Hello " + partial), "Hello ")
    assert.equal(
      replyParts("Hello " + partial, new Map())
        .map((value) => value.text)
        .join(""),
      "Hello "
    )
  }
  assert.equal(replyParts("Hi [NAME_1]", first.vault).at(-2).text, "Rahul")
  assert.match(
    mask("Name: [NAME_1]", first.vault, settings("strict"), detect, true)
      .masked,
    /\[NAME_1\]/
  )
})

test("JPEG export strips APP and comment segments from a synthetic JPEG header", () => {
  const jpg = Uint8Array.from([
    255, 216, 255, 225, 0, 4, 44, 45, 255, 254, 0, 3, 46, 255, 219, 0, 4, 49,
    50, 255, 218, 0, 2, 19, 255, 217,
  ])
  assert.deepEqual(
    [...stripJpegMetadata(jpg)],
    [255, 216, 255, 219, 0, 4, 49, 50, 255, 218, 0, 2, 19, 255, 217]
  )
  assert.throws(() => stripJpegMetadata(Uint8Array.of(1, 2, 3)))
})

// Fixtures are made-up names, example.test emails and synthetic identifiers.
// Entity counts compare exact text spans and types, with ambiguous names left
// in the test intentionally to show both misses and over-redaction.
const cases = [
  ["Rahul", [["Rahul", "NAME"]]],
  ["Tell Rahul to review it.", [["Rahul", "NAME"]]],
  ["I met Aanya Rao today.", [["Aanya Rao", "NAME"]]],
  ["Please contact Zephyra Onyx.", [["Zephyra Onyx", "NAME"]]],
  ["My name is kalpana.", [["kalpana", "NAME"]]],
  ["Send a note to aravind.", [["aravind", "NAME"]]],
  ["Remind Mira Daven.", [["Mira Daven", "NAME"]]],
  ["Send to Northwind Labs.", []],
  ["Happy Birthday!", []],
  ["Please review the draft Monday.", []],
  ["Contact: teal@example.test.", [["teal@example.test", "EMAIL"]]],
  ["Call +91 98765 43210.", [["+91 98765 43210", "PHONE"]]],
  ["Example PAN ABCDE1234F.", [["ABCDE1234F", "PAN"]]],
  ["Use password: vault-demo-123", [["vault-demo-123", "SECRET"]]],
]

test("report exact-span accuracy and warm fixture scan delay", (context) => {
  let tp = 0,
    fp = 0,
    fn = 0
  const misses = [],
    falseMatches = [],
    costs = []
  for (const [sample, expected] of cases) {
    const key = (value, kind) => value + "\0" + kind
    const expectedMatches = new Set(
      expected.map(([value, kind]) => key(value, kind))
    )
    const time = performance.now()
    const result = apply(sample)
    costs.push(performance.now() - time)
    const actual = new Set(
      [...result.entries.values()].map(({ value, kind }) => key(value, kind))
    )
    for (const item of actual) {
      if (expectedMatches.has(item)) tp++
      else {
        fp++
        falseMatches.push(item.replace("\0", " · "))
      }
    }
    for (const item of expectedMatches) {
      if (!actual.has(item)) {
        fn++
        misses.push(item.replace("\0", " · "))
      }
    }
  }
  const f1 = (2 * tp) / (2 * tp + fp + fn)
  const baseline = performance.now()
  for (const [sample] of cases) mask(sample, new Map(), settings("balanced"))
  const regexMs = (performance.now() - baseline) / cases.length
  const average = costs.reduce((sum, time) => sum + time, 0) / costs.length
  context.diagnostic(
    JSON.stringify({
      fixtures: cases.length,
      tp,
      fp,
      fn,
      f1,
      misses,
      falseMatches,
      initMs,
      warmMeanMs: average,
      ruleOnlyMeanMs: regexMs,
      addedMeanMs: average - regexMs,
    })
  )
  assert.ok(f1 >= 0.8)
})
