#!/usr/bin/env python3
"""Train D-FINE-Nano (ustc-community/dfine-nano-coco, Apache-2.0) on Veil dataset.

Specs:
- Input size: 640x640 RGB float32 scaled to [0, 1] (no mean/std shift)
- Pretrained: ustc-community/dfine-nano-coco (COCO, Apache-2.0)
- Batch size: 8 with automatic fallback to 4 on CUDA OOM
- Max epochs: 100 with early stopping (patience=15 on val mAP@0.5:0.95)
- Mixed precision FP16 on CUDA (RTX 3050 4 GB VRAM)
- Logs written to training/train.log and training/metrics.csv
"""

from __future__ import annotations

import argparse
import csv
import gc
import io
import json
import math
import os
import random
import sys
import time
import platform
from contextlib import redirect_stdout
from pathlib import Path
from typing import Any

# Prevent transformers 5.x from calling Hugging Face Hub for optional `kernels` on every train()/eval()
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"
platform.libc_ver = lambda *args, **kwargs: ("", "")

import numpy as np
import torch
from PIL import Image, ImageEnhance
from pycocotools.coco import COCO
from pycocotools.cocoeval import COCOeval
from torch.utils.data import DataLoader, Dataset
from transformers import AutoImageProcessor, DFineForObjectDetection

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
ID2LABEL = {i: n for i, n in enumerate(CLASS_NAMES)}
LABEL2ID = {n: i for i, n in enumerate(CLASS_NAMES)}


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def pil_to_tensor_640(img: Image.Image) -> torch.Tensor:
    """Resize RGB image to 640x640 and scale to float32 [0, 1] CHW."""
    resized = img.convert("RGB").resize((IMG_SIZE, IMG_SIZE), resample=Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    return torch.from_numpy(arr).permute(2, 0, 1).contiguous()


def xywh_to_cxcywh_norm(bbox_xywh: list[float], w: int, h: int) -> list[float]:
    x, y, bw, bh = bbox_xywh
    cx = (x + bw * 0.5) / float(w)
    cy = (y + bh * 0.5) / float(h)
    nw = bw / float(w)
    nh = bh / float(h)
    return [
        max(0.0, min(1.0, cx)),
        max(0.0, min(1.0, cy)),
        max(1e-4, min(1.0, nw)),
        max(1e-4, min(1.0, nh)),
    ]


class VeilCocoDataset(Dataset):
    def __init__(self, dataset_root: Path, ann_file: Path, augment: bool = False):
        self.root = dataset_root
        self.augment = augment
        data = json.loads(ann_file.read_text(encoding="utf-8"))
        self.images = data["images"]
        self.anns_by_img: dict[int, list[dict]] = {im["id"]: [] for im in self.images}
        for ann in data["annotations"]:
            self.anns_by_img[ann["image_id"]].append(ann)
        # Pre-decode and resize to 640x640 once in RAM (~300 MB total) for fast GPU throughput
        self._cache: list[Image.Image] = [
            Image.open(self.root / im["file_name"]).convert("RGB").resize(
                (IMG_SIZE, IMG_SIZE), resample=Image.Resampling.BILINEAR
            )
            for im in self.images
        ]

    def __len__(self) -> int:
        return len(self.images)

    def __getitem__(self, idx: int) -> tuple[torch.Tensor, dict[str, Any]]:
        im_info = self.images[idx]
        img = self._cache[idx]
        w, h = im_info["width"], im_info["height"]

        if self.augment:
            # Mild photometric augmentation only (dataset already covers 9 geometric/photo distortions)
            if random.random() < 0.5:
                img = ImageEnhance.Brightness(img).enhance(random.uniform(0.85, 1.15))
            if random.random() < 0.5:
                img = ImageEnhance.Contrast(img).enhance(random.uniform(0.85, 1.15))
            if random.random() < 0.4:
                img = ImageEnhance.Color(img).enhance(random.uniform(0.85, 1.15))

        arr = np.asarray(img, dtype=np.float32) / 255.0
        pixel_values = torch.from_numpy(arr).permute(2, 0, 1).contiguous()
        anns = self.anns_by_img[im_info["id"]]
        class_labels = torch.tensor([a["category_id"] for a in anns], dtype=torch.long)
        boxes = torch.tensor(
            [xywh_to_cxcywh_norm(a["bbox"], w, h) for a in anns],
            dtype=torch.float32,
        )
        return pixel_values, {
            "class_labels": class_labels,
            "boxes": boxes,
            "image_id": im_info["id"],
            "orig_size": (h, w),
        }


def collate_fn(batch: list[tuple[torch.Tensor, dict[str, Any]]]):
    pixel_values = torch.stack([b[0] for b in batch], dim=0)
    labels = [{"class_labels": b[1]["class_labels"], "boxes": b[1]["boxes"]} for b in batch]
    meta = [{"image_id": b[1]["image_id"], "orig_size": b[1]["orig_size"]} for b in batch]
    return pixel_values, labels, meta


@torch.no_grad()
def evaluate_coco(
    model: DFineForObjectDetection,
    loader: DataLoader,
    coco_gt: COCO,
    device: torch.device,
    score_thresh: float = 0.35,
) -> dict[str, float]:
    torch.nn.Module.train(model, False)
    total_val_loss = 0.0
    n_batches = 0
    coco_results: list[dict[str, Any]] = []

    # Track P/R at score_thresh (IoU >= 0.5 greedy match)
    tp = 0
    fp = 0
    fn = 0

    for pixel_values, labels, meta in loader:
        pixel_values = pixel_values.to(device, non_blocking=True)
        labels_dev = [{k: v.to(device, non_blocking=True) for k, v in lbl.items()} for lbl in labels]
        with torch.amp.autocast("cuda", dtype=torch.float16, enabled=(device.type == "cuda")):
            outputs = model(pixel_values=pixel_values, labels=labels_dev)
        total_val_loss += float(outputs.loss.detach().item())
        n_batches += 1

        logits = outputs.logits.float().cpu()  # [B, Q, C]
        pred_boxes = outputs.pred_boxes.float().cpu()  # [B, Q, 4] cxcywh norm
        probs = torch.sigmoid(logits)

        for b_idx, m in enumerate(meta):
            img_id = m["image_id"]
            oh, ow = m["orig_size"]
            p = probs[b_idx]  # [Q, C]
            bx = pred_boxes[b_idx]  # [Q, 4]
            scores, cls_ids = p.max(dim=-1)

            # Convert cxcywh norm -> xyxy orig pixels
            cx = bx[:, 0] * ow
            cy = bx[:, 1] * oh
            bw = bx[:, 2] * ow
            bh = bx[:, 3] * oh
            x0 = (cx - bw * 0.5).clamp(0, ow)
            y0 = (cy - bh * 0.5).clamp(0, oh)
            x1 = (cx + bw * 0.5).clamp(0, ow)
            y1 = (cy + bh * 0.5).clamp(0, oh)

            # Keep top 100 predictions for COCOeval (scores >= 0.01)
            keep = scores >= 0.01
            k_scores = scores[keep].numpy()
            k_cls = cls_ids[keep].numpy()
            kx0 = x0[keep].numpy()
            ky0 = y0[keep].numpy()
            kw = (x1[keep] - x0[keep]).numpy()
            kh = (y1[keep] - y0[keep]).numpy()

            order = np.argsort(-k_scores)[:100]
            for j in order:
                coco_results.append(
                    {
                        "image_id": int(img_id),
                        "category_id": int(k_cls[j]),
                        "bbox": [float(kx0[j]), float(ky0[j]), float(kw[j]), float(kh[j])],
                        "score": float(k_scores[j]),
                    }
                )

            # Compute P/R at fixed score_thresh & IoU >= 0.5
            gt_ids = coco_gt.getAnnIds(imgIds=[img_id])
            gt_anns = coco_gt.loadAnns(gt_ids)
            gt_boxes = np.array(
                [[a["bbox"][0], a["bbox"][1], a["bbox"][0] + a["bbox"][2], a["bbox"][1] + a["bbox"][3]] for a in gt_anns],
                dtype=np.float32,
            )
            gt_cls = np.array([a["category_id"] for a in gt_anns], dtype=np.int64)
            gt_used = np.zeros(len(gt_anns), dtype=bool)

            p_keep = np.where(k_scores >= score_thresh)[0]
            p_order = p_keep[np.argsort(-k_scores[p_keep])]
            for j in p_order:
                pb = np.array([kx0[j], ky0[j], kx0[j] + kw[j], ky0[j] + kh[j]], dtype=np.float32)
                best_iou = 0.0
                best_g = -1
                for gi in range(len(gt_anns)):
                    if gt_used[gi] or gt_cls[gi] != k_cls[j]:
                        continue
                    gb = gt_boxes[gi]
                    ix0 = max(pb[0], gb[0]); iy0 = max(pb[1], gb[1])
                    ix1 = min(pb[2], gb[2]); iy1 = min(pb[3], gb[3])
                    inter = max(0.0, ix1 - ix0) * max(0.0, iy1 - iy0)
                    area_p = max(0.0, pb[2] - pb[0]) * max(0.0, pb[3] - pb[1])
                    area_g = max(0.0, gb[2] - gb[0]) * max(0.0, gb[3] - gb[1])
                    iou = inter / (area_p + area_g - inter + 1e-6)
                    if iou > best_iou:
                        best_iou = iou
                        best_g = gi
                if best_iou >= 0.5 and best_g >= 0:
                    gt_used[best_g] = True
                    tp += 1
                else:
                    fp += 1
            fn += int((~gt_used).sum())

    map50_95 = 0.0
    map50 = 0.0
    if coco_results:
        buf = io.StringIO()
        with redirect_stdout(buf):
            coco_dt = coco_gt.loadRes(coco_results)
            ce = COCOeval(coco_gt, coco_dt, "bbox")
            ce.evaluate()
            ce.accumulate()
            ce.summarize()
        map50_95 = float(ce.stats[0])
        map50 = float(ce.stats[1])

    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = 2 * prec * rec / max(1e-6, prec + rec)
    return {
        "val_loss": total_val_loss / max(1, n_batches),
        "precision": prec,
        "recall": rec,
        "f1": f1,
        "map50": map50,
        "map50_95": map50_95,
    }


def build_optimizer(model: DFineForObjectDetection, lr_backbone: float, lr_head: float, wd: float):
    backbone_params = []
    other_params = []
    for name, p in model.named_parameters():
        if not p.requires_grad:
            continue
        if "backbone" in name:
            backbone_params.append(p)
        else:
            other_params.append(p)
    return torch.optim.AdamW(
        [
            {"params": backbone_params, "lr": lr_backbone},
            {"params": other_params, "lr": lr_head},
        ],
        weight_decay=wd,
    )


def train_once(args, batch_size: int, out_dir: Path, screenshots_dir: Path, log_fh) -> dict[str, Any]:
    set_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    def log(msg: str) -> None:
        print(msg, flush=True)
        log_fh.write(msg + "\n")
        log_fh.flush()

    train_ds = VeilCocoDataset(args.dataset_root, args.coco_dir / "train.json", augment=True)
    val_ds = VeilCocoDataset(args.dataset_root, args.coco_dir / "val.json", augment=False)
    coco_val_gt = COCO(str(args.coco_dir / "val.json"))

    train_loader = DataLoader(
        train_ds, batch_size=batch_size, shuffle=True, num_workers=0,
        collate_fn=collate_fn, pin_memory=(device.type == "cuda"),
    )
    val_loader = DataLoader(
        val_ds, batch_size=batch_size, shuffle=False, num_workers=0,
        collate_fn=collate_fn, pin_memory=(device.type == "cuda"),
    )

    model = DFineForObjectDetection.from_pretrained(
        MODEL_REPO,
        num_labels=len(CLASS_NAMES),
        id2label=ID2LABEL,
        label2id=LABEL2ID,
        ignore_mismatched_sizes=True,
    )
    # Disable transformers 5.x dynamic hub-kernel swapping cleanly
    model.set_use_kernels = lambda *a, **k: None
    model.to(device)
    if device.type == "cuda":
        torch.backends.cudnn.benchmark = True

    total_params = sum(p.numel() for p in model.parameters())
    gpu_name = torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU"
    vram_gb = (
        round(torch.cuda.get_device_properties(0).total_memory / 1024**3, 2)
        if device.type == "cuda"
        else 0.0
    )

    # Save exact processor config metadata
    proc_info = AutoImageProcessor.from_pretrained(MODEL_REPO)
    start_lines = [
        "=" * 72,
        "VEIL FIELD DETECTOR TRAINING — START",
        "=" * 72,
        f"Timestamp      : {time.strftime('%Y-%m-%d %H:%M:%S')}",
        f"Model          : {MODEL_REPO} (D-FINE-Nano, COCO pretrained)",
        f"License        : {MODEL_LICENSE} (permissive, commercial-friendly)",
        f"Parameters     : {total_params:,} ({total_params / 1e6:.2f}M)",
        f"Classes ({len(CLASS_NAMES)})   : {CLASS_NAMES}",
        f"Input size     : {IMG_SIZE}x{IMG_SIZE} (rescale=1/255, mean={getattr(proc_info, 'image_mean', None)}, std={getattr(proc_info, 'image_std', None)}, do_normalize={getattr(proc_info, 'do_normalize', None)})",
        f"GPU            : {gpu_name} ({vram_gb} GB VRAM)",
        f"PyTorch / CUDA : {torch.__version__} / {torch.version.cuda}",
        f"Batch size     : {batch_size} (target 8, fallback 4)",
        f"Max epochs     : {args.epochs} (early stopping patience={args.patience} on val mAP@0.5:0.95)",
        f"Train / Val    : {len(train_ds)} / {len(val_ds)} images (72 test images strictly held out)",
        f"AMP            : float16 ({device.type == 'cuda'})",
        f"LR             : backbone={args.lr_backbone}, head={args.lr_head}, wd={args.weight_decay}",
        "=" * 72,
    ]
    start_txt = "\n".join(start_lines)
    log(start_txt)
    (screenshots_dir / "04_train_start_output.txt").write_text(start_txt + "\n", encoding="utf-8")

    optimizer = build_optimizer(model, args.lr_backbone, args.lr_head, args.weight_decay)
    warmup_epochs = 4
    def lr_lambda(epoch: int) -> float:
        if epoch < warmup_epochs:
            return float(epoch + 1) / float(warmup_epochs)
        progress = float(epoch - warmup_epochs) / float(max(1, args.epochs - warmup_epochs))
        return max(0.05, 0.5 * (1.0 + math.cos(math.pi * progress)))

    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda)
    scaler = torch.amp.GradScaler("cuda", enabled=(device.type == "cuda"))

    metrics_path = out_dir / "metrics.csv"
    fieldnames = [
        "epoch", "train_loss", "val_loss", "precision", "recall", "f1",
        "map50", "map50_95", "lr_head", "epoch_sec", "gpu_mem_mb",
    ]
    rows: list[dict[str, Any]] = []
    best_map = -1.0
    best_epoch = 0
    best_metrics: dict[str, float] = {}
    epochs_no_improve = 0
    t_start = time.time()
    midway_saved = False
    best_dir = out_dir / "best_model"

    with open(metrics_path, "w", newline="", encoding="utf-8") as cfh:
        writer = csv.DictWriter(cfh, fieldnames=fieldnames)
        writer.writeheader()

        for epoch in range(1, args.epochs + 1):
            ep_t0 = time.time()
            torch.nn.Module.train(model, True)
            running_loss = 0.0
            n_steps = 0

            for pixel_values, labels, _ in train_loader:
                pixel_values = pixel_values.to(device, non_blocking=True)
                labels_dev = [{k: v.to(device, non_blocking=True) for k, v in lbl.items()} for lbl in labels]
                optimizer.zero_grad(set_to_none=True)
                with torch.amp.autocast("cuda", dtype=torch.float16, enabled=(device.type == "cuda")):
                    outputs = model(pixel_values=pixel_values, labels=labels_dev)
                    loss = outputs.loss
                if not torch.isfinite(loss):
                    continue
                scaler.scale(loss).backward()
                scaler.unscale_(optimizer)
                torch.nn.utils.clip_grad_norm_(model.parameters(), 0.1)
                scaler.step(optimizer)
                scaler.update()
                running_loss += float(loss.detach().item())
                n_steps += 1

            scheduler.step()
            train_loss = running_loss / max(1, n_steps)
            val_metrics = evaluate_coco(model, val_loader, coco_val_gt, device, score_thresh=0.35)
            ep_sec = time.time() - ep_t0
            gpu_mem_mb = (
                round(torch.cuda.max_memory_allocated() / 1024**2, 1)
                if device.type == "cuda"
                else 0.0
            )
            lr_head = optimizer.param_groups[1]["lr"]

            row = {
                "epoch": epoch,
                "train_loss": round(train_loss, 4),
                "val_loss": round(val_metrics["val_loss"], 4),
                "precision": round(val_metrics["precision"], 4),
                "recall": round(val_metrics["recall"], 4),
                "f1": round(val_metrics["f1"], 4),
                "map50": round(val_metrics["map50"], 4),
                "map50_95": round(val_metrics["map50_95"], 4),
                "lr_head": round(lr_head, 6),
                "epoch_sec": round(ep_sec, 2),
                "gpu_mem_mb": gpu_mem_mb,
            }
            rows.append(row)
            writer.writerow(row)
            cfh.flush()

            improved = val_metrics["map50_95"] > best_map + 1e-4
            marker = ""
            if improved:
                best_map = val_metrics["map50_95"]
                best_epoch = epoch
                best_metrics = dict(val_metrics, train_loss=train_loss)
                epochs_no_improve = 0
                best_dir.mkdir(parents=True, exist_ok=True)
                model.save_pretrained(best_dir)
                marker = "  *BEST*"
            else:
                epochs_no_improve += 1

            line = (
                f"Epoch {epoch:03d}/{args.epochs} | "
                f"tr_loss={train_loss:.4f} val_loss={val_metrics['val_loss']:.4f} | "
                f"P={val_metrics['precision']:.3f} R={val_metrics['recall']:.3f} | "
                f"mAP50={val_metrics['map50']:.3f} mAP50-95={val_metrics['map50_95']:.3f} | "
                f"lr={lr_head:.2e} {ep_sec:.1f}s peakVRAM={gpu_mem_mb:.0f}MB{marker}"
            )
            log(line)

            # Capture midway snapshot around ~half of expected schedule or epoch 25
            if (not midway_saved) and epoch == min(max(12, args.epochs // 3), 30):
                midway_saved = True
                mid_txt = "\n".join(
                    [
                        "=" * 72,
                        f"VEIL FIELD DETECTOR TRAINING — MIDWAY SNAPSHOT (Epoch {epoch})",
                        "=" * 72,
                        f"Elapsed so far : {time.time() - t_start:.1f}s",
                        f"Best so far    : epoch {best_epoch} (val mAP@0.5:0.95={best_map:.4f})",
                        f"Latest GPU mem : {gpu_mem_mb:.1f} MiB peak allocated",
                        "Recent epochs:",
                    ]
                    + [
                        f"  Ep {r['epoch']:03d}: tr={r['train_loss']:.4f} val={r['val_loss']:.4f} "
                        f"P={r['precision']:.3f} R={r['recall']:.3f} mAP50={r['map50']:.3f} mAP50-95={r['map50_95']:.3f}"
                        for r in rows[-10:]
                    ]
                    + ["=" * 72]
                )
                (screenshots_dir / "05_train_midway_output.txt").write_text(mid_txt + "\n", encoding="utf-8")

            if epochs_no_improve >= args.patience:
                log(f"Early stopping triggered at epoch {epoch} (no val mAP@0.5:0.95 gain for {args.patience} epochs).")
                break

    total_sec = time.time() - t_start
    # If stopped early before epoch 30, save actual midpoint epoch snapshot from real rows
    if not midway_saved and rows:
        mid_idx = len(rows) // 2
        mid_slice = rows[max(0, mid_idx - 4) : mid_idx + 1]
        mid_txt = "\n".join(
            [
                "=" * 72,
                f"VEIL FIELD DETECTOR TRAINING — MIDWAY SNAPSHOT (Epoch {rows[mid_idx]['epoch']} of {len(rows)})",
                "=" * 72,
                f"Midpoint epoch : {rows[mid_idx]['epoch']} / {len(rows)} completed",
                "Epochs around midpoint:",
            ]
            + [
                f"  Ep {r['epoch']:03d}: tr={r['train_loss']:.4f} val={r['val_loss']:.4f} "
                f"P={r['precision']:.3f} R={r['recall']:.3f} mAP50={r['map50']:.3f} mAP50-95={r['map50_95']:.3f}"
                for r in mid_slice
            ]
            + ["=" * 72]
        )
        (screenshots_dir / "05_train_midway_output.txt").write_text(mid_txt + "\n", encoding="utf-8")

    # Save concise final summary
    end_lines = [
        "=" * 72,
        "VEIL FIELD DETECTOR TRAINING — COMPLETE",
        "=" * 72,
        f"Timestamp          : {time.strftime('%Y-%m-%d %H:%M:%S')}",
        f"Model / License    : {MODEL_REPO} / {MODEL_LICENSE}",
        f"GPU / Batch size   : {gpu_name} / batch={batch_size}",
        f"Epochs completed   : {len(rows)} / {args.epochs} (stopped early: {epochs_no_improve >= args.patience})",
        f"Best epoch         : {best_epoch}",
        f"Best val loss      : {best_metrics.get('val_loss', 0.0):.4f}",
        f"Best val Precision : {best_metrics.get('precision', 0.0):.4f} (@0.35 conf, IoU>=0.5)",
        f"Best val Recall    : {best_metrics.get('recall', 0.0):.4f} (@0.35 conf, IoU>=0.5)",
        f"Best val mAP@0.5   : {best_metrics.get('map50', 0.0):.4f}",
        f"Best val mAP50-95  : {best_metrics.get('map50_95', 0.0):.4f}",
        f"Peak VRAM allocated: {max((r['gpu_mem_mb'] for r in rows), default=0.0):.1f} MiB",
        f"Total training time: {total_sec:.1f}s ({total_sec / 60.0:.2f} min)",
        f"Best checkpoint    : {best_dir}",
        "=" * 72,
    ]
    end_txt = "\n".join(end_lines)
    log(end_txt)
    (screenshots_dir / "06_train_end_output.txt").write_text(end_txt + "\n", encoding="utf-8")

    summary = {
        "model_repo": MODEL_REPO,
        "license": MODEL_LICENSE,
        "class_names": CLASS_NAMES,
        "img_size": IMG_SIZE,
        "gpu": gpu_name,
        "batch_size_used": batch_size,
        "epochs_completed": len(rows),
        "max_epochs": args.epochs,
        "early_stopped": epochs_no_improve >= args.patience,
        "best_epoch": best_epoch,
        "best_val_metrics": {k: round(float(v), 5) for k, v in best_metrics.items()},
        "peak_vram_mb": max((r["gpu_mem_mb"] for r in rows), default=0.0),
        "total_time_sec": round(total_sec, 2),
        "best_checkpoint": best_dir.name,
    }
    (out_dir / "train_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def main() -> None:
    train_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset-root", type=Path, default=train_dir.parent / "dataset")
    parser.add_argument("--coco-dir", type=Path, default=train_dir / "coco")
    parser.add_argument("--out-dir", type=Path, default=train_dir)
    parser.add_argument("--screenshots-dir", type=Path, default=train_dir / "artifacts" / "screenshots")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--patience", type=int, default=15)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--lr-backbone", type=float, default=1e-4)
    parser.add_argument("--lr-head", type=float, default=2e-4)
    parser.add_argument("--weight-decay", type=float, default=1e-4)
    parser.add_argument("--seed", type=int, default=20261224)
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    args.screenshots_dir.mkdir(parents=True, exist_ok=True)
    log_path = args.out_dir / "train.log"

    with open(log_path, "w", encoding="utf-8") as log_fh:
        for bs in (args.batch_size, 4):
            try:
                train_once(args, bs, args.out_dir, args.screenshots_dir, log_fh)
                return
            except torch.cuda.OutOfMemoryError as exc:
                msg = f"[OOM] CUDA out of memory with batch_size={bs}: {exc}"
                print(msg, flush=True)
                log_fh.write(msg + "\n")
                log_fh.flush()
                gc.collect()
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
                if bs == 4:
                    raise
                log_fh.write("Retrying training with fallback batch_size=4...\n")
                log_fh.flush()


if __name__ == "__main__":
    main()
