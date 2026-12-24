import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm"
import modelUrl from "./models/id-fields.onnx?url"
import wasmModule from "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url"
import wasmBinary from "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url"
import { decodeFieldBoxes } from "./fieldBoxes"
export { paddedFieldBox, selectFields } from "./fieldBoxes"

const inputSide = 640
let session: Promise<InferenceSession> | undefined

function getSession() {
  if (!session) {
    env.wasm.numThreads = 1
    env.wasm.initTimeout = 30000
    env.wasm.wasmPaths = {
      mjs: new URL(wasmModule, window.location.href),
      wasm: new URL(wasmBinary, window.location.href),
    }
    session = InferenceSession.create(
      new URL(modelUrl, window.location.href).href,
      {
        executionProviders: ["wasm"],
      }
    ).catch((error) => {
      session = undefined
      throw error
    })
  }
  return session
}

export async function detectFields(
  source: HTMLCanvasElement | ImageBitmap,
  width = source.width,
  height = source.height
) {
  const start = performance.now()
  const cold = session === undefined
  const pending = getSession()
  const resize = document.createElement("canvas")
  resize.width = inputSide
  resize.height = inputSide
  const context = resize.getContext("2d", {
    alpha: false,
    willReadFrequently: true,
  })
  if (!context) throw new Error("Field detector canvas is unavailable")
  context.fillStyle = "#fff"
  context.fillRect(0, 0, inputSide, inputSide)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = "low"
  context.drawImage(source, 0, 0, inputSide, inputSide)
  const { data } = context.getImageData(0, 0, inputSide, inputSide)
  const pixels = inputSide * inputSide
  const channels = new Float32Array(3 * pixels)
  for (let i = 0; i < pixels; i++) {
    channels[i] = data[4 * i] / 255
    channels[pixels + i] = data[4 * i + 1] / 255
    channels[2 * pixels + i] = data[4 * i + 2] / 255
  }
  const runtime = await pending
  const loaded = performance.now()
  const input = new Tensor("float32", channels, [1, 3, inputSide, inputSide])
  try {
    const output = await runtime.run({ pixel_values: input })
    try {
      const { logits, pred_boxes: boxes } = output
      if (
        !(logits?.data instanceof Float32Array) ||
        !(boxes?.data instanceof Float32Array) ||
        logits.dims.join() !== "1,300,10" ||
        boxes.dims.join() !== "1,300,4"
      )
        throw new Error("Unexpected field detector tensors")
      const candidates = decodeFieldBoxes(
        logits.data,
        boxes.data,
        width,
        height
      )
      const finished = performance.now()
      return {
        candidates,
        timings: {
          cold,
          loadMs: cold ? loaded - start : 0,
          inferenceMs: finished - loaded,
          totalMs: finished - start,
        },
      }
    } finally {
      Object.values(output).forEach((tensor) => tensor.dispose())
    }
  } finally {
    input.dispose()
  }
}
