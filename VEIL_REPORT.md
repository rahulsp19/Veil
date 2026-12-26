# Veil implementation report

This report describes the current working tree of Veil, version 0.0.1. It uses the source, installed package versions, and local test results. **Working** means a usable path exists and was supported by the available checks. **Partial** means there is an implementation with known limitations or incomplete verification. **Not built** means no implementation was found.

## 1. Stack and hosting

| Area | Status | What is built |
| --- | --- | --- |
| Frontend | **Working** | React and React DOM 19.3.1, TypeScript 6.0.3, Vite 8.4.5 and its React plugin 6.4.0. Tailwind CSS and its Vite plugin are 4.3.5. UI dependencies include Base UI 1.10.0, shadcn 4.24.1, Phosphor 2.1.10, Geist 5.3.1 and Motion 12.43.0. |
| Backend | **Working** | JavaScript ES modules on Node.js. The verified local runtime was Node.js 24.19.0. Express 5.3.0 and the OpenAI JavaScript SDK 7.80.0 run the relay. |
| Browser analysis | **Partial** | PDF.js 6.5.438, Wink NLP 2.4.0 and its English Lite Web model 1.8.1, Tesseract.js and its core 7.0.0, English and Hindi data packages 1.0.0, MediaPipe Tasks Vision 0.10.21 with a bundled BlazeFace short-range model, jsQR 1.4.0 and ONNX Runtime Web 1.31.1 with the bundled Aadhaar/PAN field detector and a fictional-ticket QR and barcode detector. Coverage limits are in sections 5 and 6. |
| Local hosting | **Working** | [Vite configuration](frontend/vite.config.ts) binds the dev app to `127.0.0.1:4317` and forwards `/api` to `127.0.0.1:4318`. [Express startup](backend/src/start.mjs) binds to loopback with port 4318 by default. The frontend build emits static assets under `frontend/dist/`. |
| Production hosting | **Not built** | No production deployment configuration or verified public instance was found in the project. The Express process serves the API. A production host would need to serve the frontend and route its same-origin API requests to the backend. |

## 2. Structure

| Path | Status | Function |
| --- | --- | --- |
| [frontend/src/App.tsx](frontend/src/App.tsx) | **Working** | Chat state, drafts, per-chat vaults, privacy gates, file import, model choice, send and stop, and session or saved history. |
| [frontend/src/privacy/](frontend/src/privacy/) | **Partial** | `privacy.ts` contains rules, placeholder mapping and restoration. `nameDetection.ts` runs the local name detector. `useNameModel.ts` loads it. `PrivacyPanel.tsx` renders the privacy control and local audit view. |
| [frontend/src/attachments/](frontend/src/attachments/) | **Partial** | File selection and the example/approval dialog, text extraction and review, image OCR and visual detectors, image review controls, and JPEG export. |
| [frontend/src/chat/](frontend/src/chat/) | **Working** | Composer highlights, streaming, local demo, reply actions, masking inspection, progress and scrolling. The bundled demo is deterministic. |
| [frontend/src/components/](frontend/src/components/) and [frontend/src/styles/](frontend/src/styles/) | **Working** | Settings, shared UI and theme styling. Veil, Light, Dark and System are implemented. The Settings feedback link depends on build configuration. |
| [frontend/src/lib/](frontend/src/lib/) and [frontend/public/](frontend/public/) | **Working** | Browser storage, model connections, theme helpers, logo and example document assets. |
| [backend/src/](backend/src/) | **Working** | `start.mjs` starts Express and mounts the API. `api.mjs` validates inputs, selects provider routes and relays streams. |
| [frontend/test/](frontend/test/) and [backend/test/](backend/test/) | **Working** | Node tests for masking, OCR region rules, placeholder handling, JPEG stripping and the relay. |
| [training/](training/) and [handoff/](handoff/) | **Working** as an archived handoff | Detector training scripts and metrics, model card and five fictional samples with expected boxes. The exported model is stored with the client. |

## 3. End-to-end flows

### Typed messages — Working

