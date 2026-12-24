import assert from "node:assert/strict"
import test from "node:test"
import {
  snapshotHistory,
  turnPlaceholders,
} from "../src/privacy/savedHistory.ts"
import { mask, restore } from "../src/privacy/privacy.ts"

const detect = () => ({ matches: [], uncertain: false })
const state = {
  id: "fictional-chat",
  draft: "UNSENT ORIGINAL",
  privacy: {
    mode: "basic",
    manual: ["PRIVATE-MANUAL"],
    excluded: ["PRIVATE-EXCLUSION"],
  },
  vault: new Map([["[NAME_1]", "Private Person"]]),
  turns: [
    {
      user: "Please write to [NAME_1], via archived@example.test. PRIVATE-MANUAL",
      answer: "Private Person or PRIVATE-EXCLUSION.",
      attachment: { name: "Private Person.png", text: "DOB: 18/02/1994" },
      image: "ORIGINAL IMAGE",
      demo: false,
      state: "complete",
      maskCount: 1,
    },
    {
      user: "Pending",
      answer: "PARTIAL ORIGINAL",
      demo: false,
      state: "pending",
      maskCount: 0,
    },
  ],
}

test("saved history keeps placeholders and omits originals, drafts, filenames and incomplete replies", () => {
  const saved = snapshotHistory(state, detect)
  assert.doesNotMatch(
    JSON.stringify(saved),
    /UNSENT ORIGINAL|PRIVATE-MANUAL|PRIVATE-EXCLUSION|Private Person|archived@example\.test|18\/02\/1994|ORIGINAL IMAGE|PARTIAL ORIGINAL|"vault"/
  )
  assert.match(saved.turns[0].user, /\[NAME_1\].*\[EMAIL_1\]/)
  assert.equal(saved.turns[0].attachment.name, "Document")
  assert.equal(restore(saved.turns[0].user, new Map()), saved.turns[0].user)
  assert.equal(saved.turns[1].state, "stopped")
})

test("reopened chat tags are reserved before allocating restoration values", () => {
  const reservedTags = turnPlaceholders(snapshotHistory(state, detect).turns)
  const result = mask(
    "Name: New Fiction",
    new Map(),
    { ...state.privacy, mode: "strict", reservedTags },
    detect
  )
  assert.equal(result.masked, "Name: [NAME_2]")
})
