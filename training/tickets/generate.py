"""Render fictional tickets, with private and public boxes in image coordinates."""
from __future__ import annotations

import argparse
import io
import json
import math
import random
import subprocess
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

TYPES = ("train", "boarding", "event")
SPLITS = {"train": range(4), "validation": [4], "development": [5, 6], "test": [7, 8]}
PALETTES = [
    ("#172d43", "#f6fafb", "#122a36", "#326f78"),
    ("#28264b", "#faf6fd", "#211b37", "#7950a1"),
    ("#412834", "#fdf7f4", "#361e27", "#aa5449"),
    ("#194942", "#f4fbf4", "#15362e", "#3a7b56"),
    ("#303643", "#f7f8fb", "#242b36", "#5773ac"),
    ("#513821", "#fffbf1", "#3f2818", "#976939"),
]
LAYOUTS = [
    # size, column count, stacked labels, code placement, cell order
    (1120, 690, 2, True, "right", (0, 1, 2, 3, 4, 5, 6, 7)),
    (960, 1060, 2, True, "bottom", (4, 5, 0, 1, 6, 7, 2, 3)),
    (1260, 720, 2, True, "left", (1, 4, 2, 0, 3, 6, 5, 7)),
    (1040, 860, 2, True, "bottom", (6, 7, 4, 5, 0, 2, 1, 3)),
    (1160, 840, 2, True, "right", (4, 1, 0, 6, 7, 5, 3, 2)),
    (1300, 760, 2, False, "left", (1, 6, 0, 4, 2, 7, 3, 5)),
    (840, 1110, 2, True, "bottom", (5, 0, 7, 3, 6, 1, 4, 2)),
    (1180, 855, 2, True, "bottom", (3, 4, 6, 1, 2, 0, 5, 7)),
    (1050, 970, 2, False, "right", (4, 0, 5, 2, 1, 7, 3, 6)),
]
HEADERS = {
    "train": ("MERIDIAN RAIL / TRAIN TICKET", "NORTHLINE / RAIL E-TICKET",
              "GATEWAY RAIL / ELECTRONIC RESERVATION", "CANOPY RAIL / TRAIN TICKET",
              "LIMELINE / TRAIN RESERVATION", "BLUEWAY RAIL / RAIL TICKET",
              "CRESCENT RAIL / TRAIN E-TICKET", "FAR COAST RAIL / TRAIN RESERVATION",
              "VALLEY LINE / TRAIN TICKET"),
    "boarding": ("LATTICE AIR / BOARDING PASS", "KITEWING / BOARDING CARD",
                 "VIOLET AIR / FLIGHT BOARDING PASS", "HORIZON / BOARDING PASS",
                 "WINDWARD / BOARDING PASS", "SKYBRIDGE AIR / BOARDING PASS",
                 "MORNING ARC / BOARDING CARD", "COBALT AIR / BOARDING CARD",
                 "CHANNEL AIR / FLIGHT BOARDING PASS"),
    "event": ("LANTERN FIELD / EVENT TICKET", "OPEN GROVE / ADMIT ONE",
              "PINE ROOM / EVENT PASS", "MONSOON STAGE / EVENT TICKET",
              "LATTICE HALL / CONCERT TICKET", "ECHO FORUM / EVENT ADMISSION",
              "GARDEN SESSIONS / ADMIT ONE", "SILVER PAVILION / EVENT TICKET",
              "MAPLE GALLERY / CONCERT TICKET"),
}
PRIVATE = ("name", "reference", "email", "phone")
DIGITS = "0123456789"
CODE39 = {
    "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn",
    "4": "nnnwwnnnw", "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw",
    "8": "wnnwnnwnn", "9": "nnwwnnwnn", "*": "nwnnwnwnn",
}


