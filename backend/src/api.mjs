import express from "express";
import OpenAI from "openai";

const providerURLs = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  claude: "https://api.anthropic.com/v1",
};
const instructions =
  "Answer the user directly. Personal details may appear as placeholders such as [EMAIL_1]. Preserve them exactly wherever those details belong in your reply.";

const imagePrefix = "data:image/jpeg;base64,";
const maxImageBytes = 2 * 1024 * 1024;
export function validMaskedImage(value) {
  if (typeof value !== "string" || !value.startsWith(imagePrefix)) return false;
  const encoded = value.slice(imagePrefix.length);
  if (
    encoded.length > 4 * Math.ceil(maxImageBytes / 3) ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
  )
    return false;
  const image = Buffer.from(encoded, "base64");
  if (
    image.length > maxImageBytes ||
    image.toString("base64") !== encoded ||
    image[0] !== 0xff ||
    image[1] !== 0xd8 ||
    image.at(-2) !== 0xff ||
    image.at(-1) !== 0xd9
  )
    return false;
  let dimensions = false;
  for (let offset = 2; offset + 3 < image.length;) {
    const marker = image[offset + 1];
    if (
      image[offset] !== 0xff ||
      (marker >= 0xe0 && marker <= 0xef) ||
      marker === 0xfe
    )
      return false;
    const length = image.readUInt16BE(offset + 2);
    const next = offset + 2 + length;
    if (length < 2 || next > image.length) return false;
    if (marker === 0xc0) {
      if (length < 8) return false;
      const height = image.readUInt16BE(offset + 5);
      const width = image.readUInt16BE(offset + 7);
      dimensions = height > 0 && width > 0 && height <= 1800 && width <= 1800;
    }
    if (marker === 0xda) return dimensions && next < image.length - 2;
    offset = next;
  }
  return false;
}

function connectionClient(connection) {
  if (
    !connection ||
    !Object.hasOwn(providerURLs, connection.provider) ||
    typeof connection.key !== "string" ||
    !/^[\x21-\x7e]{1,512}$/.test(connection.key) ||
    typeof connection.model !== "string" ||
    !/^[\w./:-]{1,160}$/.test(connection.model)
  )
    return null;

  return new OpenAI({
    apiKey: connection.key,
    baseURL: providerURLs[connection.provider],
    maxRetries: 0,
    timeout: 90000,
    logLevel: "off",
  });
}

function providerError(error, fallback) {
  if (error.status === 401 || error.status === 403)
    return "The provider rejected the API key or its permissions.";
  if (error.status === 404)
    return "The provider could not find the selected model.";
  if (error.status === 429)
    return "The provider rate or usage limit was reached.";
  return fallback;
}

function sameOrigin(req, res, next) {
  const origin = req.headers.origin;
  if (
    origin &&
    origin !== "http://" + req.headers.host &&
    origin !== "https://" + req.headers.host
  )
    return res
      .status(403)
      .json({ error: "Use the Veil app to send a message." });
  next();
}

