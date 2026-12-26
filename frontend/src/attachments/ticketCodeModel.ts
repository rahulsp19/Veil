import { InferenceSession, Tensor } from "onnxruntime-web/wasm"
import modelPath from "./models/ticket-codes.onnx?url"
import profiles from "./models/ticket-codes.json"
import type { Box, Region } from "./imageRegions"

const width = 448
const height = 288
const columns = 56
const rows = 36
const cells = columns * rows
const keys = ["qr", "barcode"] as const
let session: Promise<InferenceSession> | undefined

function getSession() {
  if (!session) {
    // The existing ID scan initializes Veil's same-origin ONNX WASM runtime.
    session = InferenceSession.create(
      new URL(modelPath, window.location.href).href,
      { executionProviders: ["wasm"] }
    ).catch((error) => {
      session = undefined
      throw error
    })
  }
  return session
}

function overlap(a: Box, b: Box) {
  const w = Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  )
  const h = Math.max(
    0,
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  )
  const shared = w * h
  return shared / (a.width * a.height + b.width * b.height - shared)
}

export async function detectTicketCodes(source: HTMLCanvasElement) {
  const runtime = getSession()
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d", {
    alpha: false,
    willReadFrequently: true,
  })
  if (!ctx) throw new Error("Could not prepare the on-device ticket detector.")
  ctx.drawImage(source, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height).data
  const values = new Float32Array(width * height)
  for (let i = 0; i < values.length; i++) {
    const index = i * 4
    values[i] =
      (0.299 * pixels[index] +
        0.587 * pixels[index + 1] +
        0.114 * pixels[index + 2]) /
      255
  }
  const input = new Tensor("float32", values, [1, 1, height, width])
  try {
    const result = await (await runtime).run({ pixels: input })
    try {
      const { heat, distances } = result
      if (
        !(heat?.data instanceof Float32Array) ||
        !(distances?.data instanceof Float32Array) ||
        heat.dims.join() !== "1,2,36,56" ||
        distances.dims.join() !== "1,8,36,56" ||
        !heat.data.every(Number.isFinite) ||
        !distances.data.every(Number.isFinite)
      )
        throw new Error("Unexpected ticket detector output.")
      const distance = distances.data
      const scores = heat.data
      const detected: Region[] = []
      for (const [channel, key] of keys.entries()) {
        const { threshold, padding } = profiles[key]
        const candidates = scores.subarray(
          channel * cells,
          (channel + 1) * cells
        )
        const ranked = [...candidates.keys()].sort(
          (a, b) => candidates[b] - candidates[a]
        )
        const boxes: Box[] = []
        for (const i of ranked.slice(0, 24)) {
          if (1 / (1 + Math.exp(-candidates[i])) < threshold) break
          const cx = ((i % columns) + 0.5) / columns
          const cy = (Math.floor(i / columns) + 0.5) / rows
          const left =
            Math.max(0, cx - distance[channel * 4 * cells + i]) * source.width
          const top =
            Math.max(0, cy - distance[(channel * 4 + 1) * cells + i]) *
            source.height
          const right =
            Math.min(1, cx + distance[(channel * 4 + 2) * cells + i]) *
            source.width
          const bottom =
            Math.min(1, cy + distance[(channel * 4 + 3) * cells + i]) *
            source.height
          const box = {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
          }
          if (
            box.width <= 0 ||
            box.height <= 0 ||
            boxes.some((prior) => overlap(prior, box) > 0.2)
          )
            continue
          boxes.push(box)
          const padX = Math.max(3, box.width * padding)
          const padY = Math.max(3, box.height * padding)
          const x = Math.max(0, Math.floor(left - padX))
          const y = Math.max(0, Math.floor(top - padY))
          detected.push({
            kind: key === "qr" ? "QR" : "BARCODE",
            sources: ["ticket model"],
            box: {
              x,
              y,
              width: Math.min(source.width, Math.ceil(right + padX)) - x,
              height: Math.min(source.height, Math.ceil(bottom + padY)) - y,
            },
          })
          if (boxes.length === 4) break
        }
      }
      return detected
    } finally {
      Object.values(result).forEach((tensor) => tensor.dispose())
    }
  } finally {
    input.dispose()
  }
}