1. `App.tsx` keeps the draft in the active conversation. `useNameModel()` loads the bundled model, and `prepareDraft()` runs `mask()` from `privacy.ts`. `DraftEditor.tsx` uses the resulting ranges to show inline highlights.
2. `submitDraft()` opens review for Strict mode, an uncertain result or an attachment. A loading or failed scanner blocks sending. The user can preview masked text and add a manual rule in `PrivacyPanel.tsx`.
3. `send()` preserves the masked draft and updated vault in the conversation. For a live request it also re-scans up to the last 49 turns, keeping complete non-demo turns with usable, non-uncertain text. Earlier images are excluded from that context.
4. `streamChat()` in `chat/stream.ts` uses the relay for built-in providers or calls an OpenAI-compatible custom endpoint through `requestCompatible()`. `withoutPartialPlaceholder()` holds plausible unfinished tags at the end of streamed output.
5. `RestoredReply.tsx` renders `replyParts()` with the same chat's local vault. Exact known tags restore on the device. Altered or unknown tags have no matching local value. `TurnMasking.tsx` provides masked message and reply views. In Local demo, `demoReply()` supplies the reply locally.

### Text documents — Working within supported formats

1. `useAttachmentDialog()` holds the file until approval. Skipping examples skips the illustrations, and the approval step still applies.
2. `importFile()` calls `readAttachment()` in `attachments/attachment.ts`. `pdfText()` reads selectable text with a local PDF.js worker. TXT and Markdown use strict UTF-8 decoding. The limits are 10 MiB, 25 PDF pages and 16,000 text characters. Password-protected PDFs, pages without selectable text, and unreadable text fail. PDF.js operator checks also reject explicit invisible-text modes before any attachment can be sent. Other ways of visually hiding PDF content were outside the tests.
3. `prepareDraft()` masks the extracted text using the same conversation vault. `AttachmentReview.tsx` lets the user compare the local original with the outbound text and edit the extraction. `messageWithAttachment()` appends the masked text to the outbound message. The original file and filename are excluded from the payload built by this path.
4. The reply follows the same stream and placeholder restoration as typed text.

### Images — Partial

1. After the same file approval, `importFile()` calls `scanImage()` in `attachments/imageMasking.ts` for PNG, JPEG or WebP. Scanning and review run locally. The current privacy mode is passed to text detection inside the image.
2. `scanImage()` combines OCR regions from `locateImageText()` and `locateIssueDates()`, visual boxes from `findImageVisuals()` and padded Aadhaar/PAN boxes from `fieldModel.ts`. It uses Strict image-text rules for recognized IDs in every mode. Ticket OCR, a local ticket-code ONNX model, jsQR and barcode pixel checks cover train, boarding and event tickets. Document-specific OCR also looks for structured identity, statement, receipt and authentication fields. `inspectImageQuality()` can require a retake even when Veil identifies no card. `ImageReview.tsx` shows editable boxes and asks reviewers to resolve missing fields before confirming the preview. Known field locations must be fully covered, an unrelated box cannot resolve a requirement, and changing a box resets confirmation.
3. The user confirms the entire preview. `exportMaskedImage()` paints the boxes into a fresh JPEG, calls `stripJpegMetadata()` in `imageBytes.ts`, and passes the JPEG to `send()`. A live vision-capable model is required. The local demo cannot send images.
4. The relay or custom endpoint receives the new JPEG with the masked caption or default prompt. For recognized PAN or Aadhaar images, local crop OCR can suggest the document number and holder name for the user to edit or skip. Confirmed values enter the in-memory chat vault only on send. The request carries their placeholders. The browser restores matching tags in the reply and ordinary Copy. The exported JPEG stays permanently redacted.

## 4. Backend and endpoints

**Working.** [`backend/src/api.mjs`](backend/src/api.mjs) defines three routes mounted under `/api`. The local startup checks the hostname, and the two POST routes reject a supplied cross-origin Origin header. The three routes set `Cache-Control: no-store`. There is no database or server-side chat history. The application logs its startup address and port. The provider SDK logging is off. The inspected handlers send fixed or sanitized error messages and do not log request bodies, keys, OCR text or replies.

