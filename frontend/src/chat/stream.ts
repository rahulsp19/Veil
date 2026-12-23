export async function streamChat(
  messages: { role: string; content: string }[],
  signal: AbortSignal,
  onText: (text: string) => void
) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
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
        if (!line) continue
        const event = JSON.parse(line)
        if (event.error) throw new Error(event.error)
        if (typeof event.delta === "string") {
          output += event.delta
          onText(output)
        }
        if (event.done) complete = true
      }
    }
    if (!complete || !output)
      throw new Error("The reply ended early. Please try again.")
    return output
  } finally {
    reader.releaseLock()
  }
}
