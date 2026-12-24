import fs from "node:fs/promises"
import path from "node:path"

const directory = path.resolve(process.argv[2])
const entries = await fs.readdir(directory)
const load = (prefix) => Promise.all(entries.filter((name) => name.startsWith(prefix + "-") && name.endsWith(".json"))
  .map(async (name) => ({ ...JSON.parse(await fs.readFile(path.join(directory, name), "utf8")), json: name })))
const [baseline, combined, validation, handoff] = await Promise.all(
  ["baseline", "combined", "thresholds", "handoff"].map(load)
)
const byId = new Map(baseline.map((row) => [row.id, row]))
const firstFive = ["aadhaar_0145", "aadhaar_0155", "aadhaar_0150", "aadhaar_0161", "aadhaar_0171"]
const series = ["existing", "model", "combined"]
const percentage = (n, d) => d ? (100 * n / d).toFixed(1) + "%" : "—"
const average = (values) => values.length ? (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1) : "—"
const fullyCovered = (row, kind, i) => kind === "existing"
  ? byId.get(row.id)?.baseline?.[i]?.full === true
  : row[kind]?.[i]?.full === true
const misses = (row, kind) => row.fields.filter((_, i) => !fullyCovered(row, kind, i))
  .map(({ name }) => name.replaceAll("_", " ")).join(", ") || "None"
const labels = [...new Set(combined.flatMap(({ fields }) => fields.map(({ name }) => name)))].sort()
const qualityCounts = Object.fromEntries(["clear","check","retake"].map(level => [
  level, combined.filter((row) => row.quality?.level === level).length,
]))

