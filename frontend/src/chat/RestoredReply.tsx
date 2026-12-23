import { useState } from "react"
import { replyParts, type Vault } from "../privacy/privacy"

export function RestoredReply({
  text,
  vault,
  streaming,
}: {
  text: string
  vault: Vault
  streaming: boolean
}) {
  const [inspected, setInspected] = useState<number | null>(null)

  return replyParts(text, vault, streaming).map((part, index) => {
    if (!part.tag) return part.text
    const expanded = inspected === index
    return (
      <span className="restored-detail" key={index}>
        <button
          type="button"
          className="restored-value"
          aria-label={part.text + ", show the placeholder used by the AI"}
          aria-expanded={expanded}
          onClick={() => setInspected(expanded ? null : index)}
        >
          {part.text}
        </button>
        {expanded && (
          <span className="restored-source">
            AI returned <code>{part.tag}</code>
          </span>
        )}
      </span>
    )
  })
}
