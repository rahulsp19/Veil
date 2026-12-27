import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { openBrowser, waitFor } from "./part-a-browser.mjs"

const [dataset, build, output] = process.argv.slice(2)
assert.ok(dataset && build && output)
const samples = JSON.parse(
  await fs.readFile(path.join(dataset, "tickets.json"), "utf8")
)
const audit = await fs.readFile(path.join(output, "examples.json"), "utf8")
const passed = Object.values(JSON.parse(audit))
const browser = await openBrowser(undefined, path.resolve(build))

async function attach(id) {
  const record = samples.find(({ file }) => path.basename(file, ".png") === id)
  assert.ok(record, "Missing fixture " + id)
  const file = await fs.readFile(path.join(dataset, record.file))
  await browser.call((encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (character) =>
      character.charCodeAt(0)
    )
    const transfer = new DataTransfer()
    transfer.items.add(
      new File([bytes], "fictional-ticket.png", { type: "image/png" })
    )
    document.querySelector(".composer").dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      })
    )
  }, file.toString("base64"))
  await waitFor(
    () => browser.exists(".attachment-approval:modal"),
    "ticket attachment approval"
  )
  await browser.click(".agent-gate__allow")
  await waitFor(
    () => browser.exists(".image-review:modal"),
    "ticket preview",
    80000
  )
  return record
}

try {
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 1350,
    height: 1020,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await waitFor(
    () =>
      browser.call(
        () =>
          document.querySelector(".model-label")?.textContent ===
          "fictional-test-model"
      ),
    "mock relay"
  )
  await browser.fill(".draft-editor textarea", "Local readiness check.")
  await waitFor(
    () => browser.call(() => !document.querySelector(".composer .submit").disabled),
    "on-device name model"
  )
  await browser.fill(".draft-editor textarea", "")
  for (const [index, id] of passed.entries()) {
    const record = await attach(id)
    const check = ".image-confirm input"
    const send = ".image-review .review-send"
    assert.ok(
      await browser.call(() =>
        document
          .querySelector(".image-review")
          .innerText.includes("booking references")
      )
    )
    assert.ok(
      await browser.call(
        (check, send) =>
          !document.querySelector(check).disabled &&
          document.querySelector(send).disabled,
        check,
        send
      )
    )
    assert.equal(browser.requests.length, index)
    const { data } = await browser.send("Page.captureScreenshot", {
      format: "png",
    })
    await fs.writeFile(
      path.join(output, id + "-review.png"),
      Buffer.from(data, "base64")
    )
    await browser.click(check)
    await waitFor(
      () =>
        browser.call(
          (button) => !document.querySelector(button).disabled,
          send
        ),
      "image confirmation"
    )
    await browser.click(send)
    await waitFor(
      () => browser.forwarded.length === index + 1,
      "masked ticket on mocked relay"
    )
    await waitFor(
      () =>
        browser.call(
          (count) => document.querySelectorAll(".reply-tools").length === count,
          index + 1
        ),
      "ticket response"
    )
    const image = browser.requests[index].messages.at(-1).image
    assert.match(image, /^data:image\/jpeg;base64,/)
    assert.equal(
      browser.forwarded[index].input
        .at(-1)
        .content.find(({ type }) => type === "input_image").image_url,
      image
    )
    const fields = await browser.call(
      async (url, polygons) => {
        const bitmap = await createImageBitmap(await (await fetch(url)).blob())
        const canvas = document.createElement("canvas")
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const ctx = canvas.getContext("2d")
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
        return polygons.map(({ kind, corners }) => {
          let total = 0
          let black = 0
          for (
            let y = Math.floor(Math.min(...corners.map((p) => p[1])));
            y < Math.ceil(Math.max(...corners.map((p) => p[1])));
            y++
          ) {
            for (
              let x = Math.floor(Math.min(...corners.map((p) => p[0])));
              x < Math.ceil(Math.max(...corners.map((p) => p[0])));
              x++
            ) {
              let inside = false
              for (
                let a = 0, b = corners.length - 1;
                a < corners.length;
                b = a++
              ) {
                const [ax, ay] = corners[a],
                  [bx, by] = corners[b]
                if (
                  ay > y + 0.5 !== by > y + 0.5 &&
                  x + 0.5 < ((bx - ax) * (y + 0.5 - ay)) / (by - ay) + ax
                )
                  inside = !inside
              }
              if (!inside) continue
              const p = (y * canvas.width + x) * 4
              total++
              if (Math.max(data[p], data[p + 1], data[p + 2]) <= 32) black++
            }
          }
          return { kind, black, total }
        })
      },
      image,
      record.private
    )
    assert.ok(
      fields.every(({ black, total }) => total > 0 && black === total),
      JSON.stringify(fields)
    )
    await fs.writeFile(
      path.join(output, id + "-mock-relay.jpg"),
      Buffer.from(image.split(",")[1], "base64")
    )
    console.log(
      "PASS " +
        id +
        " required confirmation and forwarded only a fully masked JPEG"
    )
  }

  for (const [id, warning] of [
    ["train-8-02", "booking or ticket reference"],
    ["event-8-04", "passenger or attendee name"],
  ]) {
    await attach(id)
    assert.ok(
      await browser.call((warning) => {
        const status = document.querySelector("#veil-image-send-status")
        return (
          status.textContent.includes(warning) &&
          document.querySelector(".image-confirm input").disabled &&
          document.querySelector(".image-review .review-send").disabled
        )
      }, warning)
    )
    assert.equal(browser.requests.length, passed.length)
    await browser.click(
      ".image-review .review-actions button:not(.review-send)"
    )
    await browser.click('button[aria-label="Remove attachment"]')
    console.log("PASS " + id + " was blocked until required field review")
  }
  assert.equal(browser.external.length, 0)
} finally {
  await browser.close()
}
