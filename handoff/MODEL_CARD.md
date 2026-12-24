# Model card for the Veil fictional ID field detector

The exported `model.onnx` is bundled as [id-fields.onnx](../frontend/src/attachments/models/id-fields.onnx). The handoff uses the same file. [License and attribution](../frontend/public/licenses/veil-id-model/NOTICE.md)

## Overview
- **Base model:** `ustc-community/dfine-nano-coco` (D-FINE-Nano, COCO pretrained)
- **License:** **`Apache-2.0`** (permissive; commercial-friendly for closed-source on-device apps like Veil — retain Apache-2.0 attribution/NOTICE)
- **Purpose:** Detects private field regions on fictional Aadhaar-style and PAN-style ID cards for on-device solid-box redaction in **Veil**.
- **Training data:** Synthetic fictional Veil dataset only (252 train / 36 val / 72 held-out test images). **Not yet validated on real-world ID photographs.**
- **Hardware & training:** NVIDIA GeForce RTX 3050 Laptop GPU, batch size `8`, `87/100` epochs (early stopped: `True`), best epoch `72`, total time `1630.9s` (`27.18 min`), peak VRAM `1654.1 MiB`.

## Class Names (in exact index order)
0. `id_number`
1. `name`
2. `father_name`
3. `date_of_birth`
4. `gender`
5. `address`
6. `mobile`
7. `face`
8. `qr_code`
9. `signature`

## Input, Preprocessing & Output Format
- **Input tensor:** `pixel_values` — `float32`, shape `[1, 3, 640, 640]` (NCHW, RGB)
- **Preprocessing:**
  1. Decode image as **RGB** (HWC uint8).
  2. Resize (stretch) to **`640 × 640`** with bilinear interpolation (matches training & `DFineImageProcessor`).
  3. Divide by `255.0` → `float32` in `[0.0, 1.0]` (**no** ImageNet mean/std subtraction).
  4. Transpose HWC → CHW and add batch axis `[1, 3, 640, 640]`.
- **Output tensors:**
  1. `logits` — `float32`, shape `[1, 300, 10]` (raw per-query, per-class logits; apply `sigmoid(logits)`)
  2. `pred_boxes` — `float32`, shape `[1, 300, 4]` (normalized `[cx, cy, w, h]` in `[0, 1]` relative to the 640×640 input, which maps directly back to original image `[orig_w, orig_h]`)

## Confidence Threshold & Post-Processing
- **Recommended confidence threshold:** **`0.45`** (selected on the 36-image `val` split to maximize F1 while maintaining high recall; lower to e.g. `0.25`–`0.30` if Veil prefers aggressive privacy masking over fewer false positives).
- **Box post-processing (exact steps):**
  1. Compute `probs = 1 / (1 + exp(-logits[0]))` → shape `[300, 10]`.
  2. For each of the 300 queries: `cls_id = argmax(probs, axis=-1)`, `score = max(probs, axis=-1)`.
  3. Keep queries where `score >= 0.45`.
  4. Convert normalized `[cx, cy, w, h]` to original image pixel XYXY:
     - `x0 = clip((cx - w/2) * orig_w, 0, orig_w)`
     - `y0 = clip((cy - h/2) * orig_h, 0, orig_h)`
     - `x1 = clip((cx + w/2) * orig_w, 0, orig_w)`
     - `y1 = clip((cy + h/2) * orig_h, 0, orig_h)`
  5. *(Optional)* D-FINE is end-to-end NMS-free, so heavy NMS is unnecessary. For safety against rare duplicate boxes, this evaluation applied light class-aware NMS at **`IoU = 0.60`**.
  6. For Veil redaction, consider padding each predicted box by ~3–5% before drawing a solid mask box.

## ONNX Export & Parity Verification
- **File:** `model.onnx` (`14.69 MB`, opset `17`, `onnx.checker` valid)
- **PyTorch vs ONNX Runtime (`CPUExecutionProvider`) on 10 held-out test images:**
  - Status: **`PASS`**
  - Max `|logit diff|`: `2.202e-01`
  - Max `|box diff|`: `5.466e-02`
  - Exact class-set match: `10/10` images
  - Mean matched box IoU: `0.999998`
  - Avg CPU latency: `74.1 ms/image`

## Held-Out Test Set Results (72 images, never seen in train/val)
- **mAP@0.5:** **`0.9694`**
- **mAP@0.5:0.95:** **`0.8393`**
- **Precision (@0.45, IoU≥0.5):** **`0.9630`**
- **Recall (@0.45, IoU≥0.5):** **`0.9630`**
- **F1 (@0.45, IoU≥0.5):** **`0.9630`**
- Totals: `TP=520`, `FP=20`, `FN=20`

