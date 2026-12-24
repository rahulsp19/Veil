import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { builtImageModules, openBrowser } from "./part-a-browser.mjs"

const [kind, sourceDir, outputDir, build, shard = "0", shards = "1"] =
  process.argv.slice(2)
assert.ok(
  ["baseline", "combined", "handoff", "thresholds", "diagnostics"].includes(
    kind
  ) &&
    sourceDir &&
    outputDir
)
const preferred = [
  "aadhaar_0145",
  "aadhaar_0155",
  "aadhaar_0150",
  "aadhaar_0161",
  "aadhaar_0171",
]
const output = path.resolve(outputDir)
await fs.mkdir(output, { recursive: true })
let samples
if (kind === "handoff") {
  samples = JSON.parse(
    await fs.readFile(path.join(sourceDir, "expected_boxes.json"), "utf8")
  ).map(
    ({ file, width, height, document_type, image_type, expected_boxes }) => ({
      file,
      id: file.slice(0, -4),
      width,
      height,
      document_type,
      image_type,
      fields: expected_boxes.map(
        ({ class_name, bbox_xyxy: [x0, y0, x1, y1] }) => ({
          name: class_name,
          corners: [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
          ],
        })
      ),
    })
  )
} else if (kind === "thresholds") {
  const coco = JSON.parse(
    await fs.readFile(path.join(sourceDir, "val.json"), "utf8")
  )
  samples = coco.images.map(({ id, file_name, width, height }) => ({
    file: file_name,
    id: "val-" + id,
    width,
    height,
    fields: coco.annotations
      .filter(({ image_id }) => image_id === id)
      .map(({ category_id, bbox: [x, y, w, h] }) => ({
        name: coco.categories.find(({ id }) => id === category_id).name,
        corners: [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ],
      })),
  }))
} else {
  const labelDir = path.resolve(sourceDir, "labels")
  const files = (await fs.readdir(labelDir, { recursive: true })).filter(
    (file) => /[\\/]test[\\/].+\.json$/i.test(file)
  )
  samples = await Promise.all(
    files.map(async (file) => {
      const row = JSON.parse(
        await fs.readFile(path.join(labelDir, file), "utf8")
      )
      return {
        file: row.file,
        id: row.card_id,
        width: row.image_size.width,
        height: row.image_size.height,
        document_type: row.document_type,
        image_type: row.image_type,
        fields: row.fields.map(({ name, corners, value }) => ({
          name,
          corners,
          ...(kind === "diagnostics" ? { value } : {}),
        })),
      }
    })
  )
  samples.sort(
    (a, b) =>
      (preferred.includes(a.id) ? preferred.indexOf(a.id) : preferred.length) -
        (preferred.includes(b.id)
          ? preferred.indexOf(b.id)
          : preferred.length) || a.file.localeCompare(b.file)
  )
  if (kind === "diagnostics")
    samples = samples.filter(({ id }) => preferred.includes(id))
}
assert.ok(samples.length, "No labeled fictional fixtures found")

