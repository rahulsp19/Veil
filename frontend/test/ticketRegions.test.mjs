import assert from "node:assert/strict"
import test from "node:test"
import {
  findTicketText,
  identifyTicket,
} from "../src/attachments/ticketRegions.ts"

const word = (text, x, y, width = 60) => ({
  text,
  confidence: 95,
  box: { x, y, width, height: 22 },
})

test("recognizes tickets independently of the Aadhaar and PAN model", () => {
  for (const [header, expected] of [
    ["RAIL E-TICKET", "train"],
    ["BOARDING PASS", "boarding"],
    ["ADMIT ONE / Venue", "event"],
  ]) {
    assert.equal(
      identifyTicket([{ lines: [[word(header, 0, 0)]], turns: 0 }]),
      expected
    )
  }
  assert.equal(
    identifyTicket([
      { lines: [[word("Fictional Aadhaar Card", 0, 0)]], turns: 0 },
    ]),
    undefined
  )
})

test("uses inline, split-line and stacked field context without swallowing adjoining public text", () => {
  const lines = [
    [word("Passenger:", 30, 50, 78)],
    [word("Mira", 120, 50, 37), word("Example", 164, 50)],
    [word("PNR", 30, 100, 32)],
    [word("0123456789", 30, 130, 92)],
    [
      word("Email:", 30, 180, 48),
      word("guest@example.test", 92, 180, 151),
      word("To", 385, 180, 20),
      word("PUNE", 415, 180),
    ],
    [word("Mobile", 30, 260, 52)],
    [word("ACCESS BARCODE", 30, 360, 126)],
  ]
  const result = findTicketText([{ turns: 0, lines }])
  assert.deepEqual(result.required, ["ticketPhone"])
  assert.equal(result.expectsBarcode, true)
  assert.equal(result.counts.EMAIL, 1)
  assert.equal(result.regions.find(({ kind }) => kind === "NAME").box.x, 120)
  assert.equal(
    result.regions.find(({ kind }) => kind === "REFERENCE").box.y,
    130
  )
  assert.ok(
    result.regions
      .filter(({ kind }) => kind === "EMAIL")
      .every(({ box }) => box.x + box.width < 385)
  )
})
