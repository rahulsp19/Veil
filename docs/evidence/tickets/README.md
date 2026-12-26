# Fictional ticket detector evidence

The model was trained from scratch on locally generated train tickets, boarding passes and event tickets. No real tickets were used. The trained inputs were grayscale, and the exported ONNX file is 258,546 bytes. It predicts two classes, QR codes and linear barcodes. The browser also uses local ticket-field OCR and pixels around machine-readable codes.

The separate held-out browser evaluation identified all 36 tickets and fully covered 185 of 187 annotated private fields. A missed event attendee name and train booking reference both required review. The standalone detector covered 33 of 33 QR codes and 32 of 33 barcodes on its test split. These results describe fictional layouts.

- [Before and after ticket examples](ticket-comparisons.png)
- [Model export, parity and split metrics](training-summary.json)
- [Per-epoch training metrics](training-history.json)
- [Fixture generator, training and evaluation commands](../../../training/tickets/README.md)

The five-case browser regression uses [examples.json](examples.json) to select the full-coverage files. Generate the same fictional dataset using the training instructions and run the evaluator and report script before passing the dataset, build and evidence directory to `frontend/scripts/ticket-review-test.mjs`. The [later image audit](../image-send-gate/README.md) uses a separate corpus.
