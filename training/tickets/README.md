# Fictional ticket masking

This pipeline trains a small QR and barcode detector from scratch alongside Veil’s existing Aadhaar and PAN model. The browser combines it with OCR rules for passenger and attendee names, booking or order references, emails and phone numbers. QR decoding and barcode ink checks sharpen the code boxes. Unknown layouts still go through image review.

`generate.py` makes visibly fictional train tickets, boarding passes and event tickets. It renders public labels and protected values separately and records their polygons. QR payloads and printed details are generated locally. No actual tickets or personal records are used.

`train.py` fits a grayscale convolutional detector, selects its threshold and padding on validation layouts, exports ONNX and checks numeric parity against PyTorch. The train, validation and test layout IDs are disjoint per document type. Development layouts were used to diagnose OCR grouping and code masking. The browser test scores the full pipeline on the separate test layouts.

Run from the Veil repository after installing the frontend packages. The Python environment needs Pillow, NumPy, PyTorch, ONNX and ONNX Runtime. CUDA is optional.

```text
python training/tickets/generate.py training/artifacts/ticket-data
python training/tickets/train.py training/artifacts/ticket-data training/artifacts/ticket-model
```

The browser model is `frontend/src/attachments/models/ticket-codes.onnx`. The two thresholds and padding values in `ticket-codes.json` come from the training summary. Generated datasets, intermediate checkpoints and run output belong under `training/artifacts/`.

Build the frontend, then run the local image evaluator using the dataset and an absolute path to the browser build.

```text
node scripts/ticket-evaluation.mjs <dataset> <results> <dist> test
```

The browser evaluator runs from `frontend/`. It measures full mask coverage by private field, public annotation overlap, and pixels painted outside the private field annotations. It does not send a chat request or contact a model provider. Synthetic results describe the tested layouts. Detection on actual tickets and uncommon formats still requires human review.