export function createApi({ client, model, provider = "openai" }) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/status", (_req, res) =>
    res.json({ ready: Boolean(client), model }),
  );
  router.post(
    "/connections/test",
    sameOrigin,
    express.json({ limit: "4kb" }),
    async (req, res) => {
      const connection = connectionClient(req.body);
      if (!connection)
        return res
          .status(400)
          .json({ error: "Enter a valid API key and model ID." });
      const abort = new AbortController();
      res.on("close", () => abort.abort());
      try {
        await connection.chat.completions.create(
          {
            model: req.body.model,
            messages: [{ role: "user", content: "Reply with OK." }],
          },
          { signal: abort.signal, timeout: 18000 },
        );
        res.json({ ready: true });
      } catch (error) {
        if (!abort.signal.aborted)
          res.status(502).json({
            error: providerError(
              error,
              "The connection test failed. Check the model ID and API key.",
            ),
          });
      }
    },
  );
  router.post(
    "/chat",
    sameOrigin,
    express.json({ limit: "3200kb" }),
    async (req, res) => {
      const configured = req.body?.connection;
      const selectedClient = configured ? connectionClient(configured) : client;
      if (configured && !selectedClient)
        return res
          .status(400)
          .json({ error: "Check the API key and model ID in Settings." });
      if (!selectedClient)
        return res
          .status(503)
          .json({ error: "Add the server API key to connect your model." });
      const messages = req.body?.messages;
      if (
        !Array.isArray(messages) ||
        !messages.length ||
        messages.length > 200 ||
        messages.at(-1)?.role !== "user" ||
        messages.some(
          (m, index) =>
            !m ||
            !["user", "assistant"].includes(m.role) ||
            typeof m.content !== "string" ||
            !m.content.trim() ||
            (m.image !== undefined &&
              (index !== messages.length - 1 || !validMaskedImage(m.image))),
        ) ||
        messages.reduce(
          (bytes, message) => bytes + Buffer.byteLength(message.content),
          0,
        ) >
          256 * 1024
      ) {
        return res.status(400).json({
          error:
            "Send a valid masked message or a supported masked JPEG. The conversation may be too long.",
        });
      }
      const abort = new AbortController();
      res.on("close", () => abort.abort());
      try {
        if (configured || provider === "gemini") {
          const stream = await selectedClient.chat.completions.create(
            {
              model: configured?.model ?? model,
              messages: [
                { role: "system", content: instructions },
                ...messages.map(({ role, content, image }) => ({
                  role,
                  content: image
                    ? [
                        { type: "text", text: content },
                        { type: "image_url", image_url: { url: image } },
                      ]
                    : content,
                })),
              ],
              stream: true,
            },
            { signal: abort.signal },
          );
          res.type("application/x-ndjson");
          res.flushHeaders();
          let complete = false;
          for await (const chunk of stream) {
            const choice = chunk.choices[0];
            const delta = choice?.delta?.content ?? choice?.delta?.refusal;
            if (delta) res.write(JSON.stringify({ delta }) + "\n");
            if (choice?.finish_reason) complete = true;
          }
          if (!complete) throw new Error("Interrupted stream");
          res.end('{"done":true}\n');
          return;
        }
        const stream = await client.responses.create(
          {
            model,
            input: messages.map(({ role, content, image }) => ({
              role,
              content: image
                ? [
                    { type: "input_text", text: content },
                    { type: "input_image", image_url: image, detail: "auto" },
                  ]
                : content,
            })),
            store: false,
            stream: true,
            instructions,
          },
          { signal: abort.signal },
        );
        res.type("application/x-ndjson");
        res.flushHeaders();
        let complete = false;
        for await (const event of stream) {
          if (
            event.type === "response.output_text.delta" ||
            event.type === "response.refusal.delta"
          ) {
            res.write(JSON.stringify({ delta: event.delta }) + "\n");
          } else if (event.type === "response.completed") {
            complete = true;
          } else if (
            ["error", "response.failed", "response.incomplete"].includes(
              event.type,
            )
          ) {
            throw new Error("Incomplete response");
          }
        }
        if (!complete) throw new Error("Interrupted stream");
        res.end('{"done":true}\n');
      } catch (error) {
        if (abort.signal.aborted) return;
        const message =
          messages.at(-1)?.image && [400, 415, 422].includes(error.status)
            ? "This model rejected the image. Choose a vision-capable model."
            : providerError(
                error,
                "The model connection was interrupted. Check the server configuration and try again.",
              );
        if (res.headersSent) res.end(JSON.stringify({ error: message }) + "\n");
        else res.status(502).json({ error: message });
      }
    },
  );
  router.use((err, _req, res, _next) =>
    res.status(err.status || 400).json({
      error:
        "The chat request could not be read. Shorten the conversation and try again.",
    }),
  );
  return router;
}

export function configuredApi() {
  if (process.env.GEMINI_API_KEY) {
    const provider = "gemini";
    const model = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
    const client = connectionClient({
      provider,
      model,
      key: process.env.GEMINI_API_KEY,
    });
    return createApi({ client, model, provider });
  }

  const client = process.env.OPENAI_API_KEY
    ? new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
        maxRetries: 0,
        timeout: 90000,
        logLevel: "off",
      })
    : null;
  return createApi({ client, model: process.env.OPENAI_MODEL || "gpt-5-mini" });
}
