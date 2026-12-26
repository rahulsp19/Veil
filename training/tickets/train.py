"""Train a small local QR/barcode box detector from fictional ticket pixels."""
from __future__ import annotations

import argparse
import copy
import json
import math
import time
from pathlib import Path

import numpy as np
import onnx
import torch
from PIL import Image
from torch import nn
from torch.utils.data import DataLoader, TensorDataset

WIDTH, HEIGHT, STRIDE = 448, 288, 8
KINDS = ("qr", "barcode")
GRID_W, GRID_H = WIDTH // STRIDE, HEIGHT // STRIDE


def layer(incoming, outgoing, stride=1, dilation=1):
    return nn.Sequential(
        nn.Conv2d(incoming, outgoing, 3, stride, dilation, dilation=dilation, bias=False),
        nn.BatchNorm2d(outgoing),
        nn.SiLU(inplace=True),
    )


class TicketCodes(nn.Module):
    def __init__(self):
        super().__init__()
        self.stem = nn.Sequential(
            layer(1, 12, 2), layer(12, 20, 2), layer(20, 32, 2), layer(32, 40),
        )
        self.context = nn.Sequential(layer(40, 40, dilation=2), layer(40, 40, dilation=3), layer(40, 40))
        self.heat = nn.Conv2d(40, 2, 1)
        self.dist = nn.Conv2d(40, 8, 1)
        nn.init.constant_(self.heat.bias, -3.5)
        nn.init.constant_(self.dist.bias, -2.0)

    def forward(self, pixels):
        features = self.stem(pixels)
        features = features + self.context(features)
        return self.heat(features), self.dist(features).sigmoid() * 0.5


def expected(record):
    return {
        field["kind"]: np.array([
            min(x for x, _ in field["corners"]) / record["width"],
            min(y for _, y in field["corners"]) / record["height"],
            max(x for x, _ in field["corners"]) / record["width"],
            max(y for _, y in field["corners"]) / record["height"],
        ], dtype=np.float32)
        for field in record["private"] if field["kind"] in KINDS
    }


def load_split(root, records):
    pixels, heatmaps, distances = [], [], []
    for record in records:
        with Image.open(root / record["file"]) as source:
            image = source.convert("L").resize((WIDTH, HEIGHT), Image.Resampling.BILINEAR)
            pixels.append(np.asarray(image, dtype=np.uint8))
        heat = np.zeros((2, GRID_H, GRID_W), np.float32)
        boxes = np.zeros((8, GRID_H, GRID_W), np.float32)
        for channel, kind in enumerate(KINDS):
            box = expected(record).get(kind)
            if box is None:
                continue
            x0, y0, x1, y1 = box
            px, py = int((x0+x1)*GRID_W/2), int((y0+y1)*GRID_H/2)
            for y in range(max(0, py-1), min(GRID_H, py+2)):
                for x in range(max(0, px-1), min(GRID_W, px+2)):
                    cx, cy = (x+0.5)/GRID_W, (y+0.5)/GRID_H
                    if x0 < cx < x1 and y0 < cy < y1:
                        heat[channel, y, x] = 1
                        boxes[4*channel:4*channel+4, y, x] = [cx-x0, cy-y0, x1-cx, y1-cy]
        heatmaps.append(heat)
        distances.append(boxes)
    return TensorDataset(
        torch.from_numpy(np.stack(pixels)[:, None]),
        torch.from_numpy(np.stack(heatmaps)),
        torch.from_numpy(np.stack(distances)),
    )


def loss_for(outputs, heat, boxes):
    heat_logits, estimates = outputs
    prob = heat_logits.sigmoid()
    positive = heat == 1
    heat_loss = nn.functional.binary_cross_entropy_with_logits(heat_logits, heat, reduction="none")
    focal = torch.where(positive, (1-prob).square(), prob.square())
    count = torch.clamp(heat.sum(), min=1)
    regression = (estimates - boxes).abs() * positive.repeat_interleave(4, dim=1)
    return (heat_loss * focal).sum() / count + regression.sum() * 7 / count


def area(boxes):
    width = np.maximum(0, boxes[..., 2] - boxes[..., 0])
    height = np.maximum(0, boxes[..., 3] - boxes[..., 1])
    return width * height


def iou(a, b):
    overlap = area(np.concatenate((np.maximum(a[:2], b[:2]), np.minimum(a[2:], b[2:]))))
    return float(overlap / max(1e-10, area(a) + area(b) - overlap))


def detect(heat, dist, channel, threshold):
    score = 1 / (1 + np.exp(-np.clip(heat[channel], -25, 25)))
    results = []
    for index in np.argsort(score.ravel())[::-1][:24]:
        y, x = divmod(int(index), GRID_W)
        if score[y, x] < threshold:
            break
        cx, cy = (x+0.5)/GRID_W, (y+0.5)/GRID_H
        left, top, right, bottom = dist[channel*4:channel*4+4, y, x]
        box = np.clip([cx-left, cy-top, cx+right, cy+bottom], 0, 1)
        if any(iou(box, b) > 0.20 for b in results):
            continue
        results.append(box)
        if len(results) == 4:
            break
    return results