const assets = build && build !== "-" ? path.resolve(build) : undefined
const modules = await builtImageModules(
  assets,
  kind === "baseline"
    ? ["imageMasking", "nameDetection"]
    : ["imageMasking", "nameDetection", "fieldModel"]
)
const browser = await openBrowser(undefined, assets)
try {
  for (const [index, sample] of samples.entries()) {
    if (index % Number(shards) !== Number(shard)) continue
    const destination = path.join(output, kind + "-" + sample.id + ".json")
    const previous = await fs
      .readFile(destination, "utf8")
      .then(JSON.parse)
      .catch(() => null)
    if (previous && !previous.error && kind !== "diagnostics") continue
    const root =
      kind === "thresholds"
        ? path.resolve(sourceDir, "../../dataset")
        : sourceDir
    const buffer = await fs.readFile(path.join(root, sample.file))
    const result = await browser
      .call(
        async (modules, kind, sample, base64) => {
          const bytes = Uint8Array.from(atob(base64), (char) =>
            char.charCodeAt(0)
          )
          const file = new File([bytes], sample.id + ".png", {
            type: "image/png",
          })
          const width = Math.round(
            sample.width *
              Math.min(1, 1800 / Math.max(sample.width, sample.height))
          )
          const height = Math.round(
            sample.height *
              Math.min(1, 1800 / Math.max(sample.width, sample.height))
          )
          function cover(fields, boxes) {
            const pixels = new Uint8Array(width * height)
            for (const box of boxes) {
              const left = Math.max(0, Math.floor(box.x)),
                right = Math.min(width, Math.ceil(box.x + box.width))
              const top = Math.max(0, Math.floor(box.y)),
                bottom = Math.min(height, Math.ceil(box.y + box.height))
              for (let y = top; y < bottom; y++)
                pixels.fill(1, y * width + left, y * width + right)
            }
            return fields.map(({ name, corners }) => {
              const polygon = corners.map(([x, y]) => [
                (x * width) / sample.width,
                (y * height) / sample.height,
              ])
              const x0 = Math.max(
                0,
                Math.floor(Math.min(...polygon.map(([x]) => x)))
              )
              const y0 = Math.max(
                0,
                Math.floor(Math.min(...polygon.map(([, y]) => y)))
              )
              const x1 = Math.min(
                width,
                Math.ceil(Math.max(...polygon.map(([x]) => x)))
              )
              const y1 = Math.min(
                height,
                Math.ceil(Math.max(...polygon.map(([, y]) => y)))
              )
              let total = 0,
                covered = 0
              for (let y = y0; y < y1; y++)
                for (let x = x0; x < x1; x++) {
                  let inside = false
                  for (
                    let i = 0, j = polygon.length - 1;
                    i < polygon.length;
                    j = i++
                  ) {
                    const [ax, ay] = polygon[i],
                      [bx, by] = polygon[j]
                    if (
                      ay > y + 0.5 !== by > y + 0.5 &&
                      x + 0.5 < ((bx - ax) * (y + 0.5 - ay)) / (by - ay) + ax
                    )
                      inside = !inside
                  }
                  if (inside) {
                    total++
                    covered += pixels[y * width + x]
                  }
                }
              return {
                name,
                covered,
                total,
                full: total > 0 && covered === total,
              }
            })
          }
          if (kind === "baseline") {
            const { scanImage } = await import(modules.imageMasking)
            const { createNameDetector } = await import(modules.nameDetection)
            globalThis.testNameDetector ??= createNameDetector()
            const image = await scanImage(
              file,
              { mode: "balanced", manual: [], excluded: [] },
              globalThis.testNameDetector
            )
            return {
              baseline: cover(sample.fields, image.boxes),
              recognized: image.isId,
              types: image.types,
            }
          }
          const { detectFields, selectFields, paddedFieldBox } = await import(
            modules.fieldModel
          )
          if (kind === "thresholds") {
            const input = await createImageBitmap(file)
            const inference = await detectFields(input, width, height).finally(
              () => input.close()
            )
            const thresholds = {}
            for (const score of [0.25, 0.35, 0.45])
              thresholds[score] = selectFields(inference.candidates, score)
            return {
              thresholds,
              width,
              height,
              timings: inference.timings,
              model: cover(
                sample.fields,
                thresholds[0.45].map(({ box }) =>
                  paddedFieldBox(box, width, height)
                )
              ),
            }
          }
          const { scanImage, renderMaskedImage, exportMaskedImage } =
            await import(modules.imageMasking)
          const { createNameDetector } = await import(modules.nameDetection)
          globalThis.testNameDetector ??= createNameDetector()
          let evidence
          const image = await scanImage(
            file,
            { mode: "balanced", manual: [], excluded: [] },
            globalThis.testNameDetector,
            (scan) => {
              evidence = scan
            }
          )
          const result = {
            combined: cover(sample.fields, image.boxes),
            model: cover(
              sample.fields,
              evidence.model.map(({ box }) => box)
            ),
            quality: image.quality,
            recognized: image.isId,
            types: image.types,
            timings: evidence.timings,
          }
          if (kind === "handoff") {
            const canvas = document.createElement("canvas")
            renderMaskedImage(image, image.boxes, canvas)
            result.preview = canvas.toDataURL("image/png")
            result.exported = await exportMaskedImage(image, image.boxes).catch(
              () => null
            )
            result.raw = selectFields(evidence.candidates)
            result.width = width
            result.height = height
            result.requiredFields = image.requiredFields
          }
          if (kind === "diagnostics") {
            result.ocr = sample.fields
              .filter(({ name }) => ["name", "address"].includes(name))
              .map((field) => {
                const left =
                  (Math.min(...field.corners.map(([x]) => x)) * width) /
                  sample.width
                const right =
                  (Math.max(...field.corners.map(([x]) => x)) * width) /
                  sample.width
                const top =
                  (Math.min(...field.corners.map(([, y]) => y)) * height) /
                  sample.height
                const bottom =
                  (Math.max(...field.corners.map(([, y]) => y)) * height) /
                  sample.height
                const intersects = ({ x, y, width, height }) =>
                  x < right &&
                  x + width > left &&
                  y < bottom &&
                  y + height > top
                const normalize = (text) =>
                  text
                    .normalize("NFKC")
                    .toLowerCase()
                    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
                const expected = [...new Set(normalize(field.value ?? ""))]
                const seen = new Set(
                  evidence.words
                    .filter(({ box }) => intersects(box))
                    .flatMap(({ text }) => normalize(text))
                )
                return {
                  field: field.name,
                  expectedTokens: expected.length,
                  exactOcrTokens: expected.filter((token) => seen.has(token))
                    .length,
                  overlappingOcrWords: evidence.words.filter(({ box }) =>
                    intersects(box)
                  ).length,
                  ruleRegions: evidence.existing
                    .filter(({ box }) => intersects(box))
                    .map(({ kind }) => kind),
                  ruleCoverage: cover(
                    [field],
                    evidence.existing.map(({ box }) => box)
                  )[0],
                }
              })
          }
          return result
        },
        modules,
        kind,
        sample,
        buffer.toString("base64")
      )
      .catch((error) => ({ error: error.message }))
    for (const [key, ext] of [
      ["preview", "png"],
      ["exported", "jpg"],
    ]) {
      if (!result[key]) continue
      const name =
        sample.id +
        (key === "preview" ? "-automatic-preview." : "-automatic-export.") +
        ext
      await fs.writeFile(
        path.join(output, name),
        Buffer.from(result[key].split(",")[1], "base64")
      )
      result[key] = name
    }
    await fs.writeFile(
      destination,
      JSON.stringify({
        id: sample.id,
        type: sample.document_type,
        distortion: sample.image_type,
        fields: sample.fields.map(({ name, corners }) => ({ name, corners })),
        ...result,
      }) + "\n"
    )
    console.log(
      kind,
      index + 1,
      "/",
      samples.length,
      sample.id,
      result.error ? "error" : "done"
    )
  }
  assert.deepEqual(browser.external, [])
  assert.equal(browser.requests.length, 0)
} finally {
  await browser.close()
}
