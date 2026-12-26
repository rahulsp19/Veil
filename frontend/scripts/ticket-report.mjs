import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"

const [directory, summaryFile] = process.argv.slice(2)
assert.ok(directory && summaryFile)
const model = JSON.parse(await fs.readFile(summaryFile, "utf8"))
const files = (await fs.readdir(directory)).filter((name) =>
  /^(?:boarding|train|event)-\d+-\d+\.json$/.test(name)
)
const rows = await Promise.all(
  files.map(async (name) =>
    JSON.parse(await fs.readFile(path.join(directory, name), "utf8"))
  )
)
const test = rows.filter(({ split }) => split === "test")
const valid = rows.filter(({ split }) => split === "validation")
assert.equal(test.length, model.counts.test)
assert.equal(valid.length, model.counts.validation)
const sum = (list, get) => list.reduce((total, item) => total + get(item), 0)
const percent = (part, total) => ((100 * part) / total).toFixed(2) + "%"
const labels = {
  name: "Name",
  reference: "Booking or order reference",
  email: "Email",
  phone: "Phone",
  qr: "QR code",
  barcode: "Barcode",
}
const groups = ["train", "boarding", "event"]
const typeNames = {
  train: "Train ticket",
  boarding: "Boarding pass",
  event: "Event ticket",
}
const summarize = (images) => {
  const privateFields = images.flatMap((row) => row.privateFields)
  const publicFields = images.flatMap((row) => row.publicFields)
  return {
    images: images.length,
    identified: images.filter((row) => row.type === row.detectedType).length,
    reviewed: images.filter(
      (row) => row.requiredFields.length || row.quality === "retake"
    ).length,
    fullPrivate: privateFields.filter(({ full }) => full).length,
    privateCount: privateFields.length,
    untouched: publicFields.filter(({ masked }) => !masked).length,
    publicCount: publicFields.length,
    substantial: publicFields.filter(({ area, masked }) => masked / area >= 0.1)
      .length,
    spill: sum(images, ({ spill }) => spill),
    pixels: sum(images, ({ pixels }) => pixels),
  }
}
const totals = summarize(test)
const val = summarize(valid)
const selected = {}
for (const type of groups) {
  const eligible = test.filter(
    (row) => row.type === type && /-0[012]$/.test(row.id)
  )
  eligible.sort(
    (a, b) =>
      b.privateFields.filter(({ full }) => full).length /
        b.privateFields.length -
        a.privateFields.filter(({ full }) => full).length /
          a.privateFields.length ||
      sum(a.publicFields, ({ masked }) => masked) -
        sum(b.publicFields, ({ masked }) => masked)
  )
  selected[type] = eligible[0]?.id
}
const lines = [
  "# Veil fictional ticket masking results",
  "",
  `The synthetic dataset used ${model.counts.train} training images, ${model.counts.validation} validation images, 36 development images and ${model.counts.test} test images. Layout families were held out per ticket type. The standalone detector trained for ${model.epochs} epochs and its ONNX export was ${model.onnxBytes.toLocaleString("en-US")} bytes. The maximum export difference against PyTorch was ${model.onnxMaxAbsDelta.toExponential(2)}.`,
  "",
  "Ticket OCR masks labeled names, references, emails and phone numbers. The code model, QR decoder and original-image barcode checks mask machine-readable codes. The browser tests used no manual boxes and made no requests to the relay or a provider.",
  "",
  "## End-to-end browser coverage",
  "",
  `Validation fully covered **${val.fullPrivate}/${val.privateCount}** private fields. The held-out browser set fully covered **${totals.fullPrivate}/${totals.privateCount}**. ${totals.identified}/${totals.images} tickets were identified correctly. Review or retake took priority on ${totals.reviewed}/${totals.images} images with a missing required field or a retake verdict.`,
  "",
  "| Ticket type | Images | Private fields fully covered | Public annotations untouched | Public annotations ≥10% painted | Image area painted outside private fields |",
  "| --- | ---: | ---: | ---: | ---: | ---: |",
  ...[...groups, "total"].map((type) => {
    const score =
      type === "total"
        ? totals
        : summarize(test.filter((row) => row.type === type))
    return `| ${typeNames[type] ?? "All tickets"} | ${score.images} | ${score.fullPrivate}/${score.privateCount} | ${score.untouched}/${score.publicCount} | ${score.substantial}/${score.publicCount} | ${percent(score.spill, score.pixels)} |`
  }),
  "",
  "| Field | Validation fully covered | Held-out test fully covered |",
  "| --- | ---: | ---: |",
  ...Object.entries(labels).map(([kind, label]) => {
    const result = [valid, test].map((rows) => {
      const fields = rows
        .flatMap((row) => row.privateFields)
        .filter((row) => row.kind === kind)
      return `${fields.filter(({ full }) => full).length}/${fields.length}`
    })
    return `| ${label} | ${result.join(" | ")} |`
  }),
  "",
  "Full field coverage means every sampled pixel inside the labeled polygon was covered. Untouched public annotations measure mask overlap, with no readability inference from the pixels alone. Exterior area includes small safety margins.",
  "",
  "## Model alone",
  "",
  "| Code type | Validation | Test |",
  "| --- | ---: | ---: |",
  ...Object.entries(model.profiles).map(
    ([kind, profile]) =>
      `| ${labels[kind]} | ${profile.validation.full}/${profile.validation.count} | ${profile.test.full}/${profile.test.count} |`
  ),
  "",
  "## Fictional examples",
  "",
  ...Object.entries(selected).map(
    ([kind, id]) =>
      `- ${typeNames[kind]} · [Before](${id}-before.png) · [After](${id}-after.png)`
  ),
  "",
  "## Remaining automatic misses",
  "",
  "| Image | Field | Coverage | Review fields flagged |",
  "| --- | --- | ---: | --- |",
  ...test.flatMap((row) =>
    row.privateFields
      .filter(({ full }) => !full)
      .map(
        ({ kind, masked, area }) =>
          `| [${row.id}](${row.id}.json) | ${labels[kind] ?? kind} | ${percent(masked, area)} | ${row.requiredFields.join(", ") || "Final review only"} |`
      )
  ),
  "",
  "These results describe fictional layouts and synthetic photos. Results on real travel operators, event vendors or damaged documents require separate validation. Every send still requires image review.",
]
await fs.writeFile(path.join(directory, "README.md"), lines.join("\n") + "\n")
await fs.writeFile(
  path.join(directory, "examples.json"),
  JSON.stringify(selected, null, 2)
)
console.log(JSON.stringify({ totals, validation: val, examples: selected }))
