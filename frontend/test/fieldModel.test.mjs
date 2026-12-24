import assert from "node:assert/strict"
import test from "node:test"
import {
  decodeFieldBoxes,
  fieldThreshold,
  paddedFieldBox,
  selectFields,
} from "../src/attachments/fieldBoxes.ts"
import { classifyImageQuality } from "../src/attachments/imageQuality.ts"

test("matches model card class order, score cutoff and non-square coordinate mapping", () => {
  const logits = new Float32Array(3000).fill(-20)
  const boxes = new Float32Array(1200)
  logits[6] = 0
  logits[13] = -0.41
  boxes.set([0.25, 0.75, 0.25, 0.25, 0.125, 0.5, 0.5, 0.25])
  const candidates = decodeFieldBoxes(logits, boxes, 800, 400)
  assert.equal(fieldThreshold, 0.45)
  const [first] = selectFields(candidates)
  assert.equal(selectFields(candidates).length, 1)
  assert.equal(first.label, "mobile")
  assert.deepEqual(first.box, { x: 100, y: 250, width: 200, height: 100 })
  assert.deepEqual(selectFields(candidates, 0.35)[1].box, {
    x: 0,
    y: 150,
    width: 300,
    height: 100,
  })
  assert.deepEqual(paddedFieldBox(first.box, 800, 400), {
    x: 90,
    y: 245,
    width: 220,
    height: 110,
  })
  assert.throws(() => decodeFieldBoxes(logits.subarray(4), boxes, 800, 400))
  logits[27] = NaN
  assert.throws(() => decodeFieldBoxes(logits, boxes, 800, 400))
})

test("an upscaled or unreadable image can require a retake without any ID classification", () => {
  const clear = {
    shortSide: 860,
    sharpness: 1.6,
    contrast: 56,
    highlights: 0.3,
    readableWords: 22,
    readRatio: 0.9,
  }
  assert.equal(classifyImageQuality(clear).level, "clear")
  assert.equal(
    classifyImageQuality({ ...clear, sharpness: 0.45 }).level,
    "check"
  )
  assert.equal(
    classifyImageQuality({ ...clear, sharpness: 0.15 }).level,
    "retake"
  )
  assert.equal(
    classifyImageQuality({ ...clear, sharpness: 0.23, readableWords: 2 }).level,
    "retake"
  )
  assert.equal(
    classifyImageQuality({ ...clear, shortSide: 177 }).level,
    "retake"
  )
  assert.equal(
    classifyImageQuality({ ...clear, highlights: 0.7, readableWords: 4 }).level,
    "retake"
  )
})
