# Veil Parts B and C evaluation

Coverage is automatic only. A field passes only if every sampled point inside its annotated polygon is covered. A detection with a matching class and IoU of at least 0.50 can still miss the field at its edges. The frozen Part A build is the existing-only baseline. Model-only and combined use the shipping 0.45 cutoff with padding. No manual or ground-truth boxes were inserted.

## Five Part A cards

| Image | Existing misses | Model-only misses | Combined misses | Quality |
| --- | --- | --- | --- | --- |
| aadhaar_0145 (clear) | face, name, date of birth, address, mobile, qr code | None | None | clear |
| aadhaar_0155 (tilted) | face, name, gender, address, qr code | id number | None | clear |
| aadhaar_0150 (blurry) | face, name, date of birth, gender, address, mobile, qr code, id number | None | None | retake |
| aadhaar_0161 (glare) | face, name, address | None | None | clear |
| aadhaar_0171 (low_resolution) | face, name, address, id number | address | address | retake |

## Full held-out test set

72 scans, 72 baseline runs. Quality decisions were 39 clear, 21 careful review and 12 retake. Coverage includes blocked previews so it does not imply a field may be sent.

| Field | Existing | Model alone | Both combined |
| --- | ---: | ---: | ---: |
| address | 3/36 | 24/36 | 24/36 |
| date of birth | 33/72 | 63/72 | 66/72 |
| face | 10/72 | 72/72 | 72/72 |
| father name | 9/36 | 36/36 | 36/36 |
| gender | 22/36 | 32/36 | 35/36 |
| id number | 51/72 | 65/72 | 71/72 |
| mobile | 13/36 | 33/36 | 34/36 |
| name | 11/72 | 66/72 | 69/72 |
| qr code | 7/72 | 71/72 | 71/72 |
| signature | 0/36 | 24/36 | 24/36 |
| all fields | 159/540 | 486/540 | 502/540 |

### Every miss by image

