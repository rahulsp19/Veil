# Veil field-detector training

| File | Purpose |
| --- | --- |
| [prepare_data.py](prepare_data.py) | Converts fictional image annotations into COCO train, validation, and test splits. |
| [train_dfine.py](train_dfine.py) | Fine-tunes the D-FINE Nano detector and records epoch metrics. |
| [evaluate_and_export.py](evaluate_and_export.py) | Evaluates the checkpoint, renders evidence, exports ONNX, and checks ONNX Runtime parity. |
| [metrics.csv](metrics.csv) | Loss, evaluation metrics, learning rate, and memory by epoch for the supplied run. |
| [train_summary.json](train_summary.json) | Training configuration and best validation results. The checkpoint path is relative. |
| [eval_summary.json](eval_summary.json) | Validation and test detector results for the supplied run. |

The scripts use `dataset/` at the repository root for the separate fictional dataset. They produce COCO splits and checkpoints under `training/` and put new figures and ONNX handoff output in `training/artifacts/`. Running training and export requires the dataset, Python ML dependencies, and suitable hardware. The dataset and checkpoints are excluded from Git. The browser uses the [bundled ONNX export](../frontend/src/attachments/models/id-fields.onnx). [Evidence and coverage limits](../docs/evidence/README.md)

The [fictional ticket pipeline](tickets/README.md) generates train tickets, boarding passes and event tickets and trains a separate local code detector.
