# Veil

Veil is a browser-based chat app that replaces detected personal details with placeholders before sending a message. You can review the masked text and restore values locally in replies. The frontend also includes a local demo for trying the interface without an API key.

## Project structure

```text
frontend/
  src/
    attachments/    File guide and browser-side extraction
    chat/           Composer, reply actions, and chat scrolling
    privacy/        Masking rules and privacy popover
    styles/         Workspace and conversation styles
  public/           Veil logo and sample document illustrations
backend/
  src/              Express routes and OpenAI streaming relay
  .env.example      Backend configuration template
training/           Detector training scripts and recorded metrics
handoff/            Model card and fictional test samples
docs/evidence/      Training evidence and masking evaluation results
```

[Implementation report](VEIL_REPORT.md) · [Evidence and coverage limits](docs/evidence/README.md)

## Run the frontend

Use Node.js 24 or newer. From the project root:

```sh
cd frontend
npm ci
npm run dev
```

Open [http://127.0.0.1:4317](http://127.0.0.1:4317). Try a sample prompt to see the masking preview and local demo reply. Run `npm run lint` to check the frontend and `npm run build` to build it. Use `npm run preview` to preview the build at [http://127.0.0.1:4173](http://127.0.0.1:4173).

## Connect a model

In a separate terminal, from the project root:

```sh
cd backend
npm ci
```

Run `npm start` from `backend`. In Veil, open **Settings → AI Models** to enter a key and model ID for Gemini, OpenAI, Groq, Claude or another OpenAI-compatible endpoint. Test the connection, save it, then pick it in **Settings → Chats → Default AI Model**. Keys stay in this tab’s browser session unless you choose **Remember on this device**. Gemini, OpenAI, Groq and Claude use the local relay. A custom base URL is contacted directly by the browser and must allow Veil's origin through CORS.

For a server-configured model, copy `.env.example` to `.env` inside `backend`. Set `GEMINI_API_KEY` for Gemini or `OPENAI_API_KEY` for OpenAI. Gemini takes precedence when both keys are set. Set `GEMINI_MODEL` or `OPENAI_MODEL` to override the corresponding default. Restart the backend after changing the file.

The API listens on [http://127.0.0.1:4318](http://127.0.0.1:4318). Vite forwards `/api` there during development and preview. If you change the backend port, update the proxy target in `frontend/vite.config.ts`. A separate static deployment needs its web server to route `/api` to the backend.

## Masking and backend flow

1. **Scan on the device.** The browser extracts text from text-based PDF, TXT and Markdown files. It scans the draft with local rules and the bundled English Wink model. Basic masks supported identifiers, financial details, secrets, email addresses and phone numbers. Balanced adds names, addresses and birth dates. Strict adds gender and other detected dates and requires review before every send. A pending or failed scan blocks sending. Uncertain findings require review.
2. **Redact images on the device.** PNG, JPEG and WebP images use locally served Tesseract English and Hindi OCR assets. Recognized IDs use Strict image-text rules in all modes. Veil checks enlarged and rotated versions for ID numbers and masks Aadhaar-shaped numbers even when a checksum fails. It scans locally for faces and QR codes. When required ID fields are missing, the user assigns a box or confirms that the field is absent. Detected sensitive areas must stay covered. Confirmation exports a new raster JPEG with metadata removed. Image sending requires a vision-capable model. Original file data and OCR stay in the browser. The bundled face model is [Google MediaPipe BlazeFace Short Range](https://github.com/google-ai-edge/mediapipe/tree/master/mediapipe/tasks/web/vision).
3. **Send the reviewed result.** Express receives the masked text and, for an image message, the redacted JPEG only. Earlier complete turns are rescanned before being included as context. Turns with uncertain historical text are omitted and previous images are not retransmitted. The relay validates the JPEG envelope, uses the selected provider’s image input format, and never logs keys or message bodies. The server-configured OpenAI path uses Responses image parts. Provider keys saved in Settings use the built-in Chat Completions routes, and a custom OpenAI-compatible endpoint still uses direct browser requests.
4. **Stream and restore locally.** The relay streams newline-delimited JSON. Veil buffers partial placeholders and restores complete, known tags using the current chat’s local mapping. Mappings are separate per chat and hidden in Privacy until revealed. Chat History saves sanitized turns with placeholders. The restoration mapping, drafts and images stay in memory.

The name model is English and uses a small name seed plus contextual rules. Unknown names, handwriting, other scripts and nontext content can be missed. Basic intentionally leaves names, email addresses and phone numbers outside automatic masking. Review the masked output or mark additional sections before sending.

Run npm test in both frontend and backend for the synthetic detector, placeholder, image-format and relay checks. The frontend test reports exact-span precision/recall counts, F1, false matches, misses and warm scan timing.

Set `VITE_FEEDBACK_URL` in the frontend environment before building to enable the Feedback tab.