| Image | Existing misses | Model-only misses | Combined misses | Quality and detail |
| --- | --- | --- | --- | --- |
| aadhaar_0145 | face, name, date of birth, address, mobile, qr code | None | None | clear |
| aadhaar_0146 | face, name, date of birth, address, mobile, qr code | None | None | clear |
| aadhaar_0147 | face, name, gender, address, mobile, qr code | None | None | clear |
| aadhaar_0148 | face, name, date of birth, address, mobile, qr code | date of birth | date of birth | clear |
| aadhaar_0149 | None | name, id number | None | retake · Too little of this image could be read safely. Retake it in good light. |
| aadhaar_0150 | face, name, date of birth, gender, address, mobile, qr code, id number | None | None | retake · This image is too blurry to mask safely. Retake it in good light. |
| aadhaar_0151 | face, name, date of birth, gender, address, mobile, qr code, id number | None | None | retake · This image is too blurry to mask safely. Retake it in good light. |
| aadhaar_0152 | name, date of birth, gender, address, mobile, qr code, id number | None | None | retake · Too little of this image could be read safely. Retake it in good light. |
| aadhaar_0153 | face, name, gender, address, mobile, qr code | date of birth, address, id number | address | clear |
| aadhaar_0154 | name, date of birth, address, mobile, qr code | name, address | address | clear |
| aadhaar_0155 | face, name, gender, address, qr code | id number | None | clear |
| aadhaar_0156 | face, name, address, mobile, qr code | date of birth, address | address | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0157 | face, name, date of birth, gender, address, mobile, qr code | gender, address, id number | address | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0158 | face, name, date of birth, address, mobile, qr code | name, date of birth, gender, address | date of birth, address | clear |
| aadhaar_0159 | face, name, date of birth, gender, address, qr code | name, date of birth, address | name, date of birth, address | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0160 | face, name, address, mobile, qr code, id number | name, date of birth, gender, address | name, address | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0161 | face, name, address | None | None | clear |
| aadhaar_0162 | face, name, gender, address, mobile, qr code | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0163 | face, name, address, qr code | None | None | clear |
| aadhaar_0164 | face, name, address, mobile, qr code | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0165 | face, name, address, mobile, qr code | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0166 | name, address, mobile, qr code | None | None | clear |
| aadhaar_0167 | face, name, address, qr code, id number | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0168 | face, name, address, mobile, qr code | None | None | clear |
| aadhaar_0169 | face, name, date of birth, address, qr code | address | address | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0170 | qr code | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0171 | face, name, address, id number | address | address | retake · Too little of this image could be read safely. Retake it in good light. |
| aadhaar_0172 | face, name, date of birth, gender, address, mobile, qr code | mobile | mobile | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0173 | face, address | address | address | clear |
| aadhaar_0174 | face, name, date of birth, gender, address, qr code | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0175 | face | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0176 | face, name, address, mobile, qr code | None | None | clear |
| aadhaar_0177 | face, name, date of birth, gender, address, mobile, qr code | name, date of birth, gender | name, date of birth, gender | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| aadhaar_0178 | face, name, date of birth, gender, address, mobile, qr code | None | None | clear |
| aadhaar_0179 | face, name, address, qr code, id number | address, mobile | address | clear |
| aadhaar_0180 | name, gender, address, mobile, qr code, id number | address, mobile | address, mobile | clear |
| pan_0145 | father name, date of birth, signature, qr code, face | None | None | clear |
| pan_0146 | name, father name, date of birth, signature, qr code, face | None | None | clear |
| pan_0147 | name, father name, date of birth, signature, qr code, face | None | None | clear |
| pan_0148 | name, father name, date of birth, signature, qr code, face | signature | signature | clear |
| pan_0149 | name, father name, date of birth, id number, signature, qr code, face | signature | signature | retake · Too little of this image could be read safely. Retake it in good light. |
| pan_0150 | name, father name, date of birth, id number, signature, qr code, face | None | None | retake · This image is too blurry to mask safely. Retake it in good light. |
| pan_0151 | name, father name, date of birth, id number, signature, qr code, face | None | None | retake · This image is too blurry to mask safely. Retake it in good light. |
| pan_0152 | name, father name, date of birth, id number, signature | signature | signature | retake · Too little of this image could be read safely. Retake it in good light. |
| pan_0153 | name, father name, date of birth, signature, qr code, face | None | None | clear |
| pan_0154 | name, father name, date of birth, signature, qr code, face | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| pan_0155 | signature, qr code, face | signature | signature | clear |
| pan_0156 | name, signature, qr code, face | signature | signature | clear |
| pan_0157 | name, father name, date of birth, signature, qr code, face | id number | None | clear |
| pan_0158 | name, father name, date of birth, id number, signature, qr code, face | date of birth, signature | date of birth, signature | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| pan_0159 | date of birth, signature, qr code, face | id number, signature | signature | clear |
| pan_0160 | name, father name, date of birth, id number, signature, qr code, face | signature | signature | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| pan_0161 | name, father name, date of birth, signature, qr code, face | None | None | clear |
| pan_0162 | name, father name, date of birth, signature, qr code, face | None | None | clear |
| pan_0163 | name, father name, signature, qr code, face | None | None | clear |
| pan_0164 | signature, qr code, face | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| pan_0165 | name, father name, signature, qr code, face | None | None | clear |
| pan_0166 | name, father name, date of birth, id number, signature, qr code, face | None | None | clear |
| pan_0167 | signature, qr code, face | None | None | clear |
| pan_0168 | name, father name, date of birth, id number, signature, qr code, face | signature | signature | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| pan_0169 | name, father name, date of birth, id number, signature, qr code, face | None | None | retake · Too little of this image could be read safely. Retake it in good light. |
| pan_0170 | name, date of birth, id number, signature, qr code, face | None | None | retake · This image is too blurry to mask safely. Retake it in good light. |
| pan_0171 | name, father name, date of birth, id number, signature | None | None | retake · Too little of this image could be read safely. Retake it in good light. |
| pan_0172 | name, signature, qr code, face | None | None | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| pan_0173 | name, father name, id number, signature, qr code | signature | signature | check · Some details may be hard to read. Check the whole image and cover anything the scan missed. |
| pan_0174 | name, father name, date of birth, signature, qr code, face | None | None | clear |
| pan_0175 | signature, qr code, face | None | None | clear |
| pan_0176 | name, father name, date of birth, signature, qr code | signature | signature | clear |
| pan_0177 | name, father name, signature, qr code, face | qr code | qr code | clear |
| pan_0178 | name, father name, date of birth, signature, qr code, face | date of birth | date of birth | clear |
| pan_0179 | signature, qr code, face | None | None | clear |
| pan_0180 | name, father name, id number, signature, qr code, face | id number, signature | id number, signature | clear |

