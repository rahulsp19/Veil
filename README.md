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

Copy `.env.example` to `.env` inside `backend`, then set `OPENAI_API_KEY`. You can also set `OPENAI_MODEL`. Run `npm start` from `backend`, then open **Model connection** in Veil and select **Check connection**.

The API listens on [http://127.0.0.1:4318](http://127.0.0.1:4318). Vite forwards `/api` there during development and preview. If you change the backend port, update the proxy target in `frontend/vite.config.ts`. A separate static deployment needs its web server to route `/api` to the backend.

## How masking works

Veil reads text-based PDFs, TXT files, and Markdown in the browser. Original files, filenames, and placeholder mappings stay on the device. With a model connected, Veil sends the masked message and masked conversation history to the API. Review the preview before sending because detection can miss details. Chat data is held in memory for the session.