def evaluate(outputs, records, channel, threshold, pad, cache=None):
    covered = present = false = 0
    spill = 0.0
    kind = KINDS[channel]
    detections = cache if cache is not None else [detect(heat, boxes, channel, threshold) for heat, boxes in outputs]
    for boxes, record in zip(detections, records):
        truth = expected(record).get(kind)
        if truth is not None:
            present += 1
        found = False
        for box in boxes:
            w, h = box[2:] - box[:2]
            padded = np.clip(box + [-w*pad, -h*pad, w*pad, h*pad], 0, 1)
            if truth is None or iou(padded, truth) < 0.2:
                false += 1
                spill += float(area(padded))
                continue
            exact = np.concatenate((np.maximum(padded[:2], truth[:2]), np.minimum(padded[2:], truth[2:])))
            spill += float(area(padded) - area(exact))
            found |= bool(np.all(padded[:2] <= truth[:2]) and np.all(padded[2:] >= truth[2:]))
        covered += int(found)
    return {"full": covered, "count": present, "extra": false, "outside_fraction": round(spill/len(records), 6)}


def output_maps(model, loader, device):
    results = []
    with torch.inference_mode():
        for pixels, _, _ in loader:
            heat, boxes = model(pixels.to(device).float() / 255)
            results.extend(zip(heat.cpu().numpy(), boxes.cpu().numpy()))
    return results


def select_profile(outputs, records, channel):
    choices = []
    for threshold in [0.30, 0.40, 0.50, 0.60, 0.70, 0.80]:
        cache = [detect(heat, dist, channel, threshold) for heat, dist in outputs]
        for pad in [0.06, 0.10, 0.15, 0.20, 0.25, 0.30]:
            metrics = evaluate(outputs, records, channel, threshold, pad, cache)
            score = (-metrics["full"], metrics["extra"], metrics["outside_fraction"])
            choices.append((score, {"threshold": threshold, "padding": pad, "validation": metrics}))
    return min(choices, key=lambda choice: choice[0])[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("dataset", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--epochs", type=int, default=22)
    parser.add_argument("--batch", type=int, default=16)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(901)
    np.random.seed(901)
    torch.set_num_threads(4)
    torch.backends.cudnn.benchmark = False
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    records = json.loads((args.dataset / "tickets.json").read_text(encoding="utf-8"))
    splits = {split: [r for r in records if r["split"] == split] for split in ("train", "validation", "test")}
    loaders = {split: DataLoader(load_split(args.dataset, rows), batch_size=args.batch, shuffle=split == "train")
               for split, rows in splits.items()}
    assert not set((r["type"], r["layout"]) for r in splits["train"]) & set((r["type"], r["layout"]) for r in splits["test"])
    print(f"Training {len(splits['train'])} fictional tickets on {device}", flush=True)
    net = TicketCodes().to(device)
    optimizer = torch.optim.AdamW(net.parameters(), lr=0.002, weight_decay=0.0002)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, args.epochs, eta_min=0.00015)
    history, best, rank = [], None, None
    start = time.monotonic()
    for epoch in range(1, args.epochs+1):
        net.train()
        losses = []
        for pixels, heat, boxes in loaders["train"]:
            optimizer.zero_grad(set_to_none=True)
            outputs = net(pixels.to(device).float() / 255)
            loss = loss_for(outputs, heat.to(device), boxes.to(device))
            loss.backward()
            optimizer.step()
            losses.append(float(loss.detach()))
        schedule.step()
        net.eval()
        outputs = output_maps(net, loaders["validation"], device)
        metrics = [evaluate(outputs, splits["validation"], c, 0.45, 0.16) for c in range(2)]
        entry = {"epoch": epoch, "loss": round(sum(losses)/len(losses), 5), "validation": metrics}
        history.append(entry)
        candidate = (-sum(x["full"] for x in metrics), sum(x["extra"] for x in metrics),
                     sum(x["outside_fraction"] for x in metrics), entry["loss"])
        if rank is None or candidate < rank:
            best, rank = copy.deepcopy(net.state_dict()), candidate
            torch.save(best, args.output / "ticket-codes.pt")
        (args.output / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")
        print(f"epoch {epoch:02d} loss={entry['loss']:.3f} full={sum(x['full'] for x in metrics)}/{sum(x['count'] for x in metrics)} extras={sum(x['extra'] for x in metrics)} elapsed={time.monotonic()-start:.1f}s", flush=True)
    net.load_state_dict(best)
    net.eval()
    val_output = output_maps(net, loaders["validation"], device)
    test_output = output_maps(net, loaders["test"], device)
    profiles = {kind: select_profile(val_output, splits["validation"], index) for index, kind in enumerate(KINDS)}
    for index, kind in enumerate(KINDS):
        profile = profiles[kind]
        profile["test"] = evaluate(test_output, splits["test"], index, profile["threshold"], profile["padding"])
    model_file = args.output / "ticket-codes.onnx"
    cpu = net.cpu()
    example = torch.rand(1, 1, HEIGHT, WIDTH)
    torch.onnx.export(cpu, example, model_file, opset_version=17, dynamo=False,
                      input_names=["pixels"], output_names=["heat", "distances"])
    onnx.checker.check_model(model_file)
    import onnxruntime as ort
    runtime = ort.InferenceSession(str(model_file), providers=["CPUExecutionProvider"])
    exported = runtime.run(None, {"pixels": example.numpy()})
    with torch.inference_mode():
        parity = max(float(np.abs(a - b.numpy()).max()) for a, b in zip(exported, cpu(example)))
    assert parity < 0.001, f"ONNX parity regression: {parity}"
    summary = {
        "counts": {name: len(rows) for name, rows in splits.items()},
        "epochs": len(history), "device": str(device),
        "seconds": round(time.monotonic()-start, 2),
        "onnxBytes": model_file.stat().st_size, "onnxMaxAbsDelta": parity,
        "profiles": profiles,
    }
    (args.output / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary), flush=True)


if __name__ == "__main__":
    main()
