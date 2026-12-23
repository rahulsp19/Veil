import express from "express"
import OpenAI from "openai"

export function createApi({ client, model }) {
  const router = express.Router()
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store")
    next()
  })
  router.get("/status", (_req, res) =>
    res.json({ ready: Boolean(client), model })
  )
  router.post("/chat", express.json({ limit: "256kb" }), async (req, res) => {
    const origin = req.headers.origin
    if (
      origin &&
      origin !== "http://" + req.headers.host &&
      origin !== "https://" + req.headers.host
    ) {
      return res
        .status(403)
        .json({ error: "Use the Veil app to send a message." })
    }
    if (!client)
      return res
        .status(503)
        .json({ error: "Add the server API key to connect your model." })
    const messages = req.body?.messages
    if (
      !Array.isArray(messages) ||
      !messages.length ||
      messages.length > 200 ||
      messages.at(-1)?.role !== "user" ||
      messages.some(
        (m) =>
          !m ||
          !["user", "assistant"].includes(m.role) ||
          typeof m.content !== "string" ||
          !m.content.trim()
      )
    ) {
      return res
        .status(400)
        .json({
          error:
            "The conversation is empty or too long. Start a new chat and try again.",
        })
    }
    const abort = new AbortController()
    res.on("close", () => abort.abort())
    try {
      const stream = await client.responses.create(
        {
          model,
          input: messages.map(({ role, content }) => ({ role, content })),
          store: false,
          stream: true,
          instructions:
            "Answer the user directly. Personal details may appear as placeholders such as [EMAIL_1]. Preserve them exactly wherever those details belong in your reply.",
        },
        { signal: abort.signal }
      )
      res.type("application/x-ndjson")
      res.flushHeaders()
      let complete = false
      for await (const event of stream) {
        if (
          event.type === "response.output_text.delta" ||
          event.type === "response.refusal.delta"
        ) {
          res.write(JSON.stringify({ delta: event.delta }) + "\n")
        } else if (event.type === "response.completed") {
          complete = true
        } else if (
          ["error", "response.failed", "response.incomplete"].includes(
            event.type
          )
        ) {
          throw new Error("Incomplete response")
        }
      }
      if (!complete) throw new Error("Interrupted stream")
      res.end('{"done":true}\n')
    } catch (error) {
      if (abort.signal.aborted) return
      const message =
        error.status === 401
          ? "The provider rejected the server API key."
          : error.status === 429
            ? "The provider rate or usage limit was reached."
            : "The model connection was interrupted. Check the server configuration and try again."
      if (res.headersSent) res.end(JSON.stringify({ error: message }) + "\n")
      else res.status(502).json({ error: message })
    }
  })
  router.use((err, _req, res, _next) =>
    res
      .status(err.status || 400)
      .json({
        error:
          "The chat request could not be read. Shorten the conversation and try again.",
      })
  )
  return router
}

export function configuredApi() {
  const client = process.env.OPENAI_API_KEY
    ? new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
        maxRetries: 0,
        timeout: 90000,
      })
    : null
  return createApi({ client, model: process.env.OPENAI_MODEL || "gpt-5-mini" })
}
