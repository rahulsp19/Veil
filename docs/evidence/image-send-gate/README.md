# Veil image Send-gate rerun

All fixtures are fictional. The previous 210 images were rescored locally, and the 15 formerly incomplete exports were replayed through review and Send. A loopback mock received the JPEGs. No external requests were recorded. Export eligibility in the batch is a local check and does not represent a send.

| Measure | Previous run | Updated run |
|---|---:|---:|
| Target images with all fields automatically covered | 0/15 | 15/15 |
| Target previews eligible despite incomplete masking | 15 | 0 |
| Bank statement fields fully covered | 48/72 (66.7%) | 56/72 (77.8%) |
| Bank previews eligible despite incomplete masking | 5 | 0 |
| All image fields fully covered | 1051/1303 (80.7%) | 1070/1303 (82.1%) |
| All image previews eligible despite incomplete masking | 15/87 | 0/74 |
| Annotated public area blacked out | 7.7% | 7.2% |

## Send and correction checks

- 15 of the 15 browser replays delivered exactly one masked JPEG containing full coverage of every annotated private field. 1 used a manually confirmed field where required. Those manually confirmed fields were evaluated separately from the automatic scores.
- The unverified balance control kept Send disabled with an existing box or a partial box. It prohibited marking the known balance absent. Covering the full area enabled review. Shrinking that box reset confirmation and blocked Send again. The mock received one JPEG after the area was restored and confirmed. It contained a fully blacked-out balance area.
- Veil can recognize currency-shaped values and IFSCs even when nearby labels fail OCR. It also identifies a boarding pass by independent travel fields, recovers full receipt address lines, masks spaced phone values on authentication screenshots, and covers Aadhaar portraits and nearby local-script names more reliably.
- Known review areas require geometric coverage. If OCR cannot locate a field, Veil requires a newly drawn or adjusted box and a user's confirmation of its placement. It cannot independently verify the location of a field it could not see.

| Fixture | Previously incomplete | Updated automatic misses | Review needed | Exact mock JPEG |
|---|---|---|---|---|
| aadhaar-07 | hindi_name | None | Standard confirmation | All annotated fields covered |
| aadhaar-19 | face | None | Standard confirmation | All annotated fields covered |
| aadhaar-21 | face | None | hindiName | All annotated fields covered |
| boarding-19 | name, barcode | None | Standard confirmation | All annotated fields covered |
| receipt-03 | address | None | Standard confirmation | All annotated fields covered |
| receipt-09 | address | None | Standard confirmation | All annotated fields covered |
| receipt-15 | address | None | Standard confirmation | All annotated fields covered |
| screenshot-03 | phone | None | Standard confirmation | All annotated fields covered |
| screenshot-15 | phone | None | Standard confirmation | All annotated fields covered |
| screenshot-21 | phone | None | Standard confirmation | All annotated fields covered |
| statement-03 | amount | None | Standard confirmation | All annotated fields covered |
| statement-07 | ifsc | None | Standard confirmation | All annotated fields covered |
| statement-09 | amount | None | Standard confirmation | All annotated fields covered |
| statement-13 | ifsc, amount | None | Standard confirmation | All annotated fields covered |
| statement-15 | amount | None | Standard confirmation | All annotated fields covered |

## Remaining failures

- 233 fields were still incomplete in the automatic previews across the full set. 70 images required a retake. 66 other images required explicit field review. The case table identifies each missed field and which gate applied.
- No automatically exportable preview had an incomplete annotated field in this corpus. The batch measured fictional layouts and portraits under its own test conditions.
- All 210 scans produced a result. In the 74 locally exportable JPEGs, every annotated private field also met the black-pixel check after JPEG encoding. A QR readback found no decodable code in those exports.

## Evidence

- [Bank-statement before and after images](bank-before-after.png)
- [Unverified-balance gate before and after coverage](bank-gate-comparison.png)
- [All 210 image cases](all-image-cases.csv) and [15 targeted browser replays](replayed-targets.csv)
- [Metrics and review evidence](summary.json) and [separate manual bank gate](bank-gate-control.json)

The build, frontend lint, frontend and backend suites, existing PAN restoration and ticket review regressions passed. After a final bank-only name OCR change, all statement fixtures and the five bank browser replays were rerun on that build.


The two standalone example JPEGs are the exact raster sent to the mock in the corrected tilted statement and the unverified balance control. [Tilted statement](statement-07-mock.jpg) · [Balance control](bank-gate-mock.jpg)
