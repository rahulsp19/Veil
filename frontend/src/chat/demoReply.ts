export async function demoReply(message: string, signal: AbortSignal) {
  await new Promise<void>((resolve) => window.setTimeout(resolve, 280))
  signal.throwIfAborted()
  if (/^\s*(hi|hello|hey)[!. ]*$/i.test(message))
    return "Hi! What can I help you with?"

  const placeholder = message.match(/\[[A-Z]+_\d+\]/)?.[0]
  if (/\bshort project review reminder\b/i.test(message) && placeholder)
    return (
      "Reminder for " +
      placeholder +
      ": please review the project materials before the next check-in and bring any questions or updates."
    )

  if (placeholder)
    return (
      "The masked message contained a placeholder. Veil restored the original value, " +
      placeholder +
      ", on your device. Compare it with the masked message in the privacy panel."
    )

  return "Your message is ready. This local demo shows how the conversation, reply controls, and privacy panel work."
}