## Validation threshold comparison

36 validation images. Matches use the unpadded detector boxes, the same field class and one-to-one IoU ≥ 0.50. Extra boxes include duplicates because production keeps the detector's NMS-free output.

| Cutoff | Matched fields | Recall | Extra boxes |
| --- | ---: | ---: | ---: |
| 0.25 | 261/270 | 96.7% | 19 |
| 0.35 | 260/270 | 96.3% | 15 |
| 0.45 | 259/270 | 95.9% | 13 |

| Field | 0.25 recall / extra | 0.35 recall / extra | 0.45 recall / extra |
| --- | ---: | ---: | ---: |
| address | 94.4% / 1 | 94.4% / 1 | 94.4% / 1 |
| date of birth | 91.7% / 4 | 91.7% / 3 | 88.9% / 3 |
| face | 100.0% / 1 | 100.0% / 1 | 100.0% / 1 |
| father name | 100.0% / 1 | 100.0% / 1 | 100.0% / 1 |
| gender | 94.4% / 1 | 94.4% / 1 | 94.4% / 1 |
| id number | 100.0% / 3 | 100.0% / 2 | 100.0% / 0 |
| mobile | 94.4% / 4 | 88.9% / 2 | 88.9% / 2 |
| name | 97.2% / 3 | 97.2% / 3 | 97.2% / 3 |
| qr code | 97.2% / 0 | 97.2% / 0 | 97.2% / 0 |
| signature | 94.4% / 1 | 94.4% / 1 | 94.4% / 1 |

The validation result supports trying 0.35 for one more birth date at the cost of two extra boxes. Production uses 0.45.

## Five supplied handoff images

| Image | Unpadded model matches | Unmatched expected fields | Padded model coverage misses | Combined coverage misses | Automatic preview |
| --- | ---: | --- | --- | --- | --- |
| 01_aadhaar_clear_aadhaar_0145 | 8/8 | None | None | None | [JPEG](01_aadhaar_clear_aadhaar_0145-automatic-export.jpg) |
| 02_pan_clear_pan_0145 | 7/7 | None | None | None | [JPEG](02_pan_clear_pan_0145-automatic-export.jpg) |
| 03_aadhaar_tilted_aadhaar_0153 | 7/8 | date_of_birth | date of birth, address, id number | address | [JPEG](03_aadhaar_tilted_aadhaar_0153-automatic-export.jpg) |
| 04_pan_rotated_pan_0157 | 7/7 | None | id number | None | [JPEG](04_pan_rotated_pan_0157-automatic-export.jpg) |
| 05_aadhaar_partially_covered_aadhaar_0177 | 6/8 | name, date_of_birth | name, date of birth, gender | name, date of birth, gender | [PNG](05_aadhaar_partially_covered_aadhaar_0177-automatic-preview.png) · send gate blocked |

The repository includes the blocked example's PNG preview and four JPEG exports. A JPEG shows that the app's export checks accepted the boxes. The annotation comparison still determines whether the automatic masks fully cover the test fields. The tilted Aadhaar export contains an incomplete address mask.

## Browser timing

Model size is 15,404,040 bytes. Cold initialization including model fetch and initial preprocessing averaged 1318.5 ms. Warm inference and decoding averaged 397.4 ms across 70 images, with 407.0 ms including preprocessing. Measured in local Chrome with the WASM CPU provider.

## Quality gate and face control

- Clear and caution cases required manual review and confirmation. [Clear preview](clear-image-review.png) · [Caution preview](caution-image-review.png)
- Send was blocked for a low-resolution fictional card, an unrecognized 96×64 image and a failed local detector load. [Low-resolution preview](retake-low-resolution.png) · [Unrecognized image](retake-unrecognized-image.png) · [Detector failure](local-model-failure.png)
- BlazeFace found the face in the full-size public-domain image and missed it in a 24×24px tile. Real ID portraits remain untested. [Control results](face-control.json) · [Photograph provenance](https://scikit-image.org/docs/0.26.x/api/skimage.data.html#skimage.data.astronaut)
