# Local text, document and storage audit

The audit used 300 fictional messages across Basic, Balanced and Strict, 45 browser text sends, 90 primary documents and two PDFs containing explicit invisible text. Chrome connected only to a loopback mock provider.

| Check | Baseline | After fixes |
| --- | ---: | ---: |
| Fully masked text fields | 1,528/1,740 | 1,740/1,740 |
| Typed sends with an unmasked test value at the mock | 8/45 | 0/45 |
| Document sends with an unmasked test value at the mock | 8/54 | 0/52 |
| Documents rejected before sending | 38/92 | 40/92 |

- The text suite covered labelled booking references, full-width ID separators, and names written in Hindi. [Text case table](text-cases.csv)
- The primary document suite retained 52 sends and 38 expected rejections. Both additional PDFs with explicitly invisible text blocked before sending. [Primary document results](doc-cases.csv) · [Supplemental PDF results](invisible-pdf-checks.json)
- A fictional booking reference that had survived in opt-in history was redacted. Migration from v2 to v3 also rewrote a seeded reference as a placeholder. [History and reply lifecycle](storage-checks.json) · [Migration browser check](history-migration.json)
- A new fictional email introduced by the mock stayed out of Masked Copy, Share and Download after local rescanning. Ordinary Copy retained its restored behavior. [Reply action results](reply-action-checks.json)

The cases measure recognition of the tested formats and layouts. Other scripts, hidden-PDF methods and real user data were outside the audit. [Latest image and Send-gate results](../image-send-gate/README.md)
