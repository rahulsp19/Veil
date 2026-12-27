import assert from "node:assert/strict"
import { openBrowser, waitFor } from "./part-a-browser.mjs"

const planted = [
  "first-veilsample@example.test",
  "a5-document@example.test",
  "Fictional Person",
  "19/02/1994",
  "42 Example Road",
  "ABCDE1234F",
  "11/03/1990",
  "Case Sample",
  "Example Parent",
  "private-file-a5",
  "BROWSER-LEGACY-VALUE",
]
let imageNameTag
const browser = await openBrowser((turn) =>
  turn === 1
    ? "Name: Fictional Person\nDOB: 19/02/1994"
    : turn === 4
      ? "**PAN:** [PAN_1]\n\n*Name:* " +
        (imageNameTag = browser.requests[3].messages
          .at(-1)
          .content.match(/\[Name_\d+\]/)?.[0])
      : turn === 5
        ? "Confirmed " + imageNameTag + " uses [PAN_1]."
        : "Processed the fictional fixture."
)
const { call, exists, click, fill, send, requests, forwarded } = browser
const textarea = ".draft-editor textarea"
const submit = ".composer .submit"

async function setMode(mode) {
  await click(".privacy-opening")
  await waitFor(() => exists("#chat-privacy-mode"), "privacy mode picker")
  await fill("#chat-privacy-mode", mode, "change")
  await call(() => document.querySelector(".privacy-popover").hidePopover())
}

async function waitForReply(count) {
  await waitFor(
    () =>
      call(
        (count) => document.querySelectorAll(".reply-tools").length === count,
        count
      ),
    "mock reply"
  )
  assert.equal(requests.length, count)
  assert.equal(forwarded.length, count)
  for (const data of [requests, forwarded]) {
    const payload = JSON.stringify(data)
    for (const value of planted)
      assert.ok(
        !payload.includes(value),
        "A planted original reached a request"
      )
  }
}

async function attach(kind) {
  await call(async (kind) => {
    let file
    if (kind === "document") {
      file = new File(
        ["Email: a5-document@example.test\nAddress: 42 Example Road"],
        "private-file-a5.txt"
      )
    } else if (kind === "broken") {
      file = new File(["invalid image bytes"], "fictional-broken.png")
    } else {
      const canvas = document.createElement("canvas")
      canvas.width = 900
      canvas.height = 560
      const ctx = canvas.getContext("2d")
      ctx.fillStyle = "#fff"
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = "#161616"
      ctx.font = "bold 33px sans-serif"
      const lines = [
        "FICTIONAL PAN CARD",
        "Name: Case Sample",
        "Father's Name: Example Parent",
        "DOB: 11/03/1990",
        "ABCDE1234F",
        "Signature",
      ]
      lines.forEach((line, index) => ctx.fillText(line, 100, 86 + 78 * index))
      ctx.beginPath()
      ctx.moveTo(320, 465)
      ctx.bezierCurveTo(345, 415, 350, 510, 395, 443)
      ctx.lineWidth = 4
      ctx.stroke()
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/png")
      )
      file = new File([blob], "fictional-card.png", { type: "image/png" })
    }
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(file)
    document.querySelector(".composer").dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      })
    )
  }, kind)
  await waitFor(
    () => exists(".attachment-approval:modal"),
    "local attachment approval"
  )
  await click(".agent-gate__allow")
}