| Endpoint | Status | Input, destination and output |
| --- | --- | --- |
| `GET /api/status` | **Working** | No request body or upstream call. Reports the server-configured provider's readiness and model label. Readiness checks for a configured client and does not validate the credential with a live call. |
| `POST /api/connections/test` | **Working** | Up to 4 KB JSON with built-in provider ID, model ID and user key. Sends a fixed probe through that provider's Chat Completions API and returns success or a sanitized error. Does not save the key. The custom provider tests directly in the browser. |
| `POST /api/chat` | **Working** for the tested relay, **Partial** for live provider coverage | Up to 3,200 KB JSON. Accepts a masked message list, optional built-in provider/model/key and one optional inline JPEG on the latest user message. Separately limits combined text to 256 KiB. It checks inline JPEG format, dimensions and metadata markers. It cannot verify that pixels were correctly redacted. Server-configured OpenAI uses Responses with `store: false`. Server-configured Gemini and built-in user-key providers use Chat Completions. The relay returns newline-delimited JSON deltas and a terminal status. Request data is handled in process memory and forwarded to the chosen provider. |

The Vite server separately serves English and Hindi OCR assets. Those are static GETs, not chat endpoints. The custom OpenAI-compatible path bypasses Express and sends its credentials and masked payload to the endpoint selected in Settings.

## 5. Detection methods

| Data type | Status | Method and limits |
| --- | --- | --- |
| Aadhaar | **Partial** | Text uses a labeled field or an Indian 12-digit pattern, without requiring a checksum. Images join OCR words on each line, accept spaced or hyphenated shapes and some OCR lookalikes, and use Verhoeff only as an uncertainty signal. Illegible, badly split or missed text can still require manual correction. |
| PAN and IFSC | **Partial** | Labeled fields and format patterns. Statement OCR can recognize an IFSC shape when its label is unreadable. These checks do not verify identity, bank ownership or authenticity. |
| Passport, certificate, folio and employee IDs | **Partial** | Labeled text fields, including full-width separators. Image scans use structured OCR and field review. Passport review includes machine-readable lines and portrait coverage. There is no general international ID verifier. |
| Account numbers, IBAN and card numbers | **Partial** | Labeled fields for accounts and IBAN. Unlabeled card-like runs use a Luhn check. There is no account ownership, IBAN checksum or banking lookup. |
| Money and shares | **Partial** | Labeled fields such as balance and net pay, certificate and share labels. Bank statement OCR also recognizes certain currency-prefixed values when their labels are unreadable. Free-form amounts outside that context are not generally classified. |
| Secrets | **Partial** | Common labeled credentials, selected token prefixes, JWT-shaped strings and private-key blocks. Unknown formats and unlabeled credentials can be missed. |
| Email and phone | **Partial** | Email pattern plus labels. Unlabeled phone recognition targets Indian mobile formats. Labels can catch other lengths and formats, but there is no international phone parser. |
| Names | **Partial** | Text combines labels, Wink's English proper-noun analysis, introduction patterns, context and a small seed list. Text rules cover labelled Hindi names and common introductions. OCR adds limited local-script name and label handling for identified cards. Lowercase unknown names can be missed, and organizations can be over-masked. |
| Addresses, birth dates, other dates and gender | **Partial** | Balanced enables labeled addresses and birth dates, a limited street-address pattern, and supported dates near birth cues. Strict adds other recognized dates and gender. OCR uses Strict on recognized IDs and adds selected Hindi labels and issue-date layout checks. |
| Faces and QR | **Partial** | MediaPipe face bounding boxes and jsQR detections. No recognition of the represented person, and missed, tiny, occluded or distorted regions still need review. |
| Booking references and ticket codes | **Partial** | Text covers supported PNR, booking and admission labels. Ticket OCR finds contextual name and contact fields. A ticket-code ONNX model proposes QR and barcode boxes, and local image checks refine them. Unfamiliar or illegible layouts can require review. |
| Manual masking | **Working** | Exact-text rules in the current draft or document, plus editable solid boxes for images. Text match corrections are limited by `canCorrect()`. Identifiers, financial types and secrets cannot be excluded through it. |

## 6. Image masking

