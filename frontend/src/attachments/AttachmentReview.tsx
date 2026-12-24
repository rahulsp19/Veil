import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import {
  ArrowUpIcon,
  PaperclipIcon,
  PencilSimpleIcon,
} from "@phosphor-icons/react"
import { detectionNote, maxDocumentLength, type Attachment } from "./attachment"

const tabs = [
  { id: "masked", label: "What the AI sees" },
  { id: "original", label: "Original" },
] as const

type Tab = (typeof tabs)[number]["id"]

export default function AttachmentReview({
  attachment,
  masked,
  original,
  sendDisabled,
  reviewReason,
  onEdit,
  onDismiss,
  onSend,
}: {
  attachment?: Attachment
  masked: ReactNode
  original: string
  sendDisabled: boolean
  reviewReason?: string
  onEdit: (text: string) => void
  onDismiss: () => void
  onSend: () => void
}) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const tabButtons = useRef<Partial<Record<Tab, HTMLButtonElement>>>({})
  const editor = useRef<HTMLTextAreaElement>(null)
  const [active, setActive] = useState<Tab>("masked")
  const [editing, setEditing] = useState(false)

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    tabButtons.current.masked?.focus()
    return () => node?.close()
  }, [])

  function selectTab(tab: Tab) {
    setActive(tab)
    tabButtons.current[tab]?.focus()
  }

  function toggleEditor() {
    if (editing) {
      setEditing(false)
      selectTab("masked")
    } else {
      setEditing(true)
      setActive("original")
      requestAnimationFrame(() => editor.current?.focus())
    }
  }

  return (
    <dialog
      ref={dialog}
      className="attachment-review"
      aria-labelledby={id + "-title"}
      onCancel={(event) => {
        event.preventDefault()
        onDismiss()
      }}
    >
      <header className="review-header">
        <h2 id={id + "-title"}>
          {attachment ? "Review attachment" : "Review masked message"}
        </h2>
        {attachment && (
          <p title={attachment.name}>
            <PaperclipIcon aria-hidden="true" />
            <bdi>{attachment.name}</bdi>
          </p>
        )}
      </header>
      <div
        className="review-tabs"
        role="tablist"
        aria-label={attachment ? "Attachment preview" : "Message preview"}
      >
        {tabs.map(({ id: tab, label }) => (
          <button
            key={tab}
            ref={(node) => {
              tabButtons.current[tab] = node ?? undefined
            }}
            type="button"
            id={id + "-" + tab}
            role="tab"
            aria-controls={id + "-" + tab + "-panel"}
            aria-selected={tab === active}
            tabIndex={tab === active ? 0 : -1}
            onClick={() => setActive(tab)}
            onKeyDown={(event) => {
              const key = event.key
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key))
                return
              event.preventDefault()
              selectTab(
                key === "Home"
                  ? "masked"
                  : key === "End" || tab === "masked"
                    ? "original"
                    : "masked"
              )
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <section
        className="review-panel"
        id={id + "-masked-panel"}
        role="tabpanel"
        aria-labelledby={id + "-masked"}
        tabIndex={0}
        hidden={active !== "masked"}
      >
        <p className="review-note">{detectionNote}</p>
        {reviewReason && (
          <p className="review-note" role="status">
            {reviewReason}
          </p>
        )}
        <p className="review-text">{masked}</p>
      </section>
      <section
        className="review-panel"
        id={id + "-original-panel"}
        role="tabpanel"
        aria-labelledby={id + "-original"}
        tabIndex={editing ? undefined : 0}
        hidden={active !== "original"}
      >
        {editing && attachment ? (
          <label className="review-editor">
            Extracted document text
            <textarea
              ref={editor}
              spellCheck={false}
              maxLength={maxDocumentLength}
              value={attachment.text}
              onChange={(event) => onEdit(event.target.value)}
            />
          </label>
        ) : (
          <>
            <p className="review-note">Original text stays on this device.</p>
            <p className="review-text">{original}</p>
          </>
        )}
      </section>
      <footer className="review-actions">
        {attachment && (
          <button type="button" className="review-edit" onClick={toggleEditor}>
            <PencilSimpleIcon aria-hidden="true" />
            {editing ? "Done editing" : "Edit text"}
          </button>
        )}
        <button type="button" onClick={onDismiss}>
          Close
        </button>
        <button
          type="button"
          className="review-send"
          disabled={sendDisabled}
          onClick={onSend}
        >
          <ArrowUpIcon aria-hidden="true" />
          Send masked
        </button>
      </footer>
    </dialog>
  )
}
