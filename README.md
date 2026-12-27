<p align="center">
  <img src="docs/readme/veil-banner.svg" width="1200" alt="Veil, browser-side masking for AI chat with text, documents and images">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a>
  · <a href="#see-veil-in-action">Screenshots</a>
  · <a href="#how-masking-works">How it works</a>
  · <a href="#fictional-test-results">Test results</a>
  · <a href="VEIL_REPORT.md">Implementation report</a>
</p>

Veil scans what you type or attach, replaces detected personal details with placeholders, and lets you inspect the result before sending. When the model returns a known placeholder, Veil restores its value in your browser. **Local demo** works without an API key.

## See Veil in action

![Veil showing a restored fictional reminder and the masked message sent to the mock model](docs/readme/chat-restoration.png)

The chat shows the restored reply. **View masking** shows the placeholders used in the exchange.

| Privacy controls | Document preview |
| :--- | :--- |
| [![Privacy popover showing a detected email hidden by default](docs/readme/draft-privacy.png)](docs/readme/draft-privacy.png) | [![Document review showing the masked text and an Original tab](docs/readme/document-review.png)](docs/readme/document-review.png) |
| Inspect detected fields, change the privacy mode, or manually mask a missed detail. | Compare extracted text with the masked version and edit it before sending. |

<details>
<summary><strong>Image review and the Send gate</strong></summary>

![Veil’s image review with Send disabled pending a fictional bank balance check](docs/readme/image-send-gate.png)

Review or add solid boxes before sending. A known uncovered area keeps **Send masked image** disabled. Editing a confirmed box requires another check. [Fictional bank statements before and after masking](docs/evidence/image-send-gate/bank-before-after.png)

</details>

All examples use fictional data. The screenshots use a local mock model.

## Quick start

Use **Node.js 24+** and npm. Run each block in a separate terminal from the repository root.

**Frontend**

```sh
cd frontend
npm ci
npm run dev
```

**Backend**

```sh
cd backend
npm ci
npm start
```

Open [Veil at localhost:4317](http://127.0.0.1:4317/). Vite proxies API requests to the [local relay on port 4318](http://127.0.0.1:4318/api/status). Select **Local demo** from the model menu to try text masking without a key.

<details>
<summary><strong>Connect an AI provider</strong></summary>

- In **Settings → AI Models**, add a key and model ID for Gemini, OpenAI, Groq, Claude, or an OpenAI-compatible endpoint. Select the saved connection from the composer’s model menu or **Settings → Chats**.
- To configure the relay, copy `backend/.env.example` to `backend/.env`, then set `GEMINI_API_KEY` or `OPENAI_API_KEY`. Gemini takes precedence if both are set. Use `GEMINI_MODEL` or `OPENAI_MODEL` to override the default, then restart the backend.
- Saving a key in Settings uses browser session storage by default. **Remember on this device** stores it unencrypted in local storage. A custom OpenAI-compatible endpoint receives requests directly from the browser and must allow Veil’s origin through CORS.
- Sending images requires a vision-capable model.

</details>

## How masking works

![Flow diagram showing detection and review in the browser, a placeholder sent to the model, and restoration back in the browser](docs/readme/masking-flow.svg)

| Mode | What Veil checks |
| :--- | :--- |
| **Basic** | Supported identifiers, booking references, financial details, secrets, email addresses and phone numbers |
| **Balanced** · default | Basic plus names, addresses and dates of birth |
| **Strict** | Balanced plus gender and other detected dates. Every send opens review. |

- **Text and documents.** Veil processes text-based PDFs, TXT and Markdown locally. Unreadable or scan-only PDFs and PDFs with explicit invisible-text content are blocked.
- **Images.** The browser uses Tesseract OCR and local detectors for PNG, JPEG and WebP. It paints solid redactions into a new JPEG and strips metadata before sending. Confirmed PAN, Aadhaar and name values can be sent as placeholders for use in the text reply.
- **History.** Restoration mappings are kept in memory per chat. Opt-in Chat History rescans and saves masked turns on the device. Masked Copy, Share and Download also rescan returned text.

**Review the preview.** Detection can miss unfamiliar layouts, hard-to-read fields, or names without enough context. [Detection limits and provider behavior](VEIL_REPORT.md)

## Fictional test results

| Check | Latest result |
| :--- | ---: |
| Typed messages exposing an original to the mock | **0 / 45** |
| Sent documents exposing an original to the mock | **0 / 52** |
| Previously incomplete image exports verified with the mock | **15 / 15 fully covered** |
| Exportable previews with an incomplete annotated field | **0 / 74** |
| Image fields fully covered automatically, across 210 images | **1,070 / 1,303** |

The image batch still needed manual review or retakes on other fixtures. These tests measure the fictional corpus. [Full image results](docs/evidence/image-send-gate/README.md) · [Text and document audit](docs/evidence/privacy-audit/README.md) · [Ticket detector evaluation](docs/evidence/tickets/README.md)

## Project map

| Path | Role |
| :--- | :--- |
| [`frontend/`](frontend/) | React, TypeScript and Vite UI, local scanning, review and restoration |
| [`backend/`](backend/) | Express relay for supported providers and streaming replies |
| [`training/`](training/) and [`handoff/`](handoff/) | Detector training, model documentation and fictional fixture samples |
| [`docs/evidence/`](docs/evidence/) | Audit methods, per-case results and verified exports |

Run `npm test` in both `frontend/` and `backend/`. Run `npm run lint` and `npm run build` in `frontend/`. Set `VITE_FEEDBACK_URL` before building to enable the optional Feedback tab.