| Feature | Status | Implementation |
| --- | --- | --- |
| Local OCR | **Partial** | `scanImage()` decodes with `createImageBitmap()`, flattens transparency onto white and caps the longest side at 1,800 pixels. The allowed file types are PNG, JPEG and WebP, up to 10 MiB. Tesseract runs in a local WASM worker with self-hosted data. The first pass uses English and Hindi. Recovery uses English with larger grayscale, contrast-enhanced and quarter-turn variants. OCR boxes are mapped to the original canvas using inverse transforms. |
| Local field detector | **Partial** | `fieldModel.ts` stretches the decoded image to 640×640, converts RGB pixels to float CHW scaled to 0–1 and runs ONNX Runtime Web on local CPU/WASM. `fieldBoxes.ts` accepts winning class probabilities at 0.45, maps the normalized boxes back to the review canvas, pads them by 5% per edge with a 2px minimum and clips them to the frame. Its boxes are added to the OCR and visual masks. A model failure blocks sending. [Model notice](frontend/public/licenses/veil-id-model/NOTICE.md) |
| Confidence and review gates | **Working in tested cases** | `inspectImageQuality()` checks native dimensions, edge sharpness, contrast, highlights and reliable OCR words. Clear and caution cases require review and confirmation. A retake blocks sending and JPEG export, including for an image with no recognized ID. Known field locations must stay covered. An unresolved field with a detected value cannot be marked absent. When a location is unknown, the user must confirm a newly drawn or adjusted box. The exporter independently checks box bounds and coverage. |
| Face and QR processing | **Partial** | `findImageVisuals()` runs BlazeFace at a 0.5 detection threshold and pads face boxes. It tries overlapping image crops if the full frame yields no faces. jsQR locates codes by corners and clears found codes in a scratch buffer so it can check for further codes, up to 16 iterations. |
| Preview and export | **Working** | `ImageReview.tsx` supports pointer drag, box selection, numeric edits, removal and explicit confirmation. `renderMaskedImage()` paints opaque black pixels at canvas resolution. `exportMaskedImage()` makes a new JPEG at quality 0.85, strips JPEG APP/comment metadata and limits the export to 2 MiB. Closing the review while encoding prevents a send. |

## 7. Privacy modes

| Mode | Status | What is enabled |
| --- | --- | --- |
| Basic | **Working** | Supported identifiers, financial details, secrets, email addresses and phone numbers. |
| Balanced | **Working** | Default. Basic plus names, addresses and birth dates. |
| Strict | **Working** | Balanced plus gender and other detected dates. Every send opens review. |

Any mode opens review for attachments or uncertain text. All recognized IDs use Strict text checks, plus the image-level face and QR detectors. Other image attachments must be reattached if the selected mode changes before sending.

## 8. Data, storage and keys

| Data | Status | Location and lifetime |
| --- | --- | --- |
| Drafts and original attachments | **Working** as local processing | React state in the tab. Text extraction is in memory. An unsent image holds a decoded canvas, filename, boxes and counts. OCR results are transient and the OCR worker terminates after the scan. Removing or sending the attachment clears the draft image reference. |
| Text restoration vault | **Working** | A separate `Map` per chat. Values are hidden by default in the privacy UI. The browser reads the mapping to render matching tags. It does not put the vault in the model request. |
| Optional saved chats | **Working** | Off by default. When enabled, browser localStorage stores sanitized turns and the privacy mode. The serializer scans text again with Strict and all known values, preserves placeholders, uses generic attachment names, and omits the vault, drafts, images, manual rules and unfinished replies. Old-format snapshots are removed and rewritten after the name model loads. Turning History off removes the saved collection. [Snapshot rules](frontend/src/privacy/savedHistory.ts) |
| User-entered keys | **Working** | `modelConnections.ts` keeps ordinary keys in browser sessionStorage and remembered keys in localStorage, both as JSON. Remembered keys are unencrypted. Session storage survives reload in the current tab. Remove in Settings deletes the stored connection. Built-in credentials are sent to the local relay and onward as provider authentication. Custom credentials are sent directly to the selected endpoint. |
| Server key and provider retention | **Partial** | Server configuration supplies the optional Gemini or OpenAI key to process memory. Gemini takes precedence when both are configured. The project does not implement provider-side deletion, server account storage or encrypted browser vaults. Provider data handling depends on the endpoint and provider policy. |

## 9. AI models and demo

| Option | Status | Actual route |
| --- | --- | --- |
| Local demo | **Working** | `demoReply()` returns deterministic examples on-device. It demonstrates text restoration and has no model call or image support. |
| Server-configured Gemini | **Partial** | The Chat Completions route is covered by a mock relay test. The default model ID in the code is `gemini-3.1-flash-lite`. These audit runs did not use live credentials. |
| Server-configured OpenAI | **Partial** | The Responses route is implemented and was tested end to end against a mock provider. The default model ID is `gpt-5-mini` if server configuration does not supply a model. Live credential and model access were outside this audit. |
| User-key OpenAI, Gemini, Groq and Claude | **Partial** | Settings provides provider-specific key and model fields and a Test action. The relay routes the selected model to its configured Chat Completions URL. The client does not discover model capabilities or verify vision support before sending. A live call requires real provider configuration. |
| Other OpenAI-compatible | **Partial** | Direct browser request with a custom endpoint, CORS support and a compatible stream format. Loopback can use HTTP. Image acceptance depends on the endpoint and selected model. |

