import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { builtImageModules, openBrowser } from "./part-a-browser.mjs"

const [dataset, output, selectedMode] = process.argv.slice(2)
assert.ok(
  dataset && output,
  "Pass the fictional dataset folder and an output folder"
)
const modes = selectedMode ? [selectedMode] : ["basic", "balanced", "strict"]
const distortions = ["clear", "tilted", "blurry", "glare", "low_resolution"]
const modules = await builtImageModules()
const samples = []
for (const [index, distortion] of distortions.entries()) {
  const folder = path.join(dataset, "labels", "aadhaar", "test", distortion)
  const labels = await Promise.all(
    (await fs.readdir(folder))
      .filter((file) => file.endsWith(".json"))
      .map(async (file) =>
        JSON.parse(await fs.readFile(path.join(folder, file), "utf8"))
      )
  )
  const layouts = [
    ...new Set(labels.map((label) => label.layout_variant)),
  ].sort()
  const layout = layouts[index % layouts.length]
  const sample = labels.find((label) => label.layout_variant === layout)
  assert.ok(sample && sample.split === "test")
  samples.push(sample)
}
assert.ok(
  new Set(samples.map(({ layout_variant }) => layout_variant)).size >= 2
)

await fs.mkdir(output, { recursive: true })
const browser = await openBrowser()
try {
  for (const mode of modes) {
    for (const sample of samples) {
      const source = await fs.readFile(path.join(dataset, sample.file))
      const fixture = {
        file: sample.card_id + ".png",
        size: sample.image_size,
        fields: sample.fields.map(({ name, corners }) => ({ name, corners })),
      }
      const result = await browser
        .call(
          async (modules, base64, mode, fixture) => {
            const { scanImage, exportMaskedImage } = await import(
              modules.imageMasking
            )
            const { createNameDetector } = await import(modules.nameDetection)
            const bytes = Uint8Array.from(atob(base64), (char) =>
              char.charCodeAt(0)
            )
            const image = await scanImage(
              new File([bytes], fixture.file, { type: "image/png" }),
              { mode, manual: [], excluded: [] },
              createNameDetector()
            )
            const xs = image.canvas.width / fixture.size.width
            const ys = image.canvas.height / fixture.size.height
            const boxes = [...image.boxes]
            function measure(field, boxes) {
              const polygon = field.corners.map(([x, y]) => [x * xs, y * ys])
              const x = Math.max(
                0,
                Math.floor(Math.min(...polygon.map(([x]) => x)))
              )
              const y = Math.max(
                0,
                Math.floor(Math.min(...polygon.map(([, y]) => y)))
              )
              const right = Math.min(
                image.canvas.width,
                Math.ceil(Math.max(...polygon.map(([x]) => x)))
              )
              const bottom = Math.min(
                image.canvas.height,
                Math.ceil(Math.max(...polygon.map(([, y]) => y)))
              )
              let total = 0,
                covered = 0
              for (let row = y; row < bottom; row++)
                for (let column = x; column < right; column++) {
                  let inside = false
                  for (
                    let i = 0, j = polygon.length - 1;
                    i < polygon.length;
                    j = i++
                  ) {
                    const [ax, ay] = polygon[i]
                    const [bx, by] = polygon[j]
                    if (
                      ay > row + 0.5 !== by > row + 0.5 &&
                      column + 0.5 <
                        ((bx - ax) * (row + 0.5 - ay)) / (by - ay) + ax
                    )
                      inside = !inside
                  }
                  if (!inside) continue
                  total++
                  if (
                    boxes.some(
                      (box) =>
                        column >= box.x &&
                        column < box.x + box.width &&
                        row >= box.y &&
                        row < box.y + box.height
                    )
                  )
                    covered++
                }
              const left = Math.max(0, x - 4),
                top = Math.max(0, y - 4)
              return {
                name: field.name,
                covered,
                total,
                manual: {
                  x: left,
                  y: top,
                  width: Math.min(image.canvas.width, right + 4) - left,
                  height: Math.min(image.canvas.height, bottom + 4) - top,
                },
              }
            }
            const fields = fixture.fields.map((field) =>
              measure(field, image.boxes)
            )
            const byRequirement = {
              id: "id_number",
              name: "name",
              dob: "date_of_birth",
              face: "face",
              qr: "qr_code",
              signature: "signature",
            }
            const manual = new Set()
            for (const field of fields) {
              if (field.covered !== field.total) {
                boxes.push(field.manual)
                manual.add(field.name)
              }
            }
            const confirmations = {}
            for (const key of image.requiredFields) {
              const field = fields.find(
                (field) => field.name === byRequirement[key]
              )
              if (field) {
                if (!boxes.includes(field.manual)) boxes.push(field.manual)
                manual.add(field.name)
                confirmations[key] = field.manual
              } else confirmations[key] = "absent"
            }
            return {
              fields: fields.map(({ name, covered, total }) => ({
                name,
                automaticPercent: total
                  ? Math.round((1000 * covered) / total) / 10
                  : null,
                automaticallyCovered: total > 0 && covered === total,
                reviewedCovered: fixture.fields
                  .filter((field) => field.name === name)
                  .map((field) => measure(field, boxes))
                  .every(
                    ({ total, covered }) => total > 0 && covered === total
                  ),
              })),
              requiredFields: image.requiredFields,
              manual: [...manual],
              recognized: image.isId,
              jpeg: await exportMaskedImage(image, boxes, confirmations),
            }
          },
          modules,
          source.toString("base64"),
          mode,
          fixture
        )
        .catch((error) => ({ error: error.message }))
      const { jpeg, ...details } = result
      const label = mode + "-" + sample.image_type + "-" + sample.card_id
      if (jpeg)
        await fs.writeFile(
          path.join(output, label + ".jpg"),
          Buffer.from(jpeg.split(",")[1], "base64")
        )
      const row = {
        mode,
        distortion: sample.image_type,
        layout: sample.layout_variant,
        ...details,
        export: jpeg ? label + ".jpg" : null,
      }
      await fs.writeFile(
        path.join(output, label + ".json"),
        JSON.stringify(row, null, 2) + "\n"
      )
      console.log(JSON.stringify(row))
    }
  }
  assert.deepEqual(browser.external, [])
  assert.equal(browser.requests.length, 0)
} finally {
  await browser.close()
}
