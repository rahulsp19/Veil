# Veil Part A fictional Aadhaar review

Five supplied fictional cards across three layouts were scanned in Basic, Balanced and Strict. Automatic coverage means every sampled pixel inside the supplied field polygon fell within a redaction box. Manual boxes in these exports use the fictional annotations wherever automatic coverage or review fell short.

| Field | Fully covered automatically | Fully covered after review |
| --- | ---: | ---: |
| face | 0/15 | 15/15 |
| name | 0/15 | 15/15 |
| date of birth | 9/15 | 15/15 |
| gender | 9/15 | 15/15 |
| address | 0/15 | 15/15 |
| mobile | 9/15 | 15/15 |
| qr code | 6/15 | 15/15 |
| id number | 9/15 | 15/15 |

| Mode | Image quality | Layout | ID recognized | Automatic number coverage | Reviewed export |
| --- | --- | --- | --- | ---: | --- |
| balanced | blurry | aadhaar_modern | Yes | 99.8% | — |
| balanced | clear | aadhaar_classic | Yes | 100% | [JPEG](balanced-clear-aadhaar_0145.jpg) · [Field results](balanced-clear-aadhaar_0145.json) |
| balanced | glare | aadhaar_classic | Yes | 100% | — |
| balanced | low resolution | aadhaar_compact | No | 90.3% | [JPEG](balanced-low_resolution-aadhaar_0171.jpg) · [Field results](balanced-low_resolution-aadhaar_0171.json) |
| balanced | tilted | aadhaar_compact | Yes | 100% | — |
| basic | blurry | aadhaar_modern | Yes | 99.8% | — |
| basic | clear | aadhaar_classic | Yes | 100% | — |
| basic | glare | aadhaar_classic | Yes | 100% | — |
| basic | low resolution | aadhaar_compact | No | 90.3% | — |
| basic | tilted | aadhaar_compact | Yes | 100% | — |
| strict | blurry | aadhaar_modern | Yes | 99.8% | — |
| strict | clear | aadhaar_classic | Yes | 100% | — |
| strict | glare | aadhaar_classic | Yes | 100% | — |
| strict | low resolution | aadhaar_compact | No | 90.3% | — |
| strict | tilted | aadhaar_compact | Yes | 100% | — |

These results describe the fictional fixtures. They do not estimate real-world accuracy.

The repository includes two example exports and their field results. The other rows retain their measured results.