def qr_modules(number: int) -> list[dict]:
    frontend = Path(__file__).resolve().parents[2] / "frontend"
    source = """
import QRCode from 'qrcode';
const count = Number(process.argv[1]);
const codes = Array.from({length: count}, (_, i) => {
  const {size, data} = QRCode.create('VEIL FICTIONAL TICKET ' + i + ' NO ADMISSION', {
    errorCorrectionLevel: ['L', 'M', 'Q'][i % 3]
  }).modules;
  return {size, data: Array.from(data)};
});
process.stdout.write(JSON.stringify(codes));
"""
    output = subprocess.run(
        ["node", "--input-type=module", "-e", source, str(number)],
        cwd=frontend, capture_output=True, check=True, text=True,
    )
    return json.loads(output.stdout)


@lru_cache(maxsize=32)
def font(name: str, size: int):
    home = Path("C:/Windows/Fonts")
    options = [home / {"regular": "arial.ttf", "bold": "arialbd.ttf", "mono": "consola.ttf"}[name],
               {"regular": "DejaVuSans.ttf", "bold": "DejaVuSans-Bold.ttf", "mono": "DejaVuSansMono.ttf"}[name]]
    for candidate in options:
        try:
            return ImageFont.truetype(str(candidate), size)
        except OSError:
            continue
    raise RuntimeError("Install Arial or DejaVu Sans to render tickets.")


def fields(kind: str, layout: int, index: int, rng: random.Random):
    first = ["Aarohi", "Ishaan", "Mira", "Rohan", "Tara", "Kiran", "Dev", "Nila", "Arun", "Reva"]
    last = ["Senvale", "Raozen", "Ghoshra", "Patelsin", "Raival", "Nairlin", "Dasvani", "Mistryel"]
    name = rng.choice(first) + " " + rng.choice(last)
    ref = ("0" + "".join(rng.choices(DIGITS, k=9))) if kind == "train" else (
        "".join(rng.choices("ACFHJKMPRTWXYZ2346789", k=6)) if kind == "boarding" else
        "EV" + "".join(rng.choices("ACFHJKMPRTWXYZ2346789", k=7))
    )
    name_label = {
        "train": ["Passenger name", "Passenger", "Traveller", "Passenger name"],
        "boarding": ["Passenger", "Traveller name", "Passenger name", "Passenger"],
        "event": ["Attendee", "Guest name", "Ticket holder", "Attendee name"],
    }[kind][layout % 4]
    ref_label = {
        "train": ["PNR", "Booking reference", "Reservation ID", "PNR number"],
        "boarding": ["Booking reference", "Record locator", "Confirmation code", "Booking code"],
        "event": ["Order ID", "Admission code", "Order number", "Ticket code"],
    }[kind][layout % 4]
    public = {
        "train": [("From", "KOCHI"), ("To", "MADURAI"), ("Departure", "14 JUN 08:45"), ("Class", "CHAIR CAR")],
        "boarding": [("From", "BENGALURU"), ("To", "PUNE"), ("Boarding", "18:25"), ("Flight", f"LX {200+index%75}")],
        "event": [("Event", "ECHOES IN LIGHT"), ("Venue", "LOTUS HALL"), ("Starts", "22 NOV 19:30"), ("Access", "GENERAL ENTRY")],
    }[kind]
    ticket = [
        (name_label, name, "name"),
        (ref_label, ref, "reference"),
        ("Email", f"guest{5000 + index}@example.test", "email"),
        ("Mobile", f"00000 {index % 100000:05d}", "phone"),
        *[(label, value, label.lower()) for label, value in public],
    ]
    return ticket


