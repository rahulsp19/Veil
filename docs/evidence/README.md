# Veil masking evidence

The latest results are in the [image Send-gate audit](image-send-gate/README.md) and the [text, document and storage audit](privacy-audit/README.md). The [ticket model evaluation](tickets/README.md) is a separate fictional test set.

## Historical Aadhaar and PAN evaluation

All document results are on fictional cards. They do not estimate real-world accuracy. Automatic coverage requires the masks to cover every sampled point within the annotated field.

- The combined pipeline fully covered **502/540 fields (93.0%)**. Address and signature coverage were each **24/36**.
- We changed OCR rules after reviewing five A4 cards that are also in the 72-image test set. The set was held out from model training, but it was **not fully unseen** during pipeline development.
- Some incomplete masks can still be exported. The tilted fictional Aadhaar export below leaves part of the annotated address uncovered.
- Part A reviewed exports used manual boxes derived from the annotations. The Parts B and C coverage tables exclude all manual boxes.

## Training evidence

| File | Contents |
| --- | --- |
| [GPU check](training/01_gpu_check_output.txt) | Captured `nvidia-smi` output for the training device. |
| [Dataset structure](training/02_dataset_structure_output.txt) | Directory tree and image counts. The local home path was removed. |
| [Labelled contact sheet](training/03_sample_labeled_contact_sheet.png) | Rendered examples from the fictional training set with ground-truth boxes. |
| [Start output](training/04_train_start_output.txt) | Initial training configuration and early epoch metrics. |
| [Rendered start terminal](training/04_train_start_rendered_terminal.png) | Image typeset from the supplied start output. |
| [Midway output](training/05_train_midway_output.txt) | Training progress, elapsed time, and memory usage. |
| [End output](training/06_train_end_output.txt) | Final validation metrics, early stopping, and training time. The local home path was removed. |
| [Rendered end terminal](training/06_train_end_rendered_terminal.png) | Image typeset from the sanitized end output. |
| [Training curves](training/07_training_curves.png) | Rendered loss, validation metrics, learning rate, and peak memory charts. |
| [Confusion matrix](training/08_confusion_matrix.png) | Rendered detector class matches with confidence cutoff 0.45 and IoU ≥ 0.50. This measures box matching. |
| [Test predictions and failures](training/09_test_predictions_and_failures.png) | Rendered test examples showing matched, extra, and missed detector boxes. |
| [ONNX check and parity](training/10_onnx_export_and_parity.txt) | Export validation and ONNX Runtime comparison against PyTorch. The local home path was removed. |

The two original PowerShell captures contained a Windows account path. The rendered terminal images use only sanitized source output. The [training scripts and metrics](../../training/README.md) and the [model card and handoff samples](../../handoff/MODEL_CARD.md) document the detector separately.

## Part A

| File | Contents |
| --- | --- |
| [Summary and coverage tables](part-a/README.md) | Automatic versus manually completed coverage and the 15 fixture and mode combinations. |
| [Clear reviewed export](part-a/balanced-clear-aadhaar_0145.jpg) and [field results](part-a/balanced-clear-aadhaar_0145.json) | Balanced mode on the clear card, with manual completion and field-by-field counts. |
| [Low-resolution reviewed export](part-a/balanced-low_resolution-aadhaar_0171.jpg) and [field results](part-a/balanced-low_resolution-aadhaar_0171.json) | Historical low-resolution case where the scanner missed ID recognition. The old harness supplied manual boxes. Part C now blocks this fixture. |

## Parts B and C

| File | Contents |
| --- | --- |
| [Summary and coverage tables](part-bc/README.md) | Automatic coverage by pipeline, every miss by image, threshold comparison, handoff results, and browser timing. |
| [Clear Aadhaar export](part-bc/01_aadhaar_clear_aadhaar_0145-automatic-export.jpg) | Combined masks cover all annotated fields. |
| [Clear PAN export](part-bc/02_pan_clear_pan_0145-automatic-export.jpg) | Combined masks cover all annotated fields. |
| [Tilted Aadhaar export](part-bc/03_aadhaar_tilted_aadhaar_0153-automatic-export.jpg) | The export gate accepted a mask that left part of the annotated address uncovered. |
| [Rotated PAN export](part-bc/04_pan_rotated_pan_0157-automatic-export.jpg) | Combined masks cover all annotated fields. |
| [Partly covered Aadhaar preview](part-bc/05_aadhaar_partially_covered_aadhaar_0177-automatic-preview.png) | Name, birth date, and gender remained incomplete. Export was blocked. |
| [Clear image review](part-bc/clear-image-review.png) | Headless Chrome capture of the review step for a readable fictional card. |
| [Caution review](part-bc/caution-image-review.png) | Headless Chrome capture of the warning for a harder-to-read fictional card. |
| [Low-resolution retake](part-bc/retake-low-resolution.png) | Headless Chrome capture with Send unavailable on the low-resolution fictional card. |
| [Unrecognized image retake](part-bc/retake-unrecognized-image.png) | Headless Chrome capture showing that the 96×64 test image is blocked without ID recognition. |
| [Local model failure](part-bc/local-model-failure.png) | Headless Chrome capture of the send block when the detector asset fails to load. |
| [Face control results](part-bc/face-control.json) | Coordinates and results from the public-domain portrait control at two sizes. The photograph is not bundled. [Source](https://scikit-image.org/docs/0.26.x/api/skimage.data.html#skimage.data.astronaut) |
