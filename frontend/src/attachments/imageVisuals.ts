import { FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision"
import wasmLoader from "../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url"
import wasmBinary from "../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url"
import wasmLoaderNoSimd from "../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js?url"
import wasmBinaryNoSimd from "../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm?url"
import jsQR from "jsqr"
import faceModelPath from "./models/blaze_face_short_range.tflite?url"
import type { Region } from "./imageRegions"

export function supportsSimd() {
  return FilesetResolver.isSimdSupported()
}

function findFaces(
  detector: FaceDetector,
  canvas: HTMLCanvasElement
): Region[] {
  function detect(input: HTMLCanvasElement, offsetX: number, offsetY: number) {
    return detector.detect(input).detections.map(({ boundingBox }) => {
      if (!boundingBox) throw new Error("A face could not be located safely.")
      const { originX, originY, width, height } = boundingBox
      const margin = Math.ceil(Math.max(width, height) * 0.28)
      return {
        kind: "FACE",
        sources: ["face" as const],
        box: {
          x: offsetX + originX - margin,
          y: offsetY + originY - margin,
          width: width + 2 * margin,
          height: height + 2 * margin,
        },
      }
    })
  }
  const full = detect(canvas, 0, 0)
  if (full.length) return full

  // A face in a small document portrait can disappear when the model resizes
  // the whole photo. Preserve more of its detail with overlapping crops.
  const tile = document.createElement("canvas")
  tile.width = Math.ceil(canvas.width * 0.65)
  tile.height = Math.ceil(canvas.height * 0.65)
  const context = tile.getContext("2d")
  if (!context) throw new Error("Could not prepare the portrait scan.")
  const faces: Region[] = []
  for (const x of [0, canvas.width - tile.width]) {
    for (const y of [0, canvas.height - tile.height]) {
      context.drawImage(
        canvas,
        x,
        y,
        tile.width,
        tile.height,
        0,
        0,
        tile.width,
        tile.height
      )
      faces.push(...detect(tile, x, y))
    }
  }
  return faces
}

export async function findImageVisuals(
  canvas: HTMLCanvasElement
): Promise<Region[]> {
  const found: Region[] = []
  const context = canvas.getContext("2d")
  if (!context)
    throw new Error("Could not scan the image for faces and QR codes.")
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  for (let count = 0; count < 16; count++) {
    const qr = jsQR(pixels.data, pixels.width, pixels.height)
    if (!qr) break
    const {
      topLeftCorner,
      topRightCorner,
      bottomLeftCorner,
      bottomRightCorner,
    } = qr.location
    const corners = [
      topLeftCorner,
      topRightCorner,
      bottomLeftCorner,
      bottomRightCorner,
    ]
    const x = Math.max(
      0,
      Math.floor(Math.min(...corners.map((point) => point.x)))
    )
    const y = Math.max(
      0,
      Math.floor(Math.min(...corners.map((point) => point.y)))
    )
    const right = Math.min(
      pixels.width,
      Math.ceil(Math.max(...corners.map((point) => point.x)))
    )
    const bottom = Math.min(
      pixels.height,
      Math.ceil(Math.max(...corners.map((point) => point.y)))
    )
    if (right <= x || bottom <= y)
      throw new Error("A QR code could not be located safely.")
    found.push({
      kind: "QR",
      sources: ["qr"],
      box: { x, y, width: right - x, height: bottom - y },
    })
    // Blank this code in the detector's private copy so it can find other codes.
    for (let row = y; row < bottom; row++)
      pixels.data.fill(
        255,
        (row * pixels.width + x) * 4,
        (row * pixels.width + right) * 4
      )
  }
  let detector: FaceDetector | undefined
  try {
    const simd = await supportsSimd()
    detector = await FaceDetector.createFromOptions(
      {
        wasmLoaderPath: simd ? wasmLoader : wasmLoaderNoSimd,
        wasmBinaryPath: simd ? wasmBinary : wasmBinaryNoSimd,
      },
      {
        baseOptions: { modelAssetPath: faceModelPath, delegate: "CPU" },
        minDetectionConfidence: 0.5,
      }
    )
    return [...found, ...findFaces(detector, canvas)]
  } catch {
    throw new Error(
      "The on-device face scan could not complete. Sending is blocked."
    )
  } finally {
    detector?.close()
  }
}
