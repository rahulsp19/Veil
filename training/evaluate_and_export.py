#!/usr/bin/env python3
"""Evaluate trained D-FINE-Nano on held-out test set, plot curves/CM/failures,
export model.onnx, verify PyTorch-vs-ONNX parity, and assemble handoff folder.
"""

from __future__ import annotations

import csv
import io
import json
import math
import os
import platform
import shutil
import time
from collections import Counter, defaultdict
from contextlib import redirect_stdout
from pathlib import Path
from typing import Any

os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"
platform.libc_ver = lambda *args, **kwargs: ("", "")

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import onnx
import onnxruntime as ort
import torch
from PIL import Image, ImageDraw, ImageFont, ImageOps
from pycocotools.coco import COCO
from pycocotools.cocoeval import COCOeval
from transformers import DFineForObjectDetection

MODEL_REPO = "ustc-community/dfine-nano-coco"
MODEL_LICENSE = "Apache-2.0"
IMG_SIZE = 640

CLASS_NAMES = [
    "id_number",
    "name",
    "father_name",
    "date_of_birth",
    "gender",
    "address",
    "mobile",
    "face",
    "qr_code",
    "signature",
]


def pil_to_np_640(img: Image.Image) -> np.ndarray:
    resized = img.convert("RGB").resize((IMG_SIZE, IMG_SIZE), resample=Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    return np.transpose(arr, (2, 0, 1))[None, ...]  # [1, 3, 640, 640]


def cxcywh_norm_to_xyxy_px(boxes: np.ndarray, ow: int, oh: int) -> np.ndarray:
    cx = boxes[:, 0] * ow
    cy = boxes[:, 1] * oh
    bw = boxes[:, 2] * ow
    bh = boxes[:, 3] * oh
    x0 = np.clip(cx - bw * 0.5, 0.0, float(ow))
    y0 = np.clip(cy - bh * 0.5, 0.0, float(oh))
    x1 = np.clip(cx + bw * 0.5, 0.0, float(ow))
    y1 = np.clip(cy + bh * 0.5, 0.0, float(oh))
    return np.stack([x0, y0, x1, y1], axis=-1)


def sigmoid(x: np.ndarray) -> np.ndarray:
    x_clip = np.clip(x, -40.0, 40.0)
    return 1.0 / (1.0 + np.exp(-x_clip))


def box_iou(a: np.ndarray, b: np.ndarray) -> float:
    ix0 = max(float(a[0]), float(b[0]))
    iy0 = max(float(a[1]), float(b[1]))
    ix1 = min(float(a[2]), float(b[2]))
    iy1 = min(float(a[3]), float(b[3]))
    inter = max(0.0, ix1 - ix0) * max(0.0, iy1 - iy0)
    aa = max(0.0, float(a[2] - a[0])) * max(0.0, float(a[3] - a[1]))
    ab = max(0.0, float(b[2] - b[0])) * max(0.0, float(b[3] - b[1]))
    return inter / (aa + ab - inter + 1e-6)


def nms_class_aware(boxes: np.ndarray, scores: np.ndarray, cls_ids: np.ndarray, iou_thresh: float = 0.6) -> list[int]:
    """Optional light duplicate suppression (D-FINE is NMS-free, this only removes rare overlapping duplicates)."""
    keep: list[int] = []
    for c in np.unique(cls_ids):
        idxs = np.where(cls_ids == c)[0]
        order = idxs[np.argsort(-scores[idxs])]
        while len(order) > 0:
            cur = int(order[0])
            keep.append(cur)
            if len(order) == 1:
                break
            rest = order[1:]
            ious = np.array([box_iou(boxes[cur], boxes[r]) for r in rest], dtype=np.float32)
            order = rest[ious < iou_thresh]
    keep.sort(key=lambda i: -float(scores[i]))
    return keep


def decode_predictions(
    logits: np.ndarray, pred_boxes: np.ndarray, ow: int, oh: int, conf_thresh: float, nms_iou: float = 0.6
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    probs = sigmoid(logits[0])  # [Q, C]
    cls_ids = probs.argmax(axis=-1)
    scores = probs.max(axis=-1)
    keep = np.where(scores >= conf_thresh)[0]
    if len(keep) == 0:
        return np.zeros((0, 4), dtype=np.float32), np.zeros((0,), dtype=np.float32), np.zeros((0,), dtype=np.int64)
    boxes = cxcywh_norm_to_xyxy_px(pred_boxes[0, keep], ow, oh)
    sc = scores[keep]
    cl = cls_ids[keep]
    if nms_iou > 0:
        nk = nms_class_aware(boxes, sc, cl, iou_thresh=nms_iou)
        boxes, sc, cl = boxes[nk], sc[nk], cl[nk]
    return boxes, sc, cl


@torch.no_grad()
def infer_split(model: DFineForObjectDetection, dataset_root: Path, coco_data: dict, device: torch.device) -> list[dict]:
    anns_by_img = defaultdict(list)
    for a in coco_data["annotations"]:
        anns_by_img[a["image_id"]].append(a)
    results = []
    for im in coco_data["images"]:
        path = dataset_root / im["file_name"]
        pil_im = Image.open(path).convert("RGB")
        x_np = pil_to_np_640(pil_im)
        x = torch.from_numpy(x_np).to(device)
        out = model(pixel_values=x)
        logits = out.logits.float().cpu().numpy()
        boxes = out.pred_boxes.float().cpu().numpy()
        results.append(
            {
                "image": im,
                "path": path,
                "anns": anns_by_img[im["id"]],
                "logits": logits,
                "pred_boxes": boxes,
            }
        )
    return results


def eval_at_threshold(preds: list[dict], conf_thresh: float, iou_thresh: float = 0.5) -> dict[str, Any]:
    n_cls = len(CLASS_NAMES)
    # CM: rows = GT class (0..9, 10=background/FP), cols = Pred class (0..9, 10=background/FN)
    cm = np.zeros((n_cls + 1, n_cls + 1), dtype=np.int64)
    cls_stats = {i: {"tp": 0, "fp": 0, "fn": 0, "gt": 0} for i in range(n_cls)}
    type_stats = defaultdict(lambda: {"tp": 0, "fp": 0, "fn": 0, "gt": 0})
    doc_stats = defaultdict(lambda: {"tp": 0, "fp": 0, "fn": 0, "gt": 0})
    vis_stats = defaultdict(lambda: {"tp": 0, "fn": 0, "gt": 0})
    per_image = []

    tp_all = fp_all = fn_all = 0
    for rec in preds:
        im = rec["image"]
        ow, oh = im["width"], im["height"]
        anns = rec["anns"]
        gt_boxes = np.array(
            [[a["bbox"][0], a["bbox"][1], a["bbox"][0] + a["bbox"][2], a["bbox"][1] + a["bbox"][3]] for a in anns],
            dtype=np.float32,
        )
        gt_cls = np.array([a["category_id"] for a in anns], dtype=np.int64)
        gt_vis = [a.get("visibility", "readable") for a in anns]
        gt_used = np.zeros(len(anns), dtype=bool)

        pb, ps, pc = decode_predictions(rec["logits"], rec["pred_boxes"], ow, oh, conf_thresh, nms_iou=0.6)
        it = im["image_type"]
        dt = im["document_type"]

        for gi in range(len(anns)):
            cls_stats[int(gt_cls[gi])]["gt"] += 1
            type_stats[it]["gt"] += 1
            doc_stats[dt]["gt"] += 1
            vis_stats[gt_vis[gi]]["gt"] += 1

        img_tp = img_fp = 0
        tp_flags = []
        fp_boxes = []
        for pi in range(len(pb)):
            # Best same-class match first
            best_iou = 0.0
            best_g = -1
            for gi in range(len(anns)):
                if gt_used[gi] or gt_cls[gi] != pc[pi]:
                    continue
                iou = box_iou(pb[pi], gt_boxes[gi])
                if iou > best_iou:
                    best_iou = iou
                    best_g = gi
            if best_iou >= iou_thresh and best_g >= 0:
                gt_used[best_g] = True
                cm[int(gt_cls[best_g]), int(pc[pi])] += 1
                cls_stats[int(pc[pi])]["tp"] += 1
                type_stats[it]["tp"] += 1
                doc_stats[dt]["tp"] += 1
                vis_stats[gt_vis[best_g]]["tp"] += 1
                tp_all += 1
                img_tp += 1
                tp_flags.append(True)
            else:
                # Check if it matched another class (misclassification) for confusion matrix
                best_other_iou = 0.0
                best_other_g = -1
                for gi in range(len(anns)):
                    if gt_used[gi]:
                        continue
                    iou = box_iou(pb[pi], gt_boxes[gi])
                    if iou > best_other_iou:
                        best_other_iou = iou
                        best_other_g = gi
                if best_other_iou >= iou_thresh and best_other_g >= 0:
                    cm[int(gt_cls[best_other_g]), int(pc[pi])] += 1
                else:
                    cm[n_cls, int(pc[pi])] += 1  # Background FP
                cls_stats[int(pc[pi])]["fp"] += 1
                type_stats[it]["fp"] += 1
                doc_stats[dt]["fp"] += 1
                fp_all += 1
                img_fp += 1
                tp_flags.append(False)
                fp_boxes.append(pi)

        fn_indices = [gi for gi in range(len(anns)) if not gt_used[gi]]
        for gi in fn_indices:
            cm[int(gt_cls[gi]), n_cls] += 1  # Missed GT -> background column
            cls_stats[int(gt_cls[gi])]["fn"] += 1
            type_stats[it]["fn"] += 1
            doc_stats[dt]["fn"] += 1
            vis_stats[gt_vis[gi]]["fn"] += 1
            fn_all += 1

        img_fn = len(fn_indices)
        per_image.append(
            {
                "image": im,
                "path": rec["path"],
                "gt_boxes": gt_boxes,
                "gt_cls": gt_cls,
                "pred_boxes": pb,
                "pred_scores": ps,
                "pred_cls": pc,
                "tp_flags": tp_flags,
                "fn_indices": fn_indices,
                "tp": img_tp,
                "fp": img_fp,
                "fn": img_fn,
                "errors": img_fp + img_fn,
            }
        )

    prec = tp_all / max(1, tp_all + fp_all)
    rec_v = tp_all / max(1, tp_all + fn_all)
    f1 = 2 * prec * rec_v / max(1e-6, prec + rec_v)
    return {
        "conf_thresh": conf_thresh,
        "tp": tp_all,
        "fp": fp_all,
        "fn": fn_all,
        "precision": prec,
        "recall": rec_v,
        "f1": f1,
        "cm": cm,
        "cls_stats": cls_stats,
        "type_stats": dict(type_stats),
        "doc_stats": dict(doc_stats),
        "vis_stats": dict(vis_stats),
        "per_image": per_image,
    }


def compute_coco_map(preds: list[dict], coco_gt_path: Path) -> tuple[float, float, dict[str, dict[str, float]]]:
    coco_gt = COCO(str(coco_gt_path))
    coco_res = []
    for rec in preds:
        im = rec["image"]
        ow, oh = im["width"], im["height"]
        probs = sigmoid(rec["logits"][0])
        cls_ids = probs.argmax(axis=-1)
        scores = probs.max(axis=-1)
        keep = np.where(scores >= 0.01)[0]
        if len(keep) == 0:
            continue
        order = keep[np.argsort(-scores[keep])[:100]]
        boxes = cxcywh_norm_to_xyxy_px(rec["pred_boxes"][0, order], ow, oh)
        for k_i, idx in enumerate(order):
            x0, y0, x1, y1 = boxes[k_i]
            coco_res.append(
                {
                    "image_id": int(im["id"]),
                    "category_id": int(cls_ids[idx]),
                    "bbox": [float(x0), float(y0), float(x1 - x0), float(y1 - y0)],
                    "score": float(scores[idx]),
                }
            )
    buf = io.StringIO()
    with redirect_stdout(buf):
        coco_dt = coco_gt.loadRes(coco_res)
        ce = COCOeval(coco_gt, coco_dt, "bbox")
        ce.evaluate()
        ce.accumulate()
        ce.summarize()
    map50_95 = float(ce.stats[0])
    map50 = float(ce.stats[1])

    # Per-category AP@0.5 and AP@0.5:0.95 from ce.eval["precision"] [T, R, K, A, M]
    prec_arr = ce.eval["precision"]
    per_cls_ap: dict[str, dict[str, float]] = {}
    for k, name in enumerate(CLASS_NAMES):
        p50 = prec_arr[0, :, k, 0, -1]
        p_all = prec_arr[:, :, k, 0, -1]
        ap50 = float(p50[p50 > -1].mean()) if np.any(p50 > -1) else 0.0
        ap_all = float(p_all[p_all > -1].mean()) if np.any(p_all > -1) else 0.0
        per_cls_ap[name] = {"ap50": round(ap50, 4), "ap50_95": round(ap_all, 4)}
    return map50, map50_95, per_cls_ap


def plot_training_curves(metrics_csv: Path, out_path: Path, best_epoch: int) -> None:
    epochs, tr_loss, val_loss, prec, rec, map50, map95, lrs, vram = ([] for _ in range(9))
    with open(metrics_csv, "r", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            epochs.append(int(row["epoch"]))
            tr_loss.append(float(row["train_loss"]))
            val_loss.append(float(row["val_loss"]))
            prec.append(float(row["precision"]))
            rec.append(float(row["recall"]))
            map50.append(float(row["map50"]))
            map95.append(float(row["map50_95"]))
            lrs.append(float(row["lr_head"]))
            vram.append(float(row["gpu_mem_mb"]))

    fig, axes = plt.subplots(2, 2, figsize=(13, 8.5), dpi=140)
    fig.suptitle(
        f"D-FINE-Nano Training Curves — Veil Field Detector (best epoch={best_epoch}, real metrics.csv)",
        fontsize=13,
        fontweight="bold",
    )

    ax = axes[0, 0]
    ax.plot(epochs, tr_loss, label="Train loss", linewidth=2)
    ax.plot(epochs, val_loss, label="Val loss", linewidth=2)
    ax.axvline(best_epoch, color="#dc2626", linestyle="--", alpha=0.65, label=f"Best ({best_epoch})")
    ax.set_title("Loss")
    ax.set_xlabel("Epoch")
    ax.set_ylabel("Loss")
    ax.grid(alpha=0.3)
    ax.legend()

    ax = axes[0, 1]
    ax.plot(epochs, prec, label="Val Precision (@0.35)", linewidth=2)
    ax.plot(epochs, rec, label="Val Recall (@0.35)", linewidth=2)
    ax.axvline(best_epoch, color="#dc2626", linestyle="--", alpha=0.65)
    ax.set_title("Precision & Recall (IoU ≥ 0.5)")
    ax.set_xlabel("Epoch")
    ax.set_ylabel("Score")
    ax.set_ylim(0, 1.05)
    ax.grid(alpha=0.3)
    ax.legend()

    ax = axes[1, 0]
    ax.plot(epochs, map50, label="Val mAP@0.5", linewidth=2)
    ax.plot(epochs, map95, label="Val mAP@0.5:0.95", linewidth=2)
    ax.axvline(best_epoch, color="#dc2626", linestyle="--", alpha=0.65)
    ax.set_title("Validation mAP")
    ax.set_xlabel("Epoch")
    ax.set_ylabel("mAP")
    ax.set_ylim(0, 1.05)
    ax.grid(alpha=0.3)
    ax.legend()

    ax = axes[1, 1]
    ax.plot(epochs, lrs, color="#7c3aed", linewidth=2, label="Head LR")
    ax.set_title("Learning Rate Schedule")
    ax.set_xlabel("Epoch")
    ax.set_ylabel("LR", color="#7c3aed")
    ax.tick_params(axis="y", labelcolor="#7c3aed")
    ax.grid(alpha=0.3)
    ax2 = ax.twinx()
    ax2.plot(epochs, vram, color="#0f766e", linestyle=":", linewidth=1.8, label="Peak VRAM (MiB)")
    ax2.set_ylabel("Peak VRAM (MiB)", color="#0f766e")
    ax2.tick_params(axis="y", labelcolor="#0f766e")

    fig.tight_layout(rect=[0, 0, 1, 0.95])
    fig.savefig(out_path, dpi=140)
    plt.close(fig)


def plot_confusion_matrix(cm: np.ndarray, out_path: Path, conf_thresh: float) -> None:
    labels = CLASS_NAMES + ["background"]
    row_sums = cm.sum(axis=1, keepdims=True).astype(np.float32)
    cm_norm = np.divide(cm.astype(np.float32), np.maximum(row_sums, 1.0))

    fig, ax = plt.subplots(figsize=(11.5, 9.5), dpi=140)
    im = ax.imshow(cm_norm, cmap="Blues", vmin=0.0, vmax=1.0)
    ax.set_xticks(range(len(labels)))
    ax.set_yticks(range(len(labels)))
    ax.set_xticklabels(labels, rotation=40, ha="right", fontsize=9.5)
    ax.set_yticklabels(labels, fontsize=9.5)
    ax.set_xlabel("Predicted class (background = missed GT / FN)")
    ax.set_ylabel("True class (background = false positive / FP)")
    ax.set_title(
        f"Test Set Confusion Matrix (72 images, conf={conf_thresh:.2f}, IoU≥0.5) — raw count (row %)",
        fontsize=12,
        fontweight="bold",
        pad=14,
    )
    for r in range(cm.shape[0]):
        for c in range(cm.shape[1]):
            val = int(cm[r, c])
            if val == 0 and r != c:
                continue
            pct = cm_norm[r, c] * 100.0
            txt = f"{val}\n({pct:.0f}%)" if r < len(CLASS_NAMES) else f"{val}"
            color = "white" if cm_norm[r, c] > 0.55 else "#0f172a"
            ax.text(c, r, txt, ha="center", va="center", fontsize=8, color=color)

    fig.colorbar(im, ax=ax, fraction=0.042, pad=0.03, label="Row-normalized fraction")
    fig.tight_layout()
    fig.savefig(out_path, dpi=140)
    plt.close(fig)


def draw_pred_tile(item: dict, title: str) -> Image.Image:
    im = Image.open(item["path"]).convert("RGB")
    d = ImageDraw.Draw(im)
    try:
        font = ImageFont.truetype("arial.ttf", 14)
    except Exception:
        font = ImageFont.load_default()

    # Missed GT boxes in orange dashed/solid thick border
    for gi in item["fn_indices"]:
        x0, y0, x1, y1 = item["gt_boxes"][gi]
        d.rectangle([x0, y0, x1, y1], outline=(245, 158, 11), width=4)
        tag = f"MISS:{CLASS_NAMES[int(item['gt_cls'][gi])]}"
        d.rectangle([x0, max(0, y0 - 16), x0 + len(tag) * 7.5 + 6, max(16, y0)], fill=(217, 119, 6))
        d.text((x0 + 3, max(0, y0 - 15)), tag, fill=(255, 255, 255), font=font)

    # Predictions: green = TP, red = FP
    for pi in range(len(item["pred_boxes"])):
        x0, y0, x1, y1 = item["pred_boxes"][pi]
        ok = item["tp_flags"][pi]
        col = (22, 163, 74) if ok else (220, 38, 38)
        d.rectangle([x0, y0, x1, y1], outline=col, width=3)
        tag = f"{CLASS_NAMES[int(item['pred_cls'][pi])]} {item['pred_scores'][pi]:.2f}"
        if not ok:
            tag = "FP:" + tag
        d.rectangle([x0, min(im.height - 16, y1), x0 + len(tag) * 7.2 + 6, min(im.height, y1 + 16)], fill=col)
        d.text((x0 + 3, min(im.height - 15, y1 + 1)), tag, fill=(255, 255, 255), font=font)
    return im


def plot_predictions_grid(per_image: list[dict], out_path: Path, conf_thresh: float) -> list[dict]:
    sorted_by_err = sorted(per_image, key=lambda x: (-x["errors"], x["image"]["image_type"]))
    failures = [x for x in sorted_by_err if x["errors"] > 0][:8]
    # Pick 4 clean/diverse good examples
    good_pool = [x for x in per_image if x["errors"] == 0]
    preferred_types = ["clear", "tilted", "rotated", "partially_covered", "glare", "shadow"]
    good = []
    seen = set()
    for pt in preferred_types:
        for g in good_pool:
            if g["image"]["image_type"] == pt and g["image"]["file_name"] not in seen:
                good.append(g)
                seen.add(g["image"]["file_name"])
                break
        if len(good) >= 4:
            break
    if len(good) < 4:
        for g in good_pool:
            if g["image"]["file_name"] not in seen:
                good.append(g)
                seen.add(g["image"]["file_name"])
            if len(good) >= 4:
                break

    chosen = good[:4] + failures[:8]
    if len(chosen) < 12:
        used_names = {c["image"]["file_name"] for c in chosen}
        for x in sorted_by_err:
            if x["image"]["file_name"] not in used_names:
                chosen.append(x)
                used_names.add(x["image"]["file_name"])
            if len(chosen) >= 12:
                break

    cols = 4
    rows = math.ceil(len(chosen) / cols)
    tw, th, pad, hdr = 440, 315, 12, 54
    sheet = Image.new("RGB", (cols * tw + (cols + 1) * pad, hdr + rows * th + (rows + 1) * pad), (242, 245, 249))
    sd = ImageDraw.Draw(sheet)
    try:
        fh = ImageFont.truetype("arial.ttf", 20)
        fs = ImageFont.truetype("arial.ttf", 13)
    except Exception:
        fh = fs = ImageFont.load_default()
    sd.text(
        (pad, 14),
        f"Test Predictions & Failures (conf={conf_thresh:.2f}, IoU≥0.5)  |  GREEN=TP  RED=FP  ORANGE=Missed GT",
        fill=(15, 23, 42),
        font=fh,
    )
    for i, item in enumerate(chosen):
        r, c = divmod(i, cols)
        x = pad + c * (tw + pad)
        y = hdr + pad + r * (th + pad)
        im_meta = item["image"]
        cap = (
            f"{im_meta['document_type']}/{im_meta['image_type']} ({im_meta['card_id']}) | "
            f"TP={item['tp']} FP={item['fp']} FN={item['fn']}"
        )
        bim = draw_pred_tile(item, cap)
        thumb = ImageOps.contain(bim, (tw, th - 22), method=Image.Resampling.LANCZOS)
        tile = Image.new("RGB", (tw, th), (255, 255, 255))
        tile.paste(thumb, ((tw - thumb.width) // 2, (th - 22 - thumb.height) // 2))
        border_col = (22, 163, 74) if item["errors"] == 0 else (220, 38, 38)
        td = ImageDraw.Draw(tile)
        td.rectangle([0, 0, tw - 1, th - 1], outline=border_col, width=2)
        td.text((6, th - 19), cap, fill=(30, 41, 59), font=fs)
        sheet.paste(tile, (x, y))
    sheet.save(out_path, format="PNG")
    return failures


class DFineOnnxWrapper(torch.nn.Module):
    def __init__(self, model: DFineForObjectDetection):
        super().__init__()
        self.model = model

    def forward(self, pixel_values: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        out = self.model(pixel_values=pixel_values)
        return out.logits, out.pred_boxes


def export_and_verify_onnx(
    model_cpu: DFineForObjectDetection,
    onnx_path: Path,
    test_preds: list[dict],
    conf_thresh: float,
    out_log_path: Path,
) -> dict[str, Any]:
    lines = [
        "=" * 72,
        "ONNX EXPORT & PYTORCH-vs-ONNX PARITY CHECK",
        "=" * 72,
    ]
    torch.nn.Module.train(model_cpu, False)
    wrapper = DFineOnnxWrapper(model_cpu)
    torch.nn.Module.train(wrapper, False)
    dummy = torch.rand(1, 3, IMG_SIZE, IMG_SIZE, dtype=torch.float32)

    onnx_path.parent.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    torch.onnx.export(
        wrapper,
        dummy,
        str(onnx_path),
        input_names=["pixel_values"],
        output_names=["logits", "pred_boxes"],
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
    )
    export_sec = time.time() - t0
    onnx_model = onnx.load(str(onnx_path))
    onnx.checker.check_model(onnx_model)
    size_mb = onnx_path.stat().st_size / (1024 * 1024)

    lines.append(f"ONNX path         : {onnx_path}")
    lines.append(f"ONNX opset        : 17 (checker: VALID)")
    lines.append(f"Export time       : {export_sec:.2f}s")
    lines.append(f"File size         : {size_mb:.2f} MB")
    lines.append(f"Input             : pixel_values float32 [1, 3, {IMG_SIZE}, {IMG_SIZE}]")
    lines.append(f"Outputs           : logits float32 [1, 300, {len(CLASS_NAMES)}], pred_boxes float32 [1, 300, 4]")
    lines.append("")

    # Compare PyTorch CPU vs ONNX Runtime CPU on 10 diverse test images
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    by_type = {}
    for rec in test_preds:
        t = rec["image"]["image_type"]
        if t not in by_type:
            by_type[t] = rec
    sample_recs = list(by_type.values())[:9]
    if len(test_preds) > 9:
        for rec in test_preds:
            if rec not in sample_recs:
                sample_recs.append(rec)
                break

    max_logit_diff = 0.0
    max_box_diff = 0.0
    exact_matches = 0
    ious = []
    latencies_ms = []

    lines.append(f"Parity check on {len(sample_recs)} held-out test images (conf={conf_thresh:.2f}):")
    for rec in sample_recs:
        im = rec["image"]
        ow, oh = im["width"], im["height"]
        x_np = pil_to_np_640(Image.open(rec["path"]).convert("RGB"))
        with torch.no_grad():
            pt_logits, pt_boxes = wrapper(torch.from_numpy(x_np))
            pt_logits_np = pt_logits.numpy()
            pt_boxes_np = pt_boxes.numpy()

        t_inf = time.time()
        ort_logits, ort_boxes = sess.run(None, {"pixel_values": x_np})
        latencies_ms.append((time.time() - t_inf) * 1000.0)

        ld = float(np.max(np.abs(pt_logits_np - ort_logits)))
        bd = float(np.max(np.abs(pt_boxes_np - ort_boxes)))
        max_logit_diff = max(max_logit_diff, ld)
        max_box_diff = max(max_box_diff, bd)

        pb_pt, ps_pt, pc_pt = decode_predictions(pt_logits_np, pt_boxes_np, ow, oh, conf_thresh)
        pb_ox, ps_ox, pc_ox = decode_predictions(ort_logits, ort_boxes, ow, oh, conf_thresh)

        same_count = len(pc_pt) == len(pc_ox)
        same_cls = same_count and bool(np.array_equal(np.sort(pc_pt), np.sort(pc_ox)))
        if same_cls:
            exact_matches += 1
        img_ious = []
        if same_count and len(pb_pt) > 0:
            for i in range(len(pb_pt)):
                matches = [box_iou(pb_pt[i], pb_ox[j]) for j in range(len(pb_ox)) if pc_ox[j] == pc_pt[i]]
                if matches:
                    img_ious.append(max(matches))
        mean_iou = float(np.mean(img_ious)) if img_ious else 1.0
        ious.append(mean_iou)
        lines.append(
            f"  {im['card_id']} ({im['image_type']:<17}): logit_diff={ld:.2e} box_diff={bd:.2e} "
            f"n_pt={len(pc_pt):2d} n_onnx={len(pc_ox):2d} match={same_cls} mean_iou={mean_iou:.6f} "
            f"cpu_ms={latencies_ms[-1]:.1f}"
        )

    avg_ms = float(np.mean(latencies_ms))
    overall_iou = float(np.mean(ious))
    status = "PASS" if (exact_matches == len(sample_recs) and overall_iou > 0.999) else "CHECK"
    lines.append("")
    lines.append(f"Summary           : {status}")
    lines.append(f"Max |logit diff|  : {max_logit_diff:.3e}")
    lines.append(f"Max |box diff|    : {max_box_diff:.3e}")
    lines.append(f"Exact class match : {exact_matches}/{len(sample_recs)} images")
    lines.append(f"Mean matched IoU  : {overall_iou:.6f}")
    lines.append(f"Avg CPU latency   : {avg_ms:.1f} ms/image (ONNX Runtime CPUExecutionProvider)")
    lines.append("=" * 72)

    txt = "\n".join(lines)
    print(txt)
    out_log_path.write_text(txt + "\n", encoding="utf-8")
    return {
        "status": status,
        "onnx_size_mb": round(size_mb, 2),
        "opset": 17,
        "max_logit_diff": float(max_logit_diff),
        "max_box_diff": float(max_box_diff),
        "exact_class_match": f"{exact_matches}/{len(sample_recs)}",
        "mean_matched_iou": round(overall_iou, 6),
        "avg_cpu_ms": round(avg_ms, 1),
    }


def build_handoff_samples(test_eval: dict, handoff_dir: Path) -> list[dict]:
    samples_dir = handoff_dir / "test_samples"
    samples_dir.mkdir(parents=True, exist_ok=True)
    # Pick 5 diverse test images: clear aadhaar, clear pan, tilted, rotated (90/180/270), partially_covered
    picks = []
    targets = [
        ("aadhaar", "clear"),
        ("pan", "clear"),
        ("aadhaar", "tilted"),
        ("pan", "rotated"),
        ("aadhaar", "partially_covered"),
    ]
    for dt, it in targets:
        for item in test_eval["per_image"]:
            if item["image"]["document_type"] == dt and item["image"]["image_type"] == it:
                picks.append(item)
                break

    manifest = []
    preview_tiles = []
    for i, item in enumerate(picks, start=1):
        src = item["path"]
        dst_name = f"{i:02d}_{item['image']['document_type']}_{item['image']['image_type']}_{src.name}"
        shutil.copy2(src, samples_dir / dst_name)
        gt_entries = []
        for gi in range(len(item["gt_boxes"])):
            x0, y0, x1, y1 = [round(float(v), 2) for v in item["gt_boxes"][gi]]
            gt_entries.append(
                {
                    "class_id": int(item["gt_cls"][gi]),
                    "class_name": CLASS_NAMES[int(item["gt_cls"][gi])],
                    "bbox_xyxy": [x0, y0, x1, y1],
                }
            )
        manifest.append(
            {
                "file": dst_name,
                "document_type": item["image"]["document_type"],
                "image_type": item["image"]["image_type"],
                "width": item["image"]["width"],
                "height": item["image"]["height"],
                "expected_boxes": gt_entries,
            }
        )
        # Draw expected box preview tile
        im = Image.open(src).convert("RGB")
        d = ImageDraw.Draw(im)
        try:
            fnt = ImageFont.truetype("arial.ttf", 14)
        except Exception:
            fnt = ImageFont.load_default()
        for e in gt_entries:
            x0, y0, x1, y1 = e["bbox_xyxy"]
            d.rectangle([x0, y0, x1, y1], outline=(37, 99, 235), width=3)
            d.text((x0 + 3, max(0, y0 - 15)), e["class_name"], fill=(37, 99, 235), font=fnt)
        preview_tiles.append((dst_name, im))

    (samples_dir / "expected_boxes.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    # Small visual preview of the 5 handoff test samples
    tw, th, pad = 380, 270, 12
    sheet = Image.new("RGB", (5 * tw + 6 * pad, th + 2 * pad + 32), (245, 247, 250))
    sd = ImageDraw.Draw(sheet)
    try:
        fh = ImageFont.truetype("arial.ttf", 16)
        fs = ImageFont.truetype("arial.ttf", 11)
    except Exception:
        fh = fs = ImageFont.load_default()
    sd.text((pad, 8), "Handoff: 5 Test Images with Expected Ground-Truth Boxes (XYXY)", fill=(15, 23, 42), font=fh)
    for i, (cap, im) in enumerate(preview_tiles):
        x = pad + i * (tw + pad)
        thumb = ImageOps.contain(im, (tw, th - 18), method=Image.Resampling.LANCZOS)
        tile = Image.new("RGB", (tw, th), (255, 255, 255))
        tile.paste(thumb, ((tw - thumb.width) // 2, (th - 18 - thumb.height) // 2))
        ImageDraw.Draw(tile).text((4, th - 15), cap, fill=(30, 41, 59), font=fs)
        sheet.paste(tile, (x, 32 + pad))
    sheet.save(samples_dir / "expected_boxes_preview.png", format="PNG")
    return manifest


def write_model_card(
    handoff_dir: Path,
    train_summary: dict,
    conf_thresh: float,
    test_map50: float,
    test_map95: float,
    per_cls_ap: dict,
    test_eval: dict,
    onnx_stats: dict,
) -> None:
    cls_rows = []
    for i, name in enumerate(CLASS_NAMES):
        s = test_eval["cls_stats"][i]
        p = s["tp"] / max(1, s["tp"] + s["fp"])
        r = s["tp"] / max(1, s["tp"] + s["fn"])
        f1 = 2 * p * r / max(1e-6, p + r)
        ap = per_cls_ap[name]
        cls_rows.append(
            f"| {i} | `{name}` | {s['gt']} | {s['tp']} | {s['fp']} | {s['fn']} | "
            f"{p:.3f} | {r:.3f} | {f1:.3f} | {ap['ap50']:.3f} | {ap['ap50_95']:.3f} |"
        )

    type_rows = []
    for it in sorted(test_eval["type_stats"]):
        s = test_eval["type_stats"][it]
        p = s["tp"] / max(1, s["tp"] + s["fp"])
        r = s["tp"] / max(1, s["tp"] + s["fn"])
        f1 = 2 * p * r / max(1e-6, p + r)
        type_rows.append(f"| `{it}` | {s['gt']} | {s['tp']} | {s['fp']} | {s['fn']} | {p:.3f} | {r:.3f} | {f1:.3f} |")

    vis_rows = []
    for v in ("readable", "hard_to_read", "unreadable"):
        s = test_eval["vis_stats"].get(v, {"gt": 0, "tp": 0, "fn": 0})
        r = s["tp"] / max(1, s["gt"])
        vis_rows.append(f"| `{v}` | {s['gt']} | {s['tp']} | {s['fn']} | {r:.3f} |")

    # Identify worst image types / classes automatically from real metrics
    worst_types = sorted(
        test_eval["type_stats"].items(),
        key=lambda kv: (kv[1]["tp"] / max(1, kv[1]["tp"] + kv[1]["fn"])),
    )[:3]
    worst_type_bullets = "\n".join(
        f"- **`{k}`**: recall={v['tp']/max(1,v['gt']):.3f}, FP={v['fp']}, FN={v['fn']} (out of {v['gt']} GT boxes)"
        for k, v in worst_types
    )
    worst_cls = sorted(
        [(CLASS_NAMES[i], s) for i, s in test_eval["cls_stats"].items()],
        key=lambda kv: (kv[1]["tp"] / max(1, kv[1]["gt"])),
    )[:3]
    worst_cls_bullets = "\n".join(
        f"- **`{k}`**: recall={v['tp']/max(1,v['gt']):.3f}, FP={v['fp']}, FN={v['fn']}"
        for k, v in worst_cls
    )

    doc_rows = []
    for dt in ("aadhaar", "pan"):
        s = test_eval["doc_stats"].get(dt, {"gt": 0, "tp": 0, "fp": 0, "fn": 0})
        p = s["tp"] / max(1, s["tp"] + s["fp"])
        r = s["tp"] / max(1, s["tp"] + s["fn"])
        f1 = 2 * p * r / max(1e-6, p + r)
        doc_rows.append(f"| `{dt}` | {s['gt']} | {p:.3f} | {r:.3f} | {f1:.3f} |")

    md = f"""# Model Card — Veil Fictional ID Field Detector (`model.onnx`)

## Overview
- **Base model:** `{MODEL_REPO}` (D-FINE-Nano, COCO pretrained)
- **License:** **`{MODEL_LICENSE}`** (permissive; commercial-friendly for closed-source on-device apps like Veil — retain Apache-2.0 attribution/NOTICE)
- **Purpose:** Detects private field regions on fictional Aadhaar-style and PAN-style ID cards for on-device solid-box redaction in **Veil**.
- **Training data:** Synthetic fictional Veil dataset only (252 train / 36 val / 72 held-out test images). **Not yet validated on real-world ID photographs.**
- **Hardware & training:** {train_summary['gpu']}, batch size `{train_summary['batch_size_used']}`, `{train_summary['epochs_completed']}/{train_summary['max_epochs']}` epochs (early stopped: `{train_summary['early_stopped']}`), best epoch `{train_summary['best_epoch']}`, total time `{train_summary['total_time_sec']:.1f}s` (`{train_summary['total_time_sec']/60:.2f} min`), peak VRAM `{train_summary['peak_vram_mb']:.1f} MiB`.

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
- **Recommended confidence threshold:** **`{conf_thresh:.2f}`** (selected on the 36-image `val` split to maximize F1 while maintaining high recall; lower to e.g. `0.25`–`0.30` if Veil prefers aggressive privacy masking over fewer false positives).
- **Box post-processing (exact steps):**
  1. Compute `probs = 1 / (1 + exp(-logits[0]))` → shape `[300, 10]`.
  2. For each of the 300 queries: `cls_id = argmax(probs, axis=-1)`, `score = max(probs, axis=-1)`.
  3. Keep queries where `score >= {conf_thresh:.2f}`.
  4. Convert normalized `[cx, cy, w, h]` to original image pixel XYXY:
     - `x0 = clip((cx - w/2) * orig_w, 0, orig_w)`
     - `y0 = clip((cy - h/2) * orig_h, 0, orig_h)`
     - `x1 = clip((cx + w/2) * orig_w, 0, orig_w)`
     - `y1 = clip((cy + h/2) * orig_h, 0, orig_h)`
  5. *(Optional)* D-FINE is end-to-end NMS-free, so heavy NMS is unnecessary. For safety against rare duplicate boxes, this evaluation applied light class-aware NMS at **`IoU = 0.60`**.
  6. For Veil redaction, consider padding each predicted box by ~3–5% before drawing a solid mask box.

## ONNX Export & Parity Verification
- **File:** `model.onnx` (`{onnx_stats['onnx_size_mb']:.2f} MB`, opset `{onnx_stats['opset']}`, `onnx.checker` valid)
- **PyTorch vs ONNX Runtime (`CPUExecutionProvider`) on 10 held-out test images:**
  - Status: **`{onnx_stats['status']}`**
  - Max `|logit diff|`: `{onnx_stats['max_logit_diff']:.3e}`
  - Max `|box diff|`: `{onnx_stats['max_box_diff']:.3e}`
  - Exact class-set match: `{onnx_stats['exact_class_match']}` images
  - Mean matched box IoU: `{onnx_stats['mean_matched_iou']:.6f}`
  - Avg CPU latency: `{onnx_stats['avg_cpu_ms']:.1f} ms/image`

## Held-Out Test Set Results (72 images, never seen in train/val)
- **mAP@0.5:** **`{test_map50:.4f}`**
- **mAP@0.5:0.95:** **`{test_map95:.4f}`**
- **Precision (@{conf_thresh:.2f}, IoU≥0.5):** **`{test_eval['precision']:.4f}`**
- **Recall (@{conf_thresh:.2f}, IoU≥0.5):** **`{test_eval['recall']:.4f}`**
- **F1 (@{conf_thresh:.2f}, IoU≥0.5):** **`{test_eval['f1']:.4f}`**
- Totals: `TP={test_eval['tp']}`, `FP={test_eval['fp']}`, `FN={test_eval['fn']}`

### Per-Field Test Results
| ID | Field | GT | TP | FP | FN | Precision | Recall | F1 | AP@0.5 | AP@0.5:0.95 |
|---|---|---|---|---|---|---|---|---|---|---|
{chr(10).join(cls_rows)}

### Per-Document-Type Test Results
| Document Type | GT | Precision | Recall | F1 |
|---|---|---|---|---|
{chr(10).join(doc_rows)}

### Per-Distortion Test Results
| Image Type | GT | TP | FP | FN | Precision | Recall | F1 |
|---|---|---|---|---|---|---|---|
{chr(10).join(type_rows)}

### Recall by Field Visibility
| Visibility | GT | TP | FN | Recall |
|---|---|---|---|---|
{chr(10).join(vis_rows)}

## Known Failures & Limitations
Lowest-recall distortion types on test:
{worst_type_bullets}

Lowest-recall field classes on test:
{worst_cls_bullets}

Additional limitations:
- **Synthetic-only domain gap:** Trained strictly on fictional HTML/CSS-rendered Aadhaar-style and PAN-style cards with SVG avatars and procedural backgrounds. Real camera captures (wrinkled cards, complex clutter, real photos, multi-card scenes, non-standard lighting, holographic reflections, fingers/hands of diverse shapes) will require real/consented test data and further fine-tuning.
- **Axis-aligned boxes on rotated/tilted cards:** Diagonal rotations (`±10°–35°`) produce axis-aligned boxes slightly larger than the tight text polygon.
- **Extreme degradation:** Severe motion blur, dense glare washout, deep shadow, or heavy finger occlusion (`unreadable` fields) cause missed detections or lowered confidence.
- **Single-card assumption:** Dataset images contain exactly one card per frame.

## Handoff Contents
- `model.onnx` — Exported detector
- `MODEL_CARD.md` — This file
- `test_samples/` — 5 diverse test images with `expected_boxes.json` and `expected_boxes_preview.png`
"""
    (handoff_dir / "MODEL_CARD.md").write_text(md, encoding="utf-8")


def main() -> None:
    train_dir = Path(__file__).resolve().parent
    dataset_root = train_dir.parent / "dataset"
    coco_dir = train_dir / "coco"
    screenshots_dir = train_dir / "artifacts" / "screenshots"
    handoff_dir = train_dir / "artifacts" / "handoff"
    handoff_dir.mkdir(parents=True, exist_ok=True)
    screenshots_dir.mkdir(parents=True, exist_ok=True)

    train_summary = json.loads((train_dir / "train_summary.json").read_text(encoding="utf-8"))
    best_ckpt = train_dir / train_summary["best_checkpoint"]
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    print(f"Loading best checkpoint from {best_ckpt} on {device}...")
    model = DFineForObjectDetection.from_pretrained(str(best_ckpt)).to(device)
    model.set_use_kernels = lambda *a, **k: None
    torch.nn.Module.train(model, False)

    val_coco = json.loads((coco_dir / "val.json").read_text(encoding="utf-8"))
    test_coco = json.loads((coco_dir / "test.json").read_text(encoding="utf-8"))

    print("Running inference on val (36) and held-out test (72)...")
    val_preds = infer_split(model, dataset_root, val_coco, device)
    test_preds = infer_split(model, dataset_root, test_coco, device)

    # Select best confidence threshold on val split ONLY (maximize F1)
    best_th = 0.35
    best_f1 = -1.0
    print("Threshold sweep on val split:")
    for th in [0.20, 0.25, 0.30, 0.35, 0.40, 0.45, 0.50, 0.55, 0.60]:
        ev = eval_at_threshold(val_preds, th)
        print(f"  conf={th:.2f} -> P={ev['precision']:.3f} R={ev['recall']:.3f} F1={ev['f1']:.3f}")
        if ev["f1"] > best_f1:
            best_f1 = ev["f1"]
            best_th = th
    print(f"Selected threshold from val: {best_th:.2f} (val F1={best_f1:.3f})")

    # Evaluate locked threshold on strictly held-out test split
    test_map50, test_map95, per_cls_ap = compute_coco_map(test_preds, coco_dir / "test.json")
    test_eval = eval_at_threshold(test_preds, best_th)
    print(
        f"HELD-OUT TEST RESULTS: mAP@0.5={test_map50:.4f} | mAP@0.5:0.95={test_map95:.4f} | "
        f"P={test_eval['precision']:.4f} R={test_eval['recall']:.4f} F1={test_eval['f1']:.4f} "
        f"(TP={test_eval['tp']} FP={test_eval['fp']} FN={test_eval['fn']})"
    )

    # Save plots (evidence 7, 8, 9)
    plot_training_curves(train_dir / "metrics.csv", screenshots_dir / "07_training_curves.png", train_summary["best_epoch"])
    plot_confusion_matrix(test_eval["cm"], screenshots_dir / "08_confusion_matrix.png", best_th)
    failures = plot_predictions_grid(test_eval["per_image"], screenshots_dir / "09_test_predictions_and_failures.png", best_th)
    print(f"Saved plots 07, 08, 09 ({len(failures)} failing images featured in 09)")

    # Export ONNX & verify parity on CPU (evidence 10)
    model_cpu = DFineForObjectDetection.from_pretrained(str(best_ckpt)).cpu()
    model_cpu.set_use_kernels = lambda *a, **k: None
    torch.nn.Module.train(model_cpu, False)
    onnx_stats = export_and_verify_onnx(
        model_cpu,
        handoff_dir / "model.onnx",
        test_preds,
        best_th,
        screenshots_dir / "10_onnx_export_and_parity.txt",
    )

    # Build handoff samples & MODEL_CARD.md
    build_handoff_samples(test_eval, handoff_dir)
    write_model_card(
        handoff_dir, train_summary, best_th, test_map50, test_map95, per_cls_ap, test_eval, onnx_stats
    )

    # Save compact evaluation summary JSON
    eval_summary = {
        "conf_thresh": best_th,
        "test_map50": round(test_map50, 4),
        "test_map50_95": round(test_map95, 4),
        "test_precision": round(test_eval["precision"], 4),
        "test_recall": round(test_eval["recall"], 4),
        "test_f1": round(test_eval["f1"], 4),
        "tp": test_eval["tp"],
        "fp": test_eval["fp"],
        "fn": test_eval["fn"],
        "per_class_ap": per_cls_ap,
        "onnx_stats": onnx_stats,
        "test_failures_count": sum(1 for x in test_eval["per_image"] if x["errors"] > 0),
    }
    (train_dir / "eval_summary.json").write_text(json.dumps(eval_summary, indent=2), encoding="utf-8")
    print("Evaluation, ONNX export, parity check, and handoff folder complete!")


if __name__ == "__main__":
    main()
