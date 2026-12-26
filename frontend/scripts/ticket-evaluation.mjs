import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { builtImageModules, openBrowser } from "./part-a-browser.mjs"

const [dataset, destination, build, split = "test", shard = 0, shards = 1] =
  process.argv.slice(2)
assert.ok(dataset && destination && build)
const records = JSON.parse(
  await fs.readFile(path.join(dataset, "tickets.json"), "utf8")
).filter((row) => row.split === split)
const assets = path.resolve(build)
const modules = await builtImageModules(assets)
const output = path.resolve(destination)
await fs.mkdir(output, { recursive: true })
const browser = await openBrowser(undefined, assets)

try {
  for (const [index, sample] of records.entries()) {
    if (index % Number(shards) !== Number(shard)) continue
    const id = path.basename(sample.file, ".png")
    const bytes = await fs.readFile(path.join(dataset, sample.file))
    const samplePreview = split === "test" && /-0[012]$/.test(id)
    const result = await browser.call(
      async (modules, fixture, pixels, preview) => {
        const { scanImage, renderMaskedImage } = await import(
          modules.imageMasking
        )
        const { createNameDetector } = await import(modules.nameDetection)
        const decoded = Uint8Array.from(atob(pixels), (value) =>
          value.charCodeAt(0)
        )
        let sources = []
        const image = await scanImage(
          new File([decoded], "fictional-ticket.png"),
          { mode: "balanced", manual: [], excluded: [] },
          createNameDetector(),
          (proof) => {
            sources = proof.final
          }
        )
        const { width, height } = image.canvas
        const mask = document.createElement("canvas")
        mask.width = width
        mask.height = height
        const ctx = mask.getContext("2d")
        for (const box of image.boxes)
          ctx.fillRect(
            Math.floor(box.x),
            Math.floor(box.y),
            Math.ceil(box.x + box.width) - Math.floor(box.x),
            Math.ceil(box.y + box.height) - Math.floor(box.y)
          )
        const opaque = ctx.getImageData(0, 0, width, height).data
        const truth = new Uint8Array(width * height)
        const inside = (x, y, corners) => {
          let hit = false
          for (
            let i = 0, previous = corners.length - 1;
            i < corners.length;
            previous = i++
          ) {
            const [a, b] = corners[i]
            const [c, d] = corners[previous]
            if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
              hit = !hit
          }
          return hit
        }
        const check = (fields, privateArea) =>
          fields.map(({ kind, corners }) => {
            const left = Math.max(
              0,
              Math.floor(Math.min(...corners.map(([x]) => x)))
            )
            const right = Math.min(
              width,
              Math.ceil(Math.max(...corners.map(([x]) => x)))
            )
            const top = Math.max(
              0,
              Math.floor(Math.min(...corners.map(([, y]) => y)))
            )
            const bottom = Math.min(
              height,
              Math.ceil(Math.max(...corners.map(([, y]) => y)))
            )
            let masked = 0
            let area = 0
            for (let y = top; y < bottom; y++) {
              for (let x = left; x < right; x++) {
                if (!inside(x + 0.5, y + 0.5, corners)) continue
                const offset = y * width + x
                if (privateArea) truth[offset] = 1
                area++
                if (opaque[offset * 4 + 3]) masked++
              }
            }
            return { kind, masked, area, full: area > 0 && masked === area }
          })
        const privateFields = check(fixture.private, true)
        const publicFields = check(fixture.public, false)
        let spill = 0
        for (let i = 0; i < truth.length; i++)
          if (!truth[i] && opaque[i * 4 + 3]) spill++
        const metrics = {
          detectedType: image.ticketKind ?? "unknown",
          quality: image.quality.level,
          requiredFields: image.requiredFields,
          privateFields,
          publicFields,
          pixels: width * height,
          spill,
          sources,
        }
        if (!preview) return metrics
        const masked = document.createElement("canvas")
        renderMaskedImage(image, image.boxes, masked)
        return { ...metrics, masked: masked.toDataURL() }
      },
      modules,
      sample,
      bytes.toString("base64"),
      samplePreview
    )
    const { masked, ...counts } = result
    await fs.writeFile(
      path.join(output, id + ".json"),
      JSON.stringify({
        id,
        type: sample.type,
        layout: sample.layout,
        split,
        ...counts,
      })
    )
    if (masked) {
      await fs.writeFile(path.join(output, id + "-before.png"), bytes)
      await fs.writeFile(
        path.join(output, id + "-after.png"),
        Buffer.from(masked.split(",")[1], "base64")
      )
    }
    assert.equal(browser.requests.length, 0)
    assert.equal(browser.external.length, 0)
    console.log(
      id,
      counts.detectedType,
      counts.privateFields
        .filter((item) => !item.full)
        .map(({ kind }) => kind)
        .join(",") || "complete"
    )
  }
} finally {
  await browser.close()
}
