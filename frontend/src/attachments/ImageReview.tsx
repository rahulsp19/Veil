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
  idReviewFields,
  unresolvedIdFields,
  type IdReview,
} from "./imageRegions"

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
  onSend: (jpeg: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [selected, setSelected] = useState(0)
  const [dragBox, setDragBox] = useState<Box>()
  const [confirmed, setConfirmed] = useState<Box[] | null>(null)
  const [review, setReview] = useState<IdReview>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const active = image.boxes[selected]
  const retake = image.quality.level === "retake"
  const idRequired =
    unresolvedIdFields(image.requiredFields, image.boxes, review).length > 0
  const canMarkId = active && !image.protectedBoxes.includes(active)
  const safe =
    image.boxes.length > 0 &&
    image.protectedBoxes.every((required) =>
      image.boxes.some((box) => covers(box, required))
    )

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])

  useLayoutEffect(() => {
    if (preview.current)
      renderMaskedImage(
        image,
        dragBox ? [...image.boxes, dragBox] : image.boxes,
        preview.current
      )
  }, [image, dragBox])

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
    if (
      retake ||
      blocked ||
      !safe ||
      idRequired ||
      confirmed !== image.boxes ||
      saving
    )
      return
    setSaving(true)
    setError("")
    try {
      const jpeg = await exportMaskedImage(image, image.boxes, review)
      // Closing the review while encoding must never send a file after dismissal.
      if (dialog.current?.open) onSend(jpeg)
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
          The field model supports Aadhaar and PAN. Other documents need careful
          manual checking.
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
        {idRequired && (
          <p className="review-note" role="status">
            For each missing field, draw and assign a box or confirm the field
            is absent.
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
        {image.requiredFields.map((field) => {
          const resolution = review[field]
          const box =
            resolution &&
            resolution !== "absent" &&
            image.boxes.indexOf(resolution)
          return (
            <fieldset
              key={field}
              disabled={saving}
              className="image-box-controls"
            >
              <legend>{idReviewFields[field]}</legend>
              <button
                type="button"
                disabled={!canMarkId}
                onClick={() => {
                  setConfirmed(null)
                  setReview({ ...review, [field]: active })
                }}
              >
                Use selected box
              </button>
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
                Not on this document
              </label>
              {typeof box === "number" && box >= 0 && (
                <span>Covered by box {box + 1}</span>
              )}
            </fieldset>
          )
        })}
        {!safe && (
          <p className="review-note" role="status">
            At least one box is required. Every detected sensitive area must
            stay covered.
          </p>
        )}
        <p className="review-text">{caption}</p>
        <label className="image-confirm">
          <input
            type="checkbox"
            checked={confirmed === image.boxes}
            disabled={retake || !safe || idRequired || !!blocked || saving}
            onChange={(event) =>
              setConfirmed(event.target.checked ? image.boxes : null)
            }
          />
          I checked the whole image and caption for personal details.
        </label>
        {(blocked || error) && (
          <p role="status" className="review-note">
            {blocked || error}
          </p>
        )}
      </section>
      <footer className="review-actions">
        <button type="button" onClick={onDismiss}>
          Close
        </button>
        <button
          type="button"
          className="review-send"
          disabled={
            retake ||
            !!blocked ||
            !safe ||
            idRequired ||
            confirmed !== image.boxes ||
            saving
          }
          onClick={() => void send()}
        >
          {saving ? "Preparing…" : "Send masked image"}
        </button>
      </footer>
    </dialog>
  )
}