## 10. Tests and latest results

| Check | Status | Result |
| --- | --- | --- |
| Frontend unit tests | **Working** | 32 passed. Coverage includes local OCR, field and box validation, placeholder restoration, saved history, masked exports and JPEG metadata stripping. |
| Backend unit tests | **Working** | 3 passed. Coverage includes JPEG validation and the mocked OpenAI Responses and server-configured Gemini relay paths. |
| Build and lint | **Working** | Frontend TypeScript and Vite build and lint passed. Vite still warns about large chunks, including the deferred name model. |
| Browser regressions | **Working in tested cases** | The PAN restoration and follow-up regression passed, as did five ticket-review scenarios. |
| Live providers and other devices | **Partial** | The latest audit used fictional fixtures, headless Chrome and a loopback mock. Live provider retention, real portraits and broader browser/device coverage were outside the audit. |

Run `npm test` in both `frontend/` and `backend/`. Run `npm run lint` and `npm run build` in `frontend/`.

### Latest fictional audit

| Measure | Previous result | Latest result |
| --- | ---: | ---: |
| Automatic text coverage, 300 prompts across three modes | 1,528/1,740 | 1,740/1,740 |
| Typed sends with an original at the mock provider | 8/45 | 0/45 |
| Document sends with an original at the mock provider | 8/54 | 0/52 |
| Image fields fully covered automatically | 1,051/1,303 (80.7%) | 1,070/1,303 (82.1%) |
| Exportable image previews with an incomplete field | 15/87 | 0/74 |
| Bank statement fields fully covered automatically | 48/72 (66.7%) | 56/72 (77.8%) |
| Exportable bank statements with an incomplete field | 5/12 | 0/12 |

Of the 92 document fixtures, 52 could be sent and 40 were blocked, including two with explicit invisible-text operators. Booking references were masked in saved history, including a migrated v2 snapshot. Masked Copy, Share and Download excluded a fictional email introduced by the mock after local rescanning. [Text, document and storage evidence](docs/evidence/privacy-audit/README.md)

The 210-image batch measured automatic coverage and local export eligibility. All 15 previously incomplete cases were replayed through review. The exact JPEG received by the mock covered every annotated private field in all 15. One Aadhaar case needed explicit review of a local-script field even though its automatic boxes covered the annotation. A separate bank control rejected an unrelated or partial box, permitted full coverage after confirmation, and blocked again after the box was shrunk. [Image tables, browser checks and fictional examples](docs/evidence/image-send-gate/README.md)

The automatic previews still missed or partly covered 233 annotated fields. Seventy images required retakes, including six bank statements. Another 66 required explicit field review. The 0/74 result is limited to this fictional corpus. A separate 14-example name test still missed one unlabeled lowercase name and measured exact-span F1 of 95.2%.

The ticket detector evaluation is a separate synthetic experiment. Its held-out browser split covered 185/187 private fields, with two misses flagged for review. The earlier Parts A, B and C use different fixtures and denominators. [Ticket evaluation](docs/evidence/tickets/README.md)

## 11. Known problems and unfinished features

- **Partial — Automatic detection.** The latest image audit found no incomplete mask among 74 eligible exports, but 233 annotated fields were incomplete across the automatic previews. A missing field with no reliable location still needs human review. The older handoff evidence shows historical failures on a different corpus.
- **Partial — On-screen counts.** The privacy popover counts text mappings. Image boxes are counted separately in the attachment and turn UI. Overlapping boxes can inflate the image count relative to the number of unique private details.
- **Partial — Reply actions.** Ordinary Copy uses restored text. Masked Copy, Share and Download rescan returned text locally, keep existing placeholders, and suppress uncertain exports. The new-email mock regression passed. Unrecognized sensitive text can still escape detection.
- **Partial — Model status.** Server readiness confirms a configured client. Live provider capabilities and image support depend on the selected model. Saved provider connections can still fail at request time.
- **Partial — Remembered keys.** The UI warns that remembered keys are stored unencrypted in localStorage. The default uses sessionStorage. Saved chat mappings stay in tab memory.
- **Not built — Scanned PDFs and reversible image pixels.** PDFs must have selectable text. Solid masks are permanent in the outgoing JPEG. The browser can restore separately confirmed PAN, Aadhaar and name values in a text reply.
- **Not built — Accounts, sync and production operations.** The repository has no authentication, cloud chat history, public deployment configuration or production rate limiting. Reply votes are local turn state. Settings can link to an external feedback page when configured.

