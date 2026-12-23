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
```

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

For a server-configured OpenAI connection, copy `.env.example` to `.env` inside `backend` and set `OPENAI_API_KEY` and optionally `OPENAI_MODEL`. Use **Model connection** in the composer's model menu to check it.

The API listens on [http://127.0.0.1:4318](http://127.0.0.1:4318). Vite forwards `/api` there during development and preview. If you change the backend port, update the proxy target in `frontend/vite.config.ts`. A separate static deployment needs its web server to route `/api` to the backend.

## How masking works

Veil reads text-based PDFs, TXT files, and Markdown in the browser. Original files, filenames, and placeholder mappings stay on the device. With a model connected, Veil sends the masked message and masked conversation history to the API. Review the preview before sending because detection can miss details. Chats stay in memory by default. Enabling Chat History saves sent chats and restoration values in this browser.

Set `VITE_FEEDBACK_URL` in the frontend environment before building to enable the Feedback tab.