### Per-Field Test Results
| ID | Field | GT | TP | FP | FN | Precision | Recall | F1 | AP@0.5 | AP@0.5:0.95 |
|---|---|---|---|---|---|---|---|---|---|---|
| 0 | `id_number` | 72 | 70 | 1 | 2 | 0.986 | 0.972 | 0.979 | 0.982 | 0.888 |
| 1 | `name` | 72 | 69 | 4 | 3 | 0.945 | 0.958 | 0.952 | 0.965 | 0.850 |
| 2 | `father_name` | 36 | 35 | 1 | 1 | 0.972 | 0.972 | 0.972 | 0.970 | 0.844 |
| 3 | `date_of_birth` | 72 | 64 | 6 | 8 | 0.914 | 0.889 | 0.901 | 0.930 | 0.769 |
| 4 | `gender` | 36 | 35 | 2 | 1 | 0.946 | 0.972 | 0.959 | 0.966 | 0.793 |
| 5 | `address` | 36 | 35 | 0 | 1 | 1.000 | 0.972 | 0.986 | 0.969 | 0.744 |
| 6 | `mobile` | 36 | 33 | 4 | 3 | 0.892 | 0.917 | 0.904 | 0.925 | 0.729 |
| 7 | `face` | 72 | 72 | 0 | 0 | 1.000 | 1.000 | 1.000 | 1.000 | 0.995 |
| 8 | `qr_code` | 72 | 71 | 2 | 1 | 0.973 | 0.986 | 0.979 | 1.000 | 0.991 |
| 9 | `signature` | 36 | 36 | 0 | 0 | 1.000 | 1.000 | 1.000 | 0.988 | 0.791 |

### Per-Document-Type Test Results
| Document Type | GT | Precision | Recall | F1 |
|---|---|---|---|---|
| `aadhaar` | 288 | 0.948 | 0.955 | 0.952 |
| `pan` | 252 | 0.980 | 0.972 | 0.976 |

### Per-Distortion Test Results
| Image Type | GT | TP | FP | FN | Precision | Recall | F1 |
|---|---|---|---|---|---|---|---|
| `blurry` | 60 | 60 | 2 | 0 | 0.968 | 1.000 | 0.984 |
| `clear` | 60 | 59 | 0 | 1 | 1.000 | 0.983 | 0.992 |
| `glare` | 60 | 60 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| `low_resolution` | 60 | 60 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| `noisy` | 60 | 60 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| `partially_covered` | 60 | 54 | 2 | 6 | 0.964 | 0.900 | 0.931 |
| `rotated` | 60 | 47 | 16 | 13 | 0.746 | 0.783 | 0.764 |
| `shadow` | 60 | 60 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| `tilted` | 60 | 60 | 0 | 0 | 1.000 | 1.000 | 1.000 |

### Recall by Field Visibility
| Visibility | GT | TP | FN | Recall |
|---|---|---|---|---|
| `readable` | 392 | 378 | 14 | 0.964 |
| `hard_to_read` | 121 | 120 | 1 | 0.992 |
| `unreadable` | 27 | 22 | 5 | 0.815 |

## Known Failures & Limitations
Lowest-recall distortion types on test:
- **`rotated`**: recall=0.783, FP=16, FN=13 (out of 60 GT boxes)
- **`partially_covered`**: recall=0.900, FP=2, FN=6 (out of 60 GT boxes)
- **`clear`**: recall=0.983, FP=0, FN=1 (out of 60 GT boxes)

Lowest-recall field classes on test:
- **`date_of_birth`**: recall=0.889, FP=6, FN=8
- **`mobile`**: recall=0.917, FP=4, FN=3
- **`name`**: recall=0.958, FP=4, FN=3

Additional limitations:
- **Synthetic-only domain gap:** Trained strictly on fictional HTML/CSS-rendered Aadhaar-style and PAN-style cards with SVG avatars and procedural backgrounds. Real camera captures (wrinkled cards, complex clutter, real photos, multi-card scenes, non-standard lighting, holographic reflections, fingers/hands of diverse shapes) will require real/consented test data and further fine-tuning.
- **Axis-aligned boxes on rotated/tilted cards:** Diagonal rotations (`±10°–35°`) produce axis-aligned boxes slightly larger than the tight text polygon.
- **Extreme degradation:** Severe motion blur, dense glare washout, deep shadow, or heavy finger occlusion (`unreadable` fields) cause missed detections or lowered confidence.
- **Single-card assumption:** Dataset images contain exactly one card per frame.

## Handoff Contents
- [Integrated ONNX model](../frontend/src/attachments/models/id-fields.onnx) — Exported detector
- `MODEL_CARD.md` — This file
- `test_samples/` — 5 diverse test images with `expected_boxes.json` and `expected_boxes_preview.png`
