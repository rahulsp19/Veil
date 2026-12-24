#!/usr/bin/env python3
"""Convert Veil dataset JSON labels into stratified COCO train/val/test files.

Splits the original 288 train images into:
  - train: 14 per (doc_type, image_type) = 252 images
  - val:    2 per (doc_type, image_type) =  36 images (used ONLY for early stopping & threshold tuning)
Keeps all 72 original test images strictly held out as:
  - test:   4 per (doc_type, image_type) =  72 images
"""

from __future__ import annotations

import json
import random
from collections import defaultdict
from pathlib import Path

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
NAME_TO_ID = {n: i for i, n in enumerate(CLASS_NAMES)}


def corners_to_xywh(corners: list[list[float]], img_w: int, img_h: int) -> list[float]:
    xs = [p[0] for p in corners]
    ys = [p[1] for p in corners]
    x0 = max(0.0, min(float(img_w), min(xs)))
    y0 = max(0.0, min(float(img_h), min(ys)))
    x1 = max(0.0, min(float(img_w), max(xs)))
    y1 = max(0.0, min(float(img_h), max(ys)))
    return [round(x0, 2), round(y0, 2), round(max(0.0, x1 - x0), 2), round(max(0.0, y1 - y0), 2)]


def build_coco(records: list[dict], dataset_root: Path) -> dict:
    images = []
    annotations = []
    ann_id = 1
    for img_id, rec in enumerate(records, start=1):
        w, h = rec["image_size"]["width"], rec["image_size"]["height"]
        images.append(
            {
                "id": img_id,
                "file_name": rec["file"].replace("\\", "/"),
                "width": w,
                "height": h,
                "document_type": rec["document_type"],
                "image_type": rec["image_type"],
                "layout_variant": rec["layout_variant"],
                "severity": rec["severity"],
                "card_id": rec["card_id"],
            }
        )
        for f in rec["fields"]:
            bbox = corners_to_xywh(f["corners"], w, h)
            if bbox[2] < 1.0 or bbox[3] < 1.0:
                continue
            annotations.append(
                {
                    "id": ann_id,
                    "image_id": img_id,
                    "category_id": NAME_TO_ID[f["name"]],
                    "bbox": bbox,
                    "area": round(bbox[2] * bbox[3], 2),
                    "iscrowd": 0,
                    "visibility": f["visibility"],
                    "corners": f["corners"],
                }
            )
            ann_id += 1
    categories = [{"id": i, "name": n, "supercategory": "id_field"} for i, n in enumerate(CLASS_NAMES)]
    return {"images": images, "annotations": annotations, "categories": categories}


def main() -> None:
    rng = random.Random(20261224)
    train_dir = Path(__file__).resolve().parent
    dataset_root = train_dir.parent / "dataset"
    out_dir = train_dir / "coco"
    out_dir.mkdir(parents=True, exist_ok=True)

    train_groups: dict[tuple[str, str], list[dict]] = defaultdict(list)
    test_records: list[dict] = []

    for lbl_path in sorted((dataset_root / "labels").rglob("*.json")):
        rec = json.loads(lbl_path.read_text(encoding="utf-8"))
        if rec["split"] == "train":
            train_groups[(rec["document_type"], rec["image_type"])].append(rec)
        else:
            test_records.append(rec)

    train_records: list[dict] = []
    val_records: list[dict] = []
    for key in sorted(train_groups):
        items = list(train_groups[key])
        rng.shuffle(items)
        val_records.extend(items[:2])
        train_records.extend(items[2:])

    splits = {
        "train": train_records,
        "val": val_records,
        "test": test_records,
    }
    summary = {"classes": CLASS_NAMES, "splits": {}}
    for sp, recs in splits.items():
        coco = build_coco(recs, dataset_root)
        p = out_dir / f"{sp}.json"
        p.write_text(json.dumps(coco, ensure_ascii=False), encoding="utf-8")
        summary["splits"][sp] = {
            "images": len(coco["images"]),
            "annotations": len(coco["annotations"]),
        }
        print(f"Wrote {p}: {len(coco['images'])} images, {len(coco['annotations'])} annotations")

    (out_dir / "split_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