## 12. The Aadhaar bug

The original OCR trace for the first report is unavailable, so the exact initial miss for each field cannot be reconstructed. The later local checks on the supplied image separated scanner coverage from privacy-mode behavior.

| Field | Status | Cause and relevant code |
| --- | --- | --- |
| Aadhaar number | **Partial** overall | A shallow OCR pass can miss or split digits. `locateImageText()` now joins words on each line before applying the image-specific 12-character shape. The checksum affects uncertainty, and the scan also checks enlarged and rotated copies. A known ID without a located number requires a manual ID box. [Region detection](frontend/src/attachments/imageRegions.ts) · [Scan and review gate](frontend/src/attachments/imageMasking.ts) |
| Hindi and English name | **Partial** overall | An unlabeled name needs usable OCR plus a name rule. The prose detector uses English model features. Aadhaar image logic adds limited Hindi label and neighboring-name heuristics. The later baseline on this image covered both name lines. [Name detector](frontend/src/privacy/nameDetection.ts) · [OCR region rules](frontend/src/attachments/imageRegions.ts) |
| Date of birth | **Partial** overall | Older rules required Strict for birth dates. Balanced now recognizes birth dates in text, and image scanning uses Strict for recognized IDs in all modes. The review requires an explicit resolution when no birth-date region is located. [Privacy-mode rules](frontend/src/privacy/privacy.ts) |
| Face | **Partial** overall | The previous full-frame BlazeFace scan returned no box for the small portrait. `findFaces()` now retries on overlapping crops when the full-frame scan finds no faces and pads the resulting box. [Visual detection](frontend/src/attachments/imageVisuals.ts) |
| Issue date | **Partial** overall | Full-image OCR missed the small vertical printing. `locateIssueDates()` now checks labeled dates across OCR passes. A targeted scan beside a detected portrait can cover a narrow high-contrast text column when the date cannot be read. [Image scan](frontend/src/attachments/imageMasking.ts) · [Issue-date and text-column logic](frontend/src/attachments/imageRegions.ts) |
| Printed instructions | **Partial** overall | OCR errors in individual notice lines could get classified as names. `findPrintedNotices()` groups recognized, aligned notice lines and suppresses overlapping name guesses. The Aadhaar number rule remains active. [Notice-region logic](frontend/src/attachments/imageRegions.ts) |

## Historical Part A fictional-card verification

- **A1 — Partial.** Recognized IDs apply the same image-text rules in all modes. Missing ID number, holder name, birth date, portrait, QR code or PAN signature requires a manual box or an explicit absence confirmation. The low-resolution fixture escaped ID recognition in all three modes. Signatures without OCR text, synthetic portraits and other missed regions can still require manual coverage.
- **A2 — Working.** All mode tests passed. Basic masks email and phone. Balanced adds addresses and birth dates. Strict retains other detected dates, gender and review on every send.
- **A3 — Working in the tested flows.** Unit tests verify that snapshots omit restoration values, drafts, original attachment names and image payloads. Existing placeholders stay reserved when a saved chat is reopened. The unencrypted key reminder appears next to the remember option.
- **A4 — Partial.** Five cards covered clear, tilted, blurry, glare and low-resolution conditions across three layouts and all three modes. Fully covered automatically out of 15 cases for each annotation type were ID number 9, birth date 9, gender 9, mobile 9, QR code 6, name 0, address 0 and face 0. Partial coverage counts as a miss. The 15 reviewed exports depended on manual boxes taken from the fictional ground-truth annotations. [Coverage matrix and JPEG exports](docs/evidence/part-a/README.md)
- **A5 — Passed.** The browser exercised typed text, a document, a fictional PAN image with manual signature review, a mode change in a multi-turn chat, and a broken image. The loopback mock verified that every captured request body excluded planted originals. The broken image produced zero new requests. Browser checks also verified that legacy data was removed, new snapshots excluded planted originals and the app made zero external requests. [Browser regression test](frontend/scripts/part-a-requests.mjs)

