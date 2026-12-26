import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react"
import {
  covers,
  exportMaskedImage,
  renderMaskedImage,
  type Box,
  type ImageDraft,
} from "./imageMasking"
import {
  canConfirmField,
  idReviewFields,
  keepsProtectedAreasCovered,
  unresolvedIdFields,
  type IdReviewField,
  type IdReview,
} from "./imageRegions"
import {
  normalizeImageReplyValue,
  type ImageReplyKind,
  type ImageReplyValues,
} from "../privacy/imageReplyValues"

export default function ImageReview({
  image,
  caption,
  blocked,
  onBoxes,
  onDismiss,
  onSend,
}: {
  image: ImageDraft
  caption: ReactNode
  blocked: string
  onBoxes: (boxes: Box[]) => void
  onDismiss: () => void
  onSend: (jpeg: string, values: ImageReplyValues) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [selected, setSelected] = useState(0)
  const [dragBox, setDragBox] = useState<Box>()
  const [confirmed, setConfirmed] = useState<Box[] | null>(null)
  const [review, setReview] = useState<IdReview>({})
  const [highlightedField, setHighlightedField] = useState<IdReviewField>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [values, setValues] = useState<ImageReplyValues>(
    () => image.replySuggestions ?? {}
  )
  const [include, setInclude] = useState<
    Partial<Record<ImageReplyKind, boolean>>
  >({})
  const fields = image.documentKind
    ? ([image.documentKind, "Name"] as const)
    : []
  const invalid = fields.find(
    (kind) =>
      include[kind] && !normalizeImageReplyValue(kind, values[kind] ?? "")
  )
  const active = image.boxes[selected]
  const retake = image.quality.level === "retake"
  const missing = unresolvedIdFields(
    image.requiredFields,
    image.boxes,
    review,
    image.protectedBoxes,
    image.reviewTargets,
    image.mustCoverFields
  )
  const safe = keepsProtectedAreasCovered(
    image.boxes,
    image.protectedBoxes,
    image.canvas.width,
    image.canvas.height
  )
  const blocker = retake
    ? image.quality.reason
    : blocked ||
      (!image.boxes.length
        ? "Add a redaction box before sending."
        : !safe
          ? "Restore coverage over every detected sensitive area."
          : missing.length
            ? "Check " +
              missing.map((field) => idReviewFields[field]).join(", ") +
              " before sending."
            : invalid
              ? "Correct the " +
                (invalid === "Name" ? "cardholder name" : invalid + " number") +
                " or uncheck Use in reply."
              : "")

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])

  useLayoutEffect(() => {
    const canvas = preview.current
    if (!canvas) return
    renderMaskedImage(
      image,
      dragBox ? [...image.boxes, dragBox] : image.boxes,
      canvas
    )
    const box = dragBox ?? active
    const context = canvas.getContext("2d")
    if (!context) return
    const width = Math.max(2, canvas.width / 280)
    context.strokeStyle = getComputedStyle(canvas)
      .getPropertyValue("--mint")
      .trim()
    context.lineWidth = width
    context.setLineDash([width * 2, width])
    if (box) context.strokeRect(box.x, box.y, box.width, box.height)
    if (highlightedField) {
      context.strokeStyle = "#ffca79"
      for (const target of image.reviewTargets[highlightedField] ?? []) {
        context.strokeRect(target.x, target.y, target.width, target.height)
      }
    }
  }, [image, dragBox, active, highlightedField])

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.round(
        Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) *
          image.canvas.width
      ),
      y: Math.round(
        Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) *
          image.canvas.height
      ),
    }
  }

  function rectangle(event: PointerEvent<HTMLCanvasElement>) {
    const first = start.current
    if (!first) return undefined
    const next = point(event)
    return {
      x: Math.min(first.x, next.x),
      y: Math.min(first.y, next.y),
      width: Math.abs(first.x - next.x),
      height: Math.abs(first.y - next.y),
    }
  }

  function add(box: Box) {
    setSelected(image.boxes.length)
    onBoxes([...image.boxes, box])
  }

  function adjust(field: keyof Box, value: number) {
    if (!active || !Number.isFinite(value)) return
    const next = { ...active, [field]: Math.round(value) }
    next.x = Math.max(0, Math.min(image.canvas.width - 1, next.x))
    next.y = Math.max(0, Math.min(image.canvas.height - 1, next.y))
    next.width = Math.max(1, Math.min(image.canvas.width - next.x, next.width))
    next.height = Math.max(
      1,
      Math.min(image.canvas.height - next.y, next.height)
    )
    onBoxes(image.boxes.map((box, index) => (index === selected ? next : box)))
  }

  async function send() {
    if (blocker || confirmed !== image.boxes || saving) return
    setSaving(true)
    setError("")
    try {
      const jpeg = await exportMaskedImage(image, image.boxes, review)
      // Closing the review while encoding must never send a file after dismissal.
      if (dialog.current?.open) {
        const reviewed = Object.fromEntries(
          fields.flatMap((kind) => {
            const value =
              include[kind] &&
              normalizeImageReplyValue(kind, values[kind] ?? "")
            return value ? [[kind, value]] : []
          })
        )
        onSend(jpeg, reviewed)
      }
    } catch {
      setError(
        "Could not prepare a verified masked image. Check the boxes and try again."
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="attachment-review image-review"
      aria-labelledby="veil-image-review-title"
      onCancel={(event) => {
        event.preventDefault()
        onDismiss()
      }}
    >
      <header className="review-header">
        <h2 id="veil-image-review-title">Review masked image</h2>
        <p>
          <bdi>{image.name}</bdi>
        </p>
      </header>
      <section className="review-panel">
        <p className="review-note">
          {image.ticketKind
            ? "Check passenger or attendee details, booking references, and all visible access codes."
            : "Veil checks Aadhaar, PAN, train tickets, boarding passes, and event tickets. Review every image before sending."}
        </p>
        {image.quality.level !== "clear" && (
          <p className="review-note" role="status">
            {image.quality.reason}
          </p>
        )}
        {image.quality.level !== "retake" && (
          <p className="review-note">
            {image.uncertain && "Some detections need a closer check. "}
            Draw solid boxes over anything private that remains visible.
          </p>
        )}
        {image.requiredFields.length > 0 && !retake && (
          <p className="review-note" role="status">
            Draw or adjust a box to cover each field listed below. Select the
            box and confirm it for that field. Mark a field absent only if the
            document does not contain it.
          </p>
        )}
        <canvas
          ref={preview}
          aria-label="Image redaction preview"
          role="img"
          onPointerDown={(event) => {
            if (saving || event.button !== 0) return
            start.current = point(event)
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => setDragBox(rectangle(event))}
          onPointerUp={(event) => {
            if (!start.current || saving) return
            const box = rectangle(event)
            const hit = point(event)
            start.current = null
            setDragBox(undefined)
            if (box && box.width > 3 && box.height > 3) add(box)
            else {
              const index = image.boxes.findLastIndex((box) =>
                covers(box, { ...hit, width: 0, height: 0 })
              )
              if (index !== -1) setSelected(index)
            }
          }}
          onPointerCancel={() => {
            start.current = null
            setDragBox(undefined)
          }}
        />
        <fieldset disabled={saving} className="image-box-controls">
          <legend>Redaction boxes</legend>
          <button
            type="button"
            onClick={() =>
              add({
                x: Math.floor(image.canvas.width / 4),
                y: Math.floor(image.canvas.height / 4),
                width: Math.ceil(image.canvas.width / 4),
                height: Math.ceil(image.canvas.height / 6),
              })
            }
          >
            Add box
          </button>
          {active && (
            <>
              <label>
                Box
                <select
                  value={selected}
                  onChange={(event) => setSelected(Number(event.target.value))}
                >
                  {image.boxes.map((_, index) => (
                    <option key={index} value={index}>
                      Box {index + 1}
                    </option>
                  ))}
                </select>
              </label>
              {(["x", "y", "width", "height"] as const).map((field) => (
                <label key={field}>
                  {field}
                  <input
                    type="number"
                    min={field === "x" || field === "y" ? 0 : 1}
                    value={active[field]}
                    onChange={(event) =>
                      adjust(field, event.target.valueAsNumber)
                    }
                  />
                </label>
              ))}
              <button
                type="button"
                onClick={() => {
                  onBoxes(image.boxes.filter((_, index) => index !== selected))
                  setSelected(Math.max(0, selected - 1))
                }}
              >
                Remove box
              </button>
            </>
          )}
        </fieldset>
        {!retake &&
          image.requiredFields.map((field) => {
            const resolution = review[field]
            const targets = image.reviewTargets[field] ?? []
            const canConfirm =
              active &&
              canConfirmField(
                active,
                image.boxes,
                image.protectedBoxes,
                targets
              )
            const box =
              resolution &&
              resolution !== "absent" &&
              image.boxes.indexOf(resolution)
            return (
              <fieldset
                key={field}
                data-review-field={field}
                disabled={saving}
                className="image-box-controls image-field-review"
              >
                <legend>{idReviewFields[field]}</legend>
                <button
                  type="button"
                  disabled={!canConfirm}
                  onClick={() => {
                    setConfirmed(null)
                    setReview({ ...review, [field]: active })
                  }}
                >
                  {canConfirm
                    ? "Box " + (selected + 1) + " covers this field"
                    : "Draw or adjust a covering box"}
                </button>
                {targets.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setHighlightedField(field)
                      preview.current?.scrollIntoView({ block: "nearest" })
                    }}
                  >
                    Show detected area
                  </button>
                )}
                {!targets.length && !image.mustCoverFields.includes(field) && (
                  <label>
                    <input
                      type="checkbox"
                      checked={resolution === "absent"}
                      onChange={(event) => {
                        setConfirmed(null)
                        setReview({
                          ...review,
                          [field]: event.target.checked ? "absent" : undefined,
                        })
                      }}
                    />
                    Field is absent
                  </label>
                )}
                {typeof box === "number" &&
                  box >= 0 &&
                  !missing.includes(field) && (
                    <span>Covered by box {box + 1}</span>
                  )}
              </fieldset>
            )
          })}
        {caption && (
          <div className="image-caption-preview">
            <h3>Caption sent with the image</h3>
            <p className="review-text">{caption}</p>
          </div>
        )}
        {fields.length > 0 && !retake && (
          <fieldset className="image-reply-values" disabled={saving}>
            <legend>Use document details in the reply</legend>
            <p className="review-note">
              Verify any value you want the AI to use. Veil sends a placeholder
              and restores the value on this device after the AI returns it.
            </p>
            {fields.map((kind) => (
              <div className="image-value-row" key={kind}>
                <label>
                  {kind === "Name" ? "Cardholder name" : kind + " number"}
                  <input
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Type a value or leave blank"
                    value={values[kind] ?? ""}
                    aria-invalid={invalid === kind || undefined}
                    onChange={(event) => {
                      setValues({ ...values, [kind]: event.target.value })
                      setConfirmed(null)
                    }}
                  />
                </label>
                <label className="image-value-toggle">
                  <input
                    type="checkbox"
                    checked={include[kind] === true}
                    onChange={(event) => {
                      setInclude({ ...include, [kind]: event.target.checked })
                      setConfirmed(null)
                    }}
                  />
                  Use in reply
                </label>
              </div>
            ))}
          </fieldset>
        )}
      </section>
      <footer className="review-actions">
        <div className="image-review-check">
          <p id="veil-image-send-status" role="status" aria-atomic="true">
            {error || blocker}
          </p>
          <label className="image-confirm">
            <input
              type="checkbox"
              checked={confirmed === image.boxes}
              disabled={Boolean(blocker) || saving}
              aria-describedby="veil-image-send-status"
              onChange={(event) =>
                setConfirmed(event.target.checked ? image.boxes : null)
              }
            />
            I checked the whole image and caption for personal details.
          </label>
        </div>
        <button type="button" onClick={onDismiss}>
          Close
        </button>
        <button
          type="button"
          className="review-send"
          disabled={Boolean(blocker) || confirmed !== image.boxes || saving}
          aria-describedby="veil-image-send-status"
          onClick={() => void send()}
        >
          {saving ? "Preparing…" : "Send masked image"}
        </button>
      </footer>
    </dialog>
  )
}