def render(kind: str, layout: int, index: int, rng: random.Random, qr: dict, split: str):
    width, height, columns, stacked, code_position, order = LAYOUTS[layout]
    title, paper, ink, accent = rng.choice(PALETTES)
    image = Image.new("RGB", (width, height), paper)
    draw = ImageDraw.Draw(image)
    annotation: dict[str, list[dict]] = {"private": [], "public": []}

    def box(kind_name, bounds, group):
        x0, y0, x1, y1 = (round(i, 3) for i in bounds)
        if not (0 <= x0 < x1 <= width and 0 <= y0 < y1 <= height):
            raise ValueError(f"Field outside ticket: {kind_name} {bounds}")
        annotation[group].append({"kind": kind_name, "corners": [[x0,y0],[x1,y0],[x1,y1],[x0,y1]]})

    def text(x, y, value, style, size, fill, group="public", label="label"):
        face = font(style, size)
        draw.text((x, y), value, fill=fill, font=face)
        bounds = draw.textbbox((x, y), value, font=face)
        box(label, bounds, group)
        return bounds

    inset = rng.randint(22, 39)
    draw.rectangle((0, 0, width, 115), fill=title)
    text(inset, 25, HEADERS[kind][layout], "bold", min(37, int(width / 30)), "white", label="title")
    text(inset, 77, "FICTIONAL SAMPLE  /  NOT VALID FOR TRAVEL OR ENTRY", "regular", 18, "#f8ffff", label="sample notice")
    draw.line((inset, height - 70, width - inset, height - 70), fill=accent, width=2)
    text(inset, height - 57, "Sample only. Gates open before the scheduled start.", "regular", 17, ink, label="instructions")

    code_size = rng.choice([121, 133, 145, 157, 169])
    if code_position == "bottom":
        content_x, content_width = inset, width - inset * 2
        code_x, code_y = inset + rng.randint(4, 30), height - 95 - code_size
        bar_x, bar_y, bar_width = width // 2 - 10, code_y + 35, min(345, width // 2 - 40)
        grid_bottom = code_y - 30
    else:
        stub = max(295, code_size + 90)
        left = code_position == "left"
        content_x = inset + stub if left else inset
        content_width = width - inset * 2 - stub
        code_x = inset + 46 if left else width - inset - stub + 78
        code_y = 185 + rng.randint(0, 53)
        bar_x = inset + 8 if left else width - inset - stub + 17
        bar_y, bar_width = code_y + code_size + 55, min(250, stub - 40)
        grid_bottom = height - 100
        line_x = content_x - 18 if left else width - inset - stub
        for y in range(132, height - 82, 17):
            draw.line((line_x, y, line_x, y + 7), fill=accent, width=2)
    bar_width = round(bar_width * rng.uniform(0.78, 1.02))
    bar_x += rng.randint(0, 12)

    field_set = fields(kind, layout, index, rng)
    cell_width = content_width // columns
    row_height = (grid_bottom - 151) // 4
    if row_height < 69:
        raise ValueError("Layout does not leave enough room for readable fields.")
    for slot, field_index in enumerate(order):
        label, value, field = field_set[field_index]
        is_private = field in PRIVATE
        if is_private and field in {"email", "phone"} and rng.random() < 0.19:
            label, value, is_private = ("Status", "CONFIRMED", False) if field == "email" else ("Copies", "ONE COPY", False)
        x = content_x + (slot % columns) * cell_width + rng.randint(1, 5)
        y = 151 + (slot // columns) * row_height + rng.randint(0, 5)
        font_size = rng.randint(23, 30)
        if is_private and field == "email":
            font_size = min(font_size, int((cell_width - 8) / 17))
        if stacked:
            text(x, y, label, "regular", 19, accent)
            vx, vy = x, y + 28
        else:
            lb = text(x, y + 4, label + ":", "regular", 20, accent)
            vx, vy = int(lb[2] + 9), y
            available = x + cell_width - 7 - vx
            while font("bold", font_size).getlength(value) > available and font_size > 16:
                font_size -= 1
        text(vx, vy, value, "bold", font_size, ink, "private" if is_private else "public", field)

    # Vary whether both codes are present. All codes are generated from fake data.
    has_qr = kind != "event" or index % 4 != 0
    has_bar = kind != "train" or index % 4 != 0
    if has_qr:
        scale = max(3, code_size // (qr["size"] + 4))
        span = scale * (qr["size"] + 4)
        draw.rectangle((code_x, code_y, code_x + span - 1, code_y + span - 1), fill="white")
        for i, active in enumerate(qr["data"]):
            if active:
                x, y = code_x + (i % qr["size"] + 2) * scale, code_y + (i // qr["size"] + 2) * scale
                draw.rectangle((x, y, x + scale - 1, y + scale - 1), fill="#121212")
        box("qr", (code_x + 2 * scale, code_y + 2 * scale,
                   code_x + span - 2 * scale, code_y + span - 2 * scale), "private")
        text(code_x, code_y + span + 5, "SCAN CODE", "regular", 14, accent)
    if has_bar:
        bar_height = rng.randint(55, 81)
        value = "*" + (f"{index:05d}"[-5:]) + "*"
        elements = [(1 if char == "n" else 3, j % 2 == 0)
                    for digit in value for j, char in enumerate(CODE39[digit] + "n")]
        unit = bar_width / sum(w for w, _ in elements)
        step = 0.0
        draw.rectangle((bar_x - 6, bar_y - 6, bar_x + bar_width + 7, bar_y + bar_height + 6), fill="white")
        last_ink = bar_x
        for step_width, black in elements:
            end = step + step_width * unit
            if black:
                last_ink = bar_x + round(end)
                draw.rectangle((bar_x + round(step), bar_y, last_ink - 1, bar_y + bar_height - 1), fill="#111111")
            step = end
        box("barcode", (bar_x, bar_y, last_ink, bar_y + bar_height), "private")
        text(bar_x, bar_y + bar_height + 9, "ACCESS BARCODE", "regular", 14, accent)

    # Small camera roll, JPEG artifacts, and mild blur without changing labels.
    angle = rng.choice([0, 0, 0, -0.8, 0.9, -1.4, 1.5])
    if angle and (split == "train" or index % 3 == 0):
        theta = math.radians(angle)
        cx, cy = width / 2, height / 2
        image = image.rotate(angle, Image.Resampling.BICUBIC, fillcolor=paper)
        for region in annotation["private"] + annotation["public"]:
            region["corners"] = [
                [cx + math.cos(theta) * (x-cx) + math.sin(theta) * (y-cy),
                 cy - math.sin(theta) * (x-cx) + math.cos(theta) * (y-cy)]
                for x, y in region["corners"]
            ]
    if index % 5 == 0:
        image = image.filter(ImageFilter.GaussianBlur(rng.uniform(0.25, 0.8)))
    if index % 3 == 0:
        stream = io.BytesIO()
        image.save(stream, format="JPEG", quality=rng.randint(68, 92))
        stream.seek(0)
        image = Image.open(stream).convert("RGB")
    return image, annotation


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--train-per-layout", type=int, default=26)
    parser.add_argument("--validation-per-layout", type=int, default=8)
    parser.add_argument("--test-per-layout", type=int, default=6)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    counts = {
        "train": args.train_per_layout,
        "validation": args.validation_per_layout,
        "development": args.test_per_layout,
        "test": args.test_per_layout,
    }
    codes = qr_modules(sum(counts[split] * len(layouts) * len(TYPES) for split, layouts in SPLITS.items()))
    records = []
    for split, layouts in SPLITS.items():
        (args.output / split).mkdir(exist_ok=True)
        for kind in TYPES:
            for layout in layouts:
                for design in range(counts[split]):
                    index = len(records)
                    rng = random.Random(71397 + index * 113)
                    image, annotation = render(kind, layout, index, rng, codes[index], split)
                    filename = f"{split}/{kind}-{layout}-{design:02}.png"
                    image.save(args.output / filename, compress_level=4)
                    records.append({"file": filename, "split": split, "type": kind, "layout": layout,
                                    "width": image.width, "height": image.height, **annotation})
    (args.output / "tickets.json").write_text(json.dumps(records, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps({split: sum(x["split"] == split for x in records) for split in SPLITS}))


if __name__ == "__main__":
    main()
