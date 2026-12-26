import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { builtImageModules, openBrowser } from "./part-a-browser.mjs"

const [
  dataset,
  validation,
  output,
  build,
  phase,
  mode = "validation",
  slot = 0,
  workers = 1,
] = process.argv.slice(2)
assert.ok(
  dataset && validation && output && build && /^(before|after)$/.test(phase)
)
const { images } = JSON.parse(await fs.readFile(validation, "utf8"))
const examples = [
  "aadhaar/test/clear/aadhaar_0145.png",
  "pan/test/clear/pan_0145.png",
  "aadhaar/test/tilted/aadhaar_0153.png",
  "pan/test/rotated/pan_0157.png",
]
const files =
  mode === "examples" ? examples : images.map(({ file_name }) => file_name)
const assets = path.resolve(build)
const modules = await builtImageModules(assets)
await fs.mkdir(output, { recursive: true })
const browser = await openBrowser(undefined, assets)
try {
  for (const [index, file] of files.entries()) {
    if (index % Number(workers) !== Number(slot)) continue
    const id = path.basename(file, ".png")
    const annotation = JSON.parse(
      await fs.readFile(
        path.join(dataset, "labels", file.replace(/\.png$/i, ".json")),
        "utf8"
      )
    )
    const fields = annotation.fields.map(({ name, corners }) => ({
      name,
      corners,
    }))
    const data = (await fs.readFile(path.join(dataset, file))).toString(
      "base64"
    )
    const result = await browser.call(
      async (modules, fields, data, previews) => {
        const { scanImage, renderMaskedImage } = await import(
          modules.imageMasking
        )
        const { createNameDetector } = await import(modules.nameDetection)
        const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
        let detections = []
        const scan = await scanImage(
          new File([bytes], "fictional.png"),
          { mode: "balanced", manual: [], excluded: [] },
          createNameDetector(),
          (evidence) => {
            detections = evidence.final
          }
        )
        const { width, height } = scan.canvas
        const coverage = document.createElement("canvas")
        coverage.width = width
        coverage.height = height
        const ctx = coverage.getContext("2d", { willReadFrequently: true })
        for (const { x, y, width, height } of scan.boxes) {
          ctx.fillRect(
            Math.floor(x),
            Math.floor(y),
            Math.ceil(x + width) - Math.floor(x),
            Math.ceil(y + height) - Math.floor(y)
          )
        }
        const mask = ctx.getImageData(0, 0, width, height).data
        const truth = new Uint8Array(width * height)
        const scores = fields.map(({ name, corners }) => {
          const left = Math.floor(Math.min(...corners.map(([x]) => x)))
          const top = Math.floor(Math.min(...corners.map(([, y]) => y)))
          const right = Math.min(
            width,
            Math.ceil(Math.max(...corners.map(([x]) => x)))
          )
          const bottom = Math.min(
            height,
            Math.ceil(Math.max(...corners.map(([, y]) => y)))
          )
          let covered = 0
          let pixels = 0
          for (let y = Math.max(0, top); y < bottom; y++) {
            for (let x = Math.max(0, left); x < right; x++) {
              let inside = false
              for (
                let i = 0, j = corners.length - 1;
                i < corners.length;
                j = i++
              ) {
                const [ax, ay] = corners[i]
                const [bx, by] = corners[j]
                const py = y + 0.5
                if (
                  ay > py !== by > py &&
                  x + 0.5 < ((bx - ax) * (py - ay)) / (by - ay) + ax
                )
                  inside = !inside
              }
              if (!inside) continue
              const index = y * width + x
              truth[index] = 1
              pixels++
              if (mask[index * 4 + 3]) covered++
            }
          }
          return {
            name,
            pixels,
            covered,
            full: pixels > 0 && covered === pixels,
          }
        })
        let nonPrivate = 0
        for (let i = 0; i < truth.length; i++)
          if (!truth[i] && mask[i * 4 + 3]) nonPrivate++
        const boxes = detections.map(({ box, kind, sources }, index) => {
          let outside = 0
          let area = 0
          for (
            let y = Math.max(0, Math.floor(box.y));
            y < Math.min(height, Math.ceil(box.y + box.height));
            y++
          ) {
            for (
              let x = Math.max(0, Math.floor(box.x));
              x < Math.min(width, Math.ceil(box.x + box.width));
              x++
            ) {
              area++
              if (!truth[y * width + x]) outside++
            }
          }
          return {
            number: index + 1,
            box,
            field: kind,
            sources: sources ?? ["ocr"],
            outside,
            area,
          }
        })
        if (!previews)
          return {
            scores,
            nonPrivate,
            boxes,
            pixels: width * height,
            quality: scan.quality.level,
          }
        const masked = document.createElement("canvas")
        renderMaskedImage(scan, scan.boxes, masked)
        ctx.clearRect(0, 0, width, height)
        ctx.drawImage(scan.canvas, 0, 0)
        const colors = {
          ocr: "#1874e5",
          "name model": "#c62690",
          "field model": "#07935f",
          face: "#db4e14",
          qr: "#5d3ad7",
        }
        for (const { number, box, sources, outside, area } of boxes) {
          ctx.strokeStyle = outside === area ? "#df3333" : colors[sources[0]]
          ctx.lineWidth = 2
          ctx.strokeRect(box.x, box.y, box.width, box.height)
          ctx.fillStyle = ctx.strokeStyle
          ctx.fillRect(box.x, Math.max(0, box.y - 16), 23, 16)
          ctx.fillStyle = "white"
          ctx.font = "12px sans-serif"
          ctx.fillText(String(number), box.x + 2, Math.max(13, box.y - 3))
        }
        return {
          scores,
          nonPrivate,
          boxes,
          pixels: width * height,
          quality: scan.quality.level,
          masked: masked.toDataURL(),
          trace: coverage.toDataURL(),
        }
      },
      modules,
      fields,
      data,
      mode === "examples"
    )
    const { masked, trace, ...metrics } = result
    await fs.writeFile(
      path.join(output, phase + "-" + id + ".json"),
      JSON.stringify(metrics)
    )
    for (const [kind, url] of Object.entries({ masked, trace })) {
      if (url)
        await fs.writeFile(
          path.join(output, phase + "-" + id + "-" + kind + ".png"),
          Buffer.from(url.split(",")[1], "base64")
        )
    }
    assert.equal(browser.requests.length, 0)
    assert.equal(browser.external.length, 0)
    console.log(phase, id, metrics.boxes.length, metrics.nonPrivate)
  }
} finally {
  await browser.close()
}