function bbox(field, row) {
  const x = field.corners.map(([x]) => x * row.width / (row.sourceWidth ?? row.width))
  const y = field.corners.map(([, y]) => y * row.height / (row.sourceHeight ?? row.height))
  return { x: Math.min(...x), y: Math.min(...y), width: Math.max(...x) - Math.min(...x), height: Math.max(...y) - Math.min(...y) }
}
function overlap(a, b) {
  const intersection = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x,b.x)) *
    Math.max(0, Math.min(a.y + a.height,b.y + b.height) - Math.max(a.y,b.y))
  return intersection / (a.width * a.height + b.width * b.height - intersection)
}
function compare(row, predictions) {
  const pairs = row.fields.map((field) => ({ field, box: bbox(field, row), matched: false }))
  const extras = []
  for (const candidate of [...predictions].sort((a,b) => b.score - a.score)) {
    const match = pairs.filter(({ field, matched }) => field.name === candidate.label && !matched)
      .map((pair) => ({ pair, iou: overlap(candidate.box, pair.box) }))
      .sort((a,b) => b.iou - a.iou)[0]
    if (match?.iou >= 0.5) match.pair.matched = true
    else extras.push(candidate.label)
  }
  return { misses: pairs.filter(({ matched }) => !matched).map(({ field }) => field.name), extras }
}
const validRows = validation.filter((row) => !row.error)
const thresholdResults = [.25,.35,.45].map((threshold) => {
  const matches = validRows.map((row) => compare(row, row.thresholds[threshold]))
  const missed = matches.flatMap((result) => result.misses)
  const extra = matches.flatMap((result) => result.extras)
  const total = validRows.reduce((sum, row) => sum + row.fields.length, 0)
  return { threshold, total, missed, extra }
})
const cold = combined.filter((row) => row.timings?.cold).map((row)=>row.timings.loadMs)
const warm = combined.filter((row) => row.timings && !row.timings.cold)
const lines = [
  "# Veil Parts B and C evaluation",
  "",
  "Coverage is automatic only. A field passes only if every sampled point inside its annotated polygon is covered. A detection with a matching class and IoU of at least 0.50 can still miss the field at its edges. The frozen Part A build is the existing-only baseline. Model-only and combined use the shipping 0.45 cutoff with padding. No manual or ground-truth boxes were inserted.",
  "",
  "## Five Part A cards",
  "",
  "| Image | Existing misses | Model-only misses | Combined misses | Quality |",
  "| --- | --- | --- | --- | --- |",
  ...firstFive.map((id) => combined.find((row) => row.id === id)).filter(Boolean)
    .map((row) => "| " + [row.id + " (" + row.distortion + ")", ...series.map((kind) => misses(row, kind)), row.quality?.level ?? "Scan failed"].join(" | ") + " |"),
  "",
  "## Full held-out test set",
  "",
  combined.length + " scans, " + baseline.length + " baseline runs. Quality decisions were " + qualityCounts.clear + " clear, " + qualityCounts.check + " careful review and " + qualityCounts.retake + " retake. Coverage includes blocked previews so it does not imply a field may be sent.",
  "",
  "| Field | Existing | Model alone | Both combined |",
  "| --- | ---: | ---: | ---: |",
  ...[...labels, "all fields"].map((label) => {
    const totals = Object.fromEntries(series.map((kind)=>[kind,0]))
    let count = 0
    for (const row of combined) row.fields.forEach((field, index) => {
      if (label !== "all fields" && field.name !== label) return
      count++
      series.forEach((kind)=>{ totals[kind] += Number(fullyCovered(row,kind,index)) })
    })
    return "| " + [label.replaceAll("_"," "), ...series.map((kind)=>totals[kind]+"/"+count)].join(" | ") + " |"
  }),
  "",
  "### Every miss by image",
  "",
  "| Image | Existing misses | Model-only misses | Combined misses | Quality and detail |",
  "| --- | --- | --- | --- | --- |",
  ...combined.map((row) => "| " + ["[" + row.id + "](" + row.json + ")", ...series.map((kind)=>misses(row,kind)),
    (row.quality?.level ?? "Scan failed") + (row.quality?.reason ? " · " + row.quality.reason : "")].join(" | ") + " |"),
  "",
  "## Validation threshold comparison",
  "",
  validRows.length + " validation images. Matches use the unpadded detector boxes, the same field class and one-to-one IoU ≥ 0.50. Extra boxes include duplicates because production keeps the detector's NMS-free output.",
  "",
  "| Cutoff | Matched fields | Recall | Extra boxes |",
  "| --- | ---: | ---: | ---: |",
  ...thresholdResults.map(({ threshold,total,missed,extra }) =>
    "| "+threshold+" | "+(total-missed.length)+"/"+total+" | "+percentage(total-missed.length,total)+" | "+extra.length+" |"),
  "",
  "| Field | 0.25 recall / extra | 0.35 recall / extra | 0.45 recall / extra |",
  "| --- | ---: | ---: | ---: |",
  ...labels.map((label) => {
    const total = validRows.flatMap(({ fields }) => fields).filter(({ name }) => name === label).length
    return "| " + [label.replaceAll("_"," "), ...thresholdResults.map(({ missed,extra }) =>
      percentage(total-missed.filter((name)=>name===label).length,total) + " / " + extra.filter((name)=>name===label).length)].join(" | ") + " |"
  }),
  "",
  "The validation result supports trying 0.35 for one more birth date at the cost of two extra boxes. Production uses 0.45.",
  "",
  "## Five supplied handoff images",
  "",
  "| Image | Unpadded model matches | Unmatched expected fields | Padded model coverage misses | Combined coverage misses | Automatic preview |",
  "| --- | ---: | --- | --- | --- | --- |",
  ...handoff.map((row) => {
    const checks = compare(row, row.raw ?? [])
    return "| " + [row.id, (row.fields.length-checks.misses.length)+"/"+row.fields.length,
      checks.misses.join(", ") || "None", misses(row,"model"), misses(row,"combined"),
      row.preview ? "[PNG](" + row.preview + ")" + (row.exported ? " · [JPEG](" + row.exported + ")" : " · send gate blocked") : "Scan failed"].join(" | ") + " |"
  }),
  "",
  "The PNG files are automatic previews. A JPEG shows that the app's export checks accepted the boxes. The annotation comparison still determines whether the automatic masks fully cover the test fields.",
  "",
  "## Browser timing",
  "",
  "Model size is 15,404,040 bytes. Cold initialization including model fetch and initial preprocessing averaged " + average(cold) +
    " ms. Warm inference and decoding averaged " + average(warm.map(({ timings }) => timings.inferenceMs)) +
    " ms across " + warm.length + " images, with " + average(warm.map(({ timings }) => timings.totalMs)) +
    " ms including preprocessing. Measured in local Chrome with the WASM CPU provider.",
  "",
  "## Quality gate and face control",
  "",
  "- Clear and caution cases required manual review and confirmation. [Clear preview](clear-image-review.png) · [Caution preview](caution-image-review.png)",
  "- Send was blocked for a low-resolution fictional card, an unrecognized 96×64 image and a failed local detector load. [Low-resolution preview](retake-low-resolution.png) · [Unrecognized image](retake-unrecognized-image.png) · [Detector failure](local-model-failure.png)",
  "- BlazeFace found the face in the full-size public-domain image and missed it in a 24×24px tile. Real ID portraits remain untested. [Control results](face-control.json) · [Photograph provenance](https://scikit-image.org/docs/0.26.x/api/skimage.data.html#skimage.data.astronaut)",
]
await fs.writeFile(path.join(directory, "README.md"), lines.join("\n") + "\n")
console.log(JSON.stringify({
  baseline: baseline.length, combined: combined.length, validation: validRows.length, handoff: handoff.length,
  errors: [...baseline,...combined,...validation,...handoff].filter(({ error })=>error).map(({ id,error })=>({ id,error })),
  qualityCounts, totals: Object.fromEntries(series.map(kind=>[kind,combined.reduce((sum,row)=>
    sum + row.fields.filter((_,i)=>fullyCovered(row,kind,i)).length,0)])),
  threshold:thresholdResults.map(({threshold,total,missed,extra})=>({threshold,total,misses:missed.length,extras:extra.length})),
  timing: { coldMs: average(cold), warmMs: average(warm.map(({timings})=>timings.inferenceMs)) },
}))