The A4 audit compared 162 project and test files against two known source-image fingerprints and found no exact copies. Git history listed placeholder document illustrations and provider logos among the image and PDF paths checked. The audit did not attempt to identify altered copies embedded in unrelated screenshots. These results describe fictional cards.

## Historical Parts B and C verification

### Automatic coverage

The comparison used the frozen Part A build, the ONNX model alone, and the updated scanner with both paths. Ground-truth annotations were used only to score the output. Counts require full sampled polygon coverage and include previews that the quality gate blocked. Two baseline scans could read no text safely and count as misses. [Every missed field by image, handoff previews and timing](docs/evidence/part-bc/README.md)

| Fictional test group | Existing | Model alone | Combined |
| --- | ---: | ---: | ---: |
| Five A4 cards | 14/40 | 38/40 | 39/40 |
| All 72 held-out test images | 159/540 (29.4%) | 486/540 (90.0%) | 502/540 (93.0%) |

On the five A4 cards, the combined scanner missed only the address on the low-resolution card. That card and the blurry card both required retakes. Across all 72, the 38 combined misses were 12 addresses, 12 signatures, 6 dates of birth, 3 names, 2 mobile numbers, 1 ID number, 1 gender field and 1 QR code.

### Why A4 missed names, addresses and faces

- **Names.** OCR read several names on clear cards. All-caps English OCR fell outside an earlier bilingual name pairing rule. On the clear fixture, existing name boxes covered about 59% of the annotated field. On the tilted fixture they covered about 91%. Both failed the full-field check. The rule now allows uppercase for paired names and pads localized name boxes.
- **Addresses.** OCR read street and postal text on the clear fixture. Some words were treated as names and left gaps across the multiline address. The existing masks covered about 73% of the clear address and 65% on the tilted card. The updated OCR rules join labeled and nearby address rows. On the blurry and low-resolution fixtures, sparse or fragmented OCR still limits what the rules can recover. The mapped boxes on clear and tilted cards landed on the intended text, with no systematic coordinate error found.
- **Faces.** BlazeFace found a face on the full-size 512px public-domain photographic control. It missed the same face when placed in a 24×24px region on a 512px canvas, so the failures extend to photographs at small face sizes. The ONNX field model covered all 72 annotated portraits on the fictional set. Real ID photos, a diverse set of real faces, and low-light or occluded real portraits remain untested. [Photograph provenance](https://scikit-image.org/docs/0.26.x/api/skimage.data.html#skimage.data.astronaut) · [Local control results](docs/evidence/part-bc/face-control.json)

### Part B — Working integration, partial automatic masking

- The ONNX model and its runtime assets load from Veil's origin. The Chrome run averaged 1,319ms for cold initialization and 397ms for warm inference and decoding. The model file is 15.4 MB.
- On 36 validation images, the unpadded detector matched 261/270 fields at cutoff 0.25 with 19 extra boxes, 260/270 at 0.35 with 15 extras, and 259/270 at 0.45 with 13 extras. Matching used the annotated class and IoU of at least 0.50. The validation result supports trying 0.35 for one additional birth date at the cost of two extra boxes. Production still uses 0.45.
- The combined pipeline fully masked 3 of the 5 supplied handoff fixtures. The tilted Aadhaar still missed part of its address even though export was enabled. The partly covered Aadhaar missed name, birth date and gender. Its export was blocked. [Handoff field comparison and local previews](docs/evidence/part-bc/README.md#five-supplied-handoff-images)

### Part C — Working in tested cases

- The 72 scans produced 39 clear, 21 caution and 12 retake decisions. Chrome confirmed that clear and caution previews required user confirmation, and that a low-resolution Aadhaar image and an unrecognized 96×64 image could not be sent. Blocking the local detector asset also prevented sending. These checks made zero external requests or relay POSTs.
- Verification passed 19 frontend tests, 2 backend tests, frontend lint, the production build and all six mocked-provider browser checks. No real ID was used. [Quality gate screenshots and browser results](docs/evidence/part-bc/README.md#quality-gate-and-face-control)