try {
  await call(() => {
    localStorage.setItem("veil.chat-history", "true")
    localStorage.setItem(
      "veil.saved-chats",
      JSON.stringify([
        {
          id: "migration-fixture",
          turns: [],
          vault: [["[NAME_1]", "BROWSER-LEGACY-VALUE"]],
          privacy: { mode: "balanced", manual: [], excluded: [] },
        },
      ])
    )
  })
  await send("Page.reload")
  await waitFor(() => exists(textarea), "initial draft")
  await waitFor(
    () =>
      call(
        () =>
          !localStorage
            .getItem("veil.saved-chats")
            ?.includes("BROWSER-LEGACY-VALUE")
      ),
    "legacy history removed"
  )
  await fill(
    textarea,
    "Email: first-veilsample@example.test\nName: Fictional Person\nDOB: 19/02/1994"
  )
  await waitFor(
    () => call((button) => !document.querySelector(button)?.disabled, submit),
    "masker ready"
  )
  await waitFor(
    () =>
      call(
        () =>
          document.querySelector(".model-label")?.textContent ===
          "fictional-test-model"
      ),
    "mock relay ready"
  )
  await click(submit)
  if (await exists(".attachment-review:modal"))
    await click(".attachment-review .review-send")
  await waitForReply(1)
  assert.match(requests[0].messages.at(-1).content, /\[EMAIL_\d+\]/)
  assert.match(requests[0].messages.at(-1).content, /\[DOB_\d+\]/)
  console.log("PASS typed text")

  await setMode("basic")
  await fill(textarea, "Please continue.")
  await click(submit)
  await waitForReply(2)
  assert.equal(requests[1].messages.length, 3)
  assert.match(requests[1].messages[1].content, /\[(?:NAME|CUSTOM)_\d+\]/)
  console.log(
    "PASS multi-turn conversation after switching from Balanced to Basic"
  )

  await setMode("balanced")
  await attach("document")
  await waitFor(() => exists(".attachment-review:modal"), "document preview")
  await click(".attachment-review .review-send")
  await waitForReply(3)
  assert.match(requests[2].messages.at(-1).content, /Attached document/)
  assert.match(requests[2].messages.at(-1).content, /\[ADDRESS_\d+\]/)
  console.log("PASS document upload")

  await fill(textarea, "Write a short update request.")
  await attach("image")
  await waitFor(
    () => exists(".image-review:modal"),
    "image scanner and preview",
    70000
  )
  assert.equal(
    await call(
      () => document.querySelector(".image-review .review-send").disabled
    ),
    true
  )
  assert.equal(
    await call(() =>
      Array.from(document.querySelectorAll(".image-field-review")).every(
        (fieldset) => fieldset.querySelector("button").disabled
      )
    ),
    true
  )
  await call(() => {
    const canvas = document.querySelector(".image-review canvas")
    const controls = document.querySelector(".image-review .image-box-controls")
    controls.querySelector("button").click()
    return [canvas.width, canvas.height]
  })
  await waitFor(
    () => exists(".image-review .image-box-controls input[type=number]"),
    "manual box"
  )
  const input = ".image-review .image-box-controls input[type=number]"
  const [width, height] = await call(() => {
    const canvas = document.querySelector(".image-review canvas")
    return [canvas.width, canvas.height]
  })
  for (const [index, value] of [0, 0, width, height].entries()) {
    const selector = await call(
      (selector, index) => {
        document.querySelectorAll(selector)[index].id =
          "fixture-box-field-" + index
        return "#" + "fixture-box-field-" + index
      },
      input,
      index
    )
    await fill(selector, String(value))
  }
  const missing = await call(() =>
    [...document.querySelectorAll(".image-review .image-field-review")].map(
      (fieldset) => fieldset.querySelector("legend").textContent
    )
  )
  for (const field of missing) {
    await call((field) => {
      const fieldset = [
        ...document.querySelectorAll(".image-review .image-field-review"),
      ].find((item) => item.querySelector("legend").textContent === field)
      const absent = ["portrait or face", "QR code"].includes(field)
        ? fieldset.querySelector("input[type=checkbox]")
        : null
      const action = absent ?? fieldset.querySelector("button")
      action.click()
    }, field)
  }
  const replyFields = ".image-value-row"
  await waitFor(() => exists(replyFields), "reviewed document values")
  const rows = await call(() => {
    return [...document.querySelectorAll(".image-value-row")].map(
      (row, index) => {
        row.id = "fictional-value-" + index
        return {
          id: "#" + row.id,
          title: row.querySelector("label").textContent,
        }
      }
    )
  })
  for (const row of rows) {
    const value = row.title.includes("PAN") ? "ABCDE1234F" : "Case Sample"
    await fill(row.id + " input:not([type=checkbox])", value)
    await click(row.id + " input[type=checkbox]")
  }
  await waitFor(
    () => call(() => !document.querySelector(".image-confirm input").disabled),
    "resolved image fields"
  )
  assert.equal(requests.length, 3)
  assert.equal(
    await call(
      () => document.querySelector(".image-review .review-send").disabled
    ),
    true
  )
  await click(".image-confirm input")
  await waitFor(
    () =>
      call(
        () => !document.querySelector(".image-review .review-send").disabled
      ),
    "confirmed image review"
  )
  await click(".image-review .review-send")
  await waitForReply(4)
  assert.match(requests[3].messages.at(-1).content, /\[PAN_1\].*\[Name_\d+\]/)
  await waitFor(
    () =>
      call(() => {
        const answer = [...document.querySelectorAll(".answer")].at(-1)
        return (
          answer?.querySelector("strong")?.textContent === "PAN:" &&
          answer?.querySelector("em")?.textContent === "Name:" &&
          answer?.textContent.includes("Case Sample") &&
          answer?.textContent.includes("ABCDE1234F")
        )
      }),
    "formatted reply with restored values"
  )
  await call(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (value) => {
        window.copiedFictionalReply = value
      },
    })
    const copies = document.querySelectorAll('button[aria-label="Copy reply"]')
    copies[copies.length - 1].click()
  })
  assert.match(
    await call(() => window.copiedFictionalReply),
    /ABCDE1234F[\s\S]*Case Sample/
  )
  const jpeg = requests[3].messages.at(-1).image
  assert.match(jpeg, /^data:image\/jpeg;base64,/)
  assert.equal(
    forwarded[3].input
      .at(-1)
      .content.find((part) => part.type === "input_image").image_url,
    jpeg
  )
  assert.equal(
    await call(async (jpeg) => {
      const image = await createImageBitmap(await (await fetch(jpeg)).blob())
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext("2d")
      ctx.drawImage(image, 0, 0)
      return Array.from(
        ctx.getImageData(0, 0, canvas.width, canvas.height).data
      ).every((value, index) => index % 4 === 3 || value < 8)
    }, jpeg),
    true
  )
  console.log("PASS image export and review gate")

  await fill(textarea, "Use the same details in a follow-up.")
  await click(submit)
  await waitForReply(5)
  assert.ok(
    requests[4].messages.some(
      ({ role, content }) =>
        role === "user" &&
        content.includes("[PAN_1]") &&
        content.includes(imageNameTag)
    )
  )
  await waitFor(
    () =>
      call(() =>
        [...document.querySelectorAll(".answer")]
          .at(-1)
          ?.textContent.includes("Case Sample uses ABCDE1234F")
      ),
    "follow-up restored the same values"
  )
  console.log(
    "PASS image-only values were masked in both requests and restored in formatted replies and Copy"
  )

  await attach("broken")
  await waitFor(() => exists(".attachment-error"), "invalid image rejected")
  assert.equal(
    await call((button) => document.querySelector(button).disabled, submit),
    true
  )
  await call(() => document.querySelector(".composer").requestSubmit())
  await waitForReply(5)
  console.log("PASS scanner failure sends no request")

  const snapshot = await call(() => localStorage.getItem("veil.saved-chats"))
  assert.ok(snapshot)
  for (const value of planted)
    assert.ok(
      !snapshot.includes(value),
      "A planted original reached saved history"
    )
  assert.doesNotMatch(snapshot, /"vault"|"draft"|"image"|data:image/)
  assert.deepEqual(browser.external, [])
  console.log("PASS saved history and loopback-only network")
} finally {
  await browser.close()
}
