import {
  requestCompatible,
  type ChatMessage,
  type Connection,
  type Provider,
} from "../lib/modelConnections"
import { withoutPartialPlaceholder } from "../privacy/privacy"

export async function streamChat(
  messages: ChatMessage[],
  signal: AbortSignal,
  onText: (text: string) => void,
  configured?: { provider: Provider; connection: Connection }
) {
  const direct = configured?.provider === "other"
  const response = direct
    ? await requestCompatible(configured.connection, messages, true, signal)
    : await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages,
          connection: configured && {
            provider: configured.provider,
            key: configured.connection.key,
            model: configured.connection.model,
          },
        }),
        signal,
      })
  if (!response.ok)
    throw new Error(
      (await response.json().catch(() => ({}))).error ||
        "Unable to reach the chat service."
    )
  if (!response.body) throw new Error("The model returned an empty stream.")
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = "",
    output = "",
    complete = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        const data = direct
          ? line.startsWith("data:")
            ? line.slice(5).trim()
            : ""
          : line.trim()
        if (!data) continue
        if (data === "[DONE]" && direct) {
          complete = true
          continue
        }
        let event
        try {
          event = JSON.parse(data)
        } catch {
          throw new Error("The model returned an unreadable reply.")
        }
        if (direct) {
          if (event.error)
            throw new Error("The endpoint interrupted the reply.")
          const choice = event.choices?.[0]
          const delta = choice?.delta?.content ?? choice?.delta?.refusal
          if (typeof delta === "string" && delta) {
            output += delta
            onText(withoutPartialPlaceholder(output))
          }
          if (choice?.finish_reason) complete = true
          continue
        }
        if (event.error) throw new Error(event.error)
        if (typeof event.delta === "string") {
          output += event.delta
          onText(withoutPartialPlaceholder(output))
        }
        if (event.done) complete = true
      }
    }
    const visible = withoutPartialPlaceholder(output)
    if (!complete || !visible.trim())
      throw new Error("The reply ended early. Please try again.")
    return visible
  } finally {
    reader.releaseLock()
  }
}
