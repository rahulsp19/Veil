import { useLayoutEffect, useRef, useState } from "react"
import {
  ArrowLeftIcon,
  CaretDownIcon,
  ScanIcon,
  XIcon,
} from "@phosphor-icons/react"
import { detectionNote } from "./attachment"
import AgentGate from "./agent-gate/AgentGate"
import type { AttachmentRequest } from "./useAttachmentDialog"
import "./attachment.css"

const documents = [
  { name: "Aadhaar card", file: "01-aadhaar-card.png" },
  { name: "PAN card", file: "02-pan-card.png" },
  { name: "Bank statement", file: "03-bank-statement.png" },
  { name: "Share certificate", file: "04-share-certificate.png" },
  { name: "Passport", file: "05-passport.png" },
  { name: "Salary slip", file: "06-salary-slip.png" },
]

function DocumentExamples() {
  const [expanded, setExpanded] = useState<number | null>(null)
  const sampleButtons = useRef<(HTMLButtonElement | null)[]>([])
  const back = useRef<HTMLButtonElement>(null)
  const sample = expanded === null ? null : documents[expanded]

  function closeSample() {
    const target = expanded
    setExpanded(null)
    requestAnimationFrame(() => {
      if (target !== null) sampleButtons.current[target]?.focus()
    })
  }

  return (
    <>
      <div
        className="guide-grid"
        aria-label="Examples of masked documents"
        hidden={sample !== null}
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
      {sample && (
        <div className="guide-expanded">
          <button
            type="button"
            ref={back}
            className="guide-back"
            onClick={closeSample}
          >
            <ArrowLeftIcon /> All examples
          </button>
          <img
            src={import.meta.env.BASE_URL + "documents/" + sample.file}
            alt={"Example masked " + sample.name}
          />
        </div>
      )}
    </>
  )
}

export function AttachmentDialog({
  request,
  dismiss,
  approve,
}: {
  request: AttachmentRequest
  dismiss: () => void
  approve: (skipExamples: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const skip = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    node
      ?.querySelector<HTMLButtonElement>("[data-initial-focus], [data-deny]")
      ?.focus()
    return () => node?.close()
  }, [])

  const file = request.kind === "file" ? request.file : null
  const skipExamples = request.kind === "file" && request.skipExamples
  const close = (
    <button
      type="button"
      className="icon guide-close"
      aria-label={file ? "Close attachment review" : "Close document guide"}
      title={file ? "Close attachment review" : "Close document guide"}
      data-initial-focus={file ? undefined : ""}
      onClick={dismiss}
    >
      <XIcon />
    </button>
  )
  const note = (
    <p className="guide-note">
      <ScanIcon aria-hidden="true" /> <span>{detectionNote}</span>
    </p>
  )

  return (
    <dialog
      ref={dialog}
      className={
        file ? "attachment-guide attachment-approval" : "attachment-guide"
      }
      aria-label={file ? "Review attachment" : "What Veil masks in documents"}
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
    >
      {file ? (
        <AgentGate
          title="Create a masked preview?"
          description={
            <>
              <bdi className="attachment-approval-file" title={file.name}>
                {file.name}
              </bdi>
              <span>Veil reads this file on your device.</span>
            </>
          }
          headerAction={close}
          allowLabel="Create preview"
          denyLabel="Cancel"
          showScope={false}
          reversible={false}
          decision={null}
          folderColor="var(--mint)"
          surfaceColor="var(--surface)"
          color="var(--ink)"
          duration={180}
          width={560}
          radius={21}
          onDecision={(decision) => {
            if (decision === "allow")
              approve(skip.current?.checked ?? skipExamples)
            else dismiss()
          }}
        >
          <div className="approval-content">
            <details className="approval-examples" open={!skipExamples}>
              <summary>
                <span>What Veil masks in documents</span>
                <CaretDownIcon aria-hidden="true" />
              </summary>
              <DocumentExamples />
              {note}
              <label className="guide-preference">
                <input
                  ref={skip}
                  type="checkbox"
                  defaultChecked={skipExamples}
                />
                Keep examples collapsed next time
              </label>
            </details>
          </div>
        </AgentGate>
      ) : (
        <div className="guide-panel">
          <header className="guide-header">
            <h2>What Veil masks in documents</h2>
            {close}
          </header>
          <div className="guide-content">
            <DocumentExamples />
          </div>
          <footer className="guide-footer">
            {note}
            <div className="guide-actions">
              <button
                type="button"
                className="guide-continue"
                onClick={dismiss}
              >
                Done
              </button>
            </div>
          </footer>
        </div>
      )}
    </dialog>
  )
}
