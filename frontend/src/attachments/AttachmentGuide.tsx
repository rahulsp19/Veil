import { useRef, useState, type RefObject } from "react"
import { ArrowLeft, ScanLine, X } from "lucide-react"
import { detectionNote } from "./attachment"
import "./attachment.css"

const documents = [
  { name: "Aadhaar card", file: "01-aadhaar-card.png" },
  { name: "PAN card", file: "02-pan-card.png" },
  { name: "Bank statement", file: "03-bank-statement.png" },
  { name: "Share certificate", file: "04-share-certificate.png" },
  { name: "Passport", file: "05-passport.png" },
  { name: "Salary slip", file: "06-salary-slip.png" },
]
export function AttachmentGuide({
  dialog,
  dismiss,
  proceed,
}: {
  dialog: RefObject<HTMLDialogElement | null>
  dismiss: () => void
  proceed: (remember: boolean) => void
}) {
  const [expanded, setExpanded] = useState<number | null>(null)
  const sampleButtons = useRef<(HTMLButtonElement | null)[]>([])
  const back = useRef<HTMLButtonElement>(null)
  const document = expanded === null ? null : documents[expanded]

  function closeSample() {
    const target = expanded
    setExpanded(null)
    requestAnimationFrame(() => {
      if (target !== null && dialog.current?.open)
        sampleButtons.current[target]?.focus()
    })
  }

  return (
    <dialog
      ref={dialog}
      className="attachment-guide"
      id="veil-document-guide"
      aria-labelledby="document-guide-title"
      aria-describedby="document-guide-note"
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
      onClose={() => setExpanded(null)}
    >
      <div className="guide-panel">
        <header className="guide-header">
          <h2 id="document-guide-title">What Veil masks in documents</h2>
          <button
            type="button"
            className="icon guide-close"
            aria-label="Close document guide"
            autoFocus
            onClick={dismiss}
          >
            <X size={19} />
          </button>
        </header>
        <div className="guide-content">
          <div
            className="guide-grid"
            aria-label="Examples of masked documents"
            hidden={document !== null}
          >
            {documents.map((item, index) => (
              <button
                key={item.file}
                type="button"
                className="guide-sample"
                aria-label={"Enlarge example masked " + item.name}
                ref={(node) => {
                  sampleButtons.current[index] = node
                }}
                onClick={() => {
                  setExpanded(index)
                  requestAnimationFrame(() => back.current?.focus())
                }}
              >
                <img
                  src={import.meta.env.BASE_URL + "documents/" + item.file}
                  alt=""
                  draggable={false}
                />
              </button>
            ))}
          </div>
          {document && (
            <div className="guide-expanded">
              <button
                type="button"
                ref={back}
                className="guide-back"
                onClick={closeSample}
              >
                <ArrowLeft size={16} /> All examples
              </button>
              <img
                src={import.meta.env.BASE_URL + "documents/" + document.file}
                alt={"Example masked " + document.name}
              />
            </div>
          )}
        </div>
        <footer className="guide-footer">
          <p id="document-guide-note">
            <ScanLine size={16} /> <span>{detectionNote}</span>
          </p>
          <div className="guide-actions">
            <button
              type="button"
              className="guide-secondary"
              onClick={() => proceed(true)}
            >
              Don't show again
            </button>
            <button
              type="button"
              className="guide-continue"
              onClick={() => proceed(false)}
            >
              Continue
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  )
}
