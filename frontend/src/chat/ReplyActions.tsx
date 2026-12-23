import { useId, useRef, useState } from "react"
import {
  Copy,
  Download,
  Ellipsis,
  ScanLine,
  Share2,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react"

export function ReplyActions({
  visibleReply,
  maskedReply,
  onInspect,
  feedback,
  onFeedback,
}: {
  visibleReply: string
  maskedReply: string
  onInspect: () => void
  feedback?: "up" | "down"
  onFeedback: (value: "up" | "down" | undefined) => void
}) {
  const [status, setStatus] = useState("")
  const menuId = useId()
  const menu = useRef<HTMLDivElement>(null)

  async function copy(text: string, success: string) {
    try {
      await navigator.clipboard.writeText(text)
      setStatus(success)
    } catch {
      setStatus("Clipboard unavailable. You can select the reply to copy it.")
    }
  }

  async function share() {
    if (!navigator.share) {
      await copy(maskedReply, "Masked reply copied for sharing.")
      return
    }
    try {
      await navigator.share({ title: "Veil reply", text: maskedReply })
      setStatus("Shared masked reply.")
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "AbortError")
        setStatus("Sharing is unavailable.")
    }
  }

  function download() {
    const url = URL.createObjectURL(
      new Blob([maskedReply], { type: "text/plain;charset=utf-8" })
    )
    const link = document.createElement("a")
    link.href = url
    link.download = "veil-masked-reply.txt"
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setStatus("Downloaded masked reply.")
  }

  return (
    <div className="reply-tools">
      <div className="reply-action-row" aria-label="Response actions">
        <button
          type="button"
          className="icon"
          title="Copy reply"
          aria-label="Copy reply"
          onClick={() => void copy(visibleReply, "Copied reply.")}
        >
          <Copy size={15} />
        </button>
        <button
          type="button"
          className="icon"
          title="Share masked reply"
          aria-label="Share masked reply"
          onClick={() => void share()}
        >
          <Share2 size={15} />
        </button>
        <button
          type="button"
          className="icon"
          title="Download masked reply"
          aria-label="Download masked reply"
          onClick={download}
        >
          <Download size={15} />
        </button>
        <div className="reply-more">
          <button
            type="button"
            className="icon"
            title="More response actions"
            aria-label="More response actions"
            popoverTarget={menuId}
          >
            <Ellipsis size={17} />
          </button>
          <div
            className="command-popover reply-menu"
            id={menuId}
            popover="auto"
            ref={menu}
            aria-label="More response actions"
          >
            <button
              type="button"
              onClick={() => {
                menu.current?.hidePopover()
                void copy(maskedReply, "Copied masked reply.")
              }}
            >
              <Copy size={15} />
              <strong>Copy masked reply</strong>
            </button>
            <button
              type="button"
              onClick={() => {
                menu.current?.hidePopover()
                onInspect()
              }}
            >
              <ScanLine size={15} />
              <strong>View masked message</strong>
            </button>
          </div>
        </div>
        <div
          className="reply-feedback"
          role="group"
          aria-label="Response feedback"
        >
          <button
            type="button"
            className="icon"
            title="Helpful"
            aria-label="Helpful"
            aria-pressed={feedback === "up"}
            onClick={() => onFeedback(feedback === "up" ? undefined : "up")}
          >
            <ThumbsUp size={15} />
          </button>
          <button
            type="button"
            className="icon"
            title="Not helpful"
            aria-label="Not helpful"
            aria-pressed={feedback === "down"}
            onClick={() => onFeedback(feedback === "down" ? undefined : "down")}
          >
            <ThumbsDown size={15} />
          </button>
        </div>
      </div>
      <div className="reply-status" role="status">
        {status}
      </div>
    </div>
  )
}
