import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { builtImageModules, openBrowser, waitFor } from "./part-a-browser.mjs"

const [lowResolution, clearCard, publicPortrait, output, cautionCard] =
  process.argv.slice(2)
assert.ok(lowResolution && clearCard && publicPortrait && output)
await fs.mkdir(output, { recursive: true })
const browser = await openBrowser()
const editor = ".draft-editor textarea"
try {
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 1360,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await browser.fill(editor, "Local check.")
  await waitFor(
    () =>
      browser.call(
        () => !document.querySelector(".composer .submit")?.disabled
      ),
    "scanner ready"
  )
  await browser.fill(editor, "")

  async function attach(source) {
    const bytes = await fs.readFile(source)
    await browser.call((encoded) => {
      const file = new File(
        [Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))],
        "fictional-card.png"
      )
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(file)
      document
        .querySelector(".composer")
        .dispatchEvent(
          new DragEvent("drop", {
            bubbles: true,
            cancelable: true,
            dataTransfer,
          })
        )
    }, bytes.toString("base64"))
    await waitFor(
      () => browser.exists(".attachment-approval:modal"),
      "attachment approval"
    )
    await browser.click(".agent-gate__allow")
  }
  async function screenshot(name) {
    const { data } = await browser.send("Page.captureScreenshot", {
      format: "png",
    })
    await fs.writeFile(path.join(output, name), Buffer.from(data, "base64"))
  }
  async function remove() {
    await browser.click(".image-review .review-actions button:first-child")
    await browser.click('button[aria-label="Remove attachment"]')
  }
  await attach(lowResolution)
  await waitFor(
    () => browser.exists(".image-review:modal"),
    "low-resolution review",
    70000
  )
  assert.ok(
    await browser.call(() =>
      document
        .querySelector(".image-review [role=status]")
        ?.textContent.includes("Retake")
    )
  )
  assert.ok(
    await browser.call(
      () =>
        document.querySelector(".image-review .review-send").disabled &&
        document.querySelector(".image-confirm input").disabled
    )
  )
  await screenshot("retake-low-resolution.png")
  await browser.call(() => document.querySelector(".composer").requestSubmit())
  assert.equal(browser.requests.length, 0)
  await remove()

  await browser.call(async () => {
    const canvas = document.createElement("canvas")
    canvas.width = 96
    canvas.height = 64
    const ctx = canvas.getContext("2d")
    ctx.fillStyle = "#efefef"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve))
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([blob], "unrecognizable-non-id.png"))
    document.querySelector(".composer").dispatchEvent(new DragEvent("drop", {
      bubbles: true, cancelable: true, dataTransfer,
    }))
  })
  await waitFor(() => browser.exists(".attachment-approval:modal"), "unrecognized attachment approval")
  await browser.click(".agent-gate__allow")
  await waitFor(() => browser.exists(".image-review:modal"), "unrecognized low-resolution review", 70000)
  assert.match(await browser.call(() => document.querySelector(".image-review [role=status]")?.textContent), /resolution is too low/)
  assert.ok(await browser.call(() => document.querySelector(".image-review .review-send").disabled))
  assert.equal(browser.requests.length, 0)
  await screenshot("retake-unrecognized-image.png")
  await remove()

  await attach(clearCard)
  await waitFor(
    () => browser.exists(".image-review:modal"),
    "clear image review",
    70000
  )
  assert.ok(
    await browser.call(
      () =>
        !document
          .querySelector(".image-review [role=status]")
          ?.textContent.includes("Retake")
    )
  )
  await screenshot("clear-image-review.png")
  await remove()
  if (cautionCard) {
    await attach(cautionCard)
    await waitFor(
      () => browser.exists(".image-review:modal"),
      "caution image review",
      70000
    )
    assert.ok(
      await browser.call(() =>
        document
          .querySelector(".image-review [role=status]")
          ?.textContent.includes("hard to read")
      )
    )
    assert.ok(
      await browser.call(
        () => document.querySelector(".image-review .review-send").disabled
      )
    )
    await screenshot("caution-image-review.png")
    await remove()
  }
  const modules = await builtImageModules()
  const photo = (await fs.readFile(publicPortrait)).toString("base64")
  const control = await browser.call(
    async (modules, base64) => {
      const { scanImage } = await import(modules.imageMasking)
      const { createNameDetector } = await import(modules.nameDetection)
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))])
      )
      const canvas = document.createElement("canvas")
      canvas.width = 512
      canvas.height = 512
      const ctx = canvas.getContext("2d")
      const cases = [
        { name: "standalone-public-portrait", size: 512 },
        { name: "tiny-face-negative-control", size: 24 },
      ]
      const results = []
      for (const { name, size } of cases) {
        ctx.fillStyle = "#eee"
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(bitmap, 0, 0, size, size)
        const blob = await new Promise((resolve) => canvas.toBlob(resolve))
        let faces = []
        await scanImage(
          new File([blob], "portrait-control.png"),
          { mode: "balanced", manual: [], excluded: [] },
          createNameDetector(),
          ({ visual }) => {
            faces = visual
              .filter(({ kind }) => kind === "FACE")
              .map(({ box }) => box)
          }
        )
        results.push({ name, faceBoxes: faces })
      }
      bitmap.close()
      return results
    },
    modules,
    photo
  )
  await fs.writeFile(
    path.join(output, "face-control.json"),
    JSON.stringify(control, null, 2)
  )
  console.log("Face controls", JSON.stringify(control))

  await browser.send("Network.setCacheDisabled", { cacheDisabled: true })
  await browser.send("Network.setBlockedURLs", { urls: ["*.onnx"] })
  await browser.send("Page.reload")
  await waitFor(() => browser.exists(editor), "reloaded app")
  await browser.fill(editor, "Local check.")
  await waitFor(
    () =>
      browser.call(
        () => !document.querySelector(".composer .submit")?.disabled
      ),
    "name model ready"
  )
  await browser.fill(editor, "")
  await attach(clearCard)
  await waitFor(
    () => browser.exists(".attachment-error"),
    "model failure",
    45000
  )
  assert.match(
    await browser.call(
      () => document.querySelector(".attachment-error").textContent
    ),
    /field detector could not run/
  )
  assert.ok(
    await browser.call(
      () => document.querySelector(".composer .submit").disabled
    )
  )
  assert.equal(browser.requests.length, 0)
  assert.deepEqual(browser.external, [])
  await screenshot("local-model-failure.png")
  console.log(
    "PASS low-resolution retake, image review, model failure and loopback-only network"
  )
} finally {
  await browser.close()
}
