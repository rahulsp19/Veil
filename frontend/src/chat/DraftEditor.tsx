import { useLayoutEffect, useRef, useState, type RefObject } from "react"
import type { MaskRange } from "../privacy/privacy"

type Hint = { tag: string; left: number; top: number }

export function DraftEditor({
  input,
  value,
  ranges,
  placeholder,
  onChange,
  onSend,
}: {
  input: RefObject<HTMLTextAreaElement | null>
  value: string
  ranges: MaskRange[]
  placeholder: string
  onChange: (text: string) => void
  onSend: () => void
}) {
  const mirror = useRef<HTMLDivElement>(null)
  const [hint, setHint] = useState<Hint | null>(null)

  function syncMirror() {
    const editor = input.current
    const layer = mirror.current
    if (!editor || !layer) return
    layer.style.width = editor.clientWidth + "px"
    layer.scrollTop = editor.scrollTop
  }

  useLayoutEffect(() => {
    const editor = input.current
    const layer = mirror.current
    if (!editor || !layer) return
    const resize = () => {
      layer.style.width = editor.clientWidth + "px"
      layer.scrollTop = editor.scrollTop
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(editor)
    return () => observer.disconnect()
  }, [input])

  function showAt(tag: string, box: DOMRect) {
    const editor = input.current?.getBoundingClientRect()
    if (!editor || box.bottom < editor.top || box.top > editor.bottom) {
      setHint(null)
      return
    }
    const roomBeside = editor.right - box.right >= 116
    const left = (roomBeside ? box.right + 8 : box.left) - editor.left
    const lineTop = box.top - editor.top
    const top = roomBeside
      ? Math.max(0, lineTop - 2)
      : lineTop >= 28
        ? lineTop - 25
        : Math.min(box.bottom, editor.bottom) - editor.top + 4
    setHint((current) =>
      current?.tag === tag && current.left === left && current.top === top
        ? current
        : { tag, left, top }
    )
  }

  function inspectPointer(x: number, y: number) {
    const spans = mirror.current?.querySelectorAll<HTMLElement>("[data-tag]")
    for (const span of spans ?? []) {
      for (const box of span.getClientRects()) {
        if (
          x >= box.left &&
          x <= box.right &&
          y >= box.top &&
          y <= box.bottom + 2
        ) {
          showAt(span.dataset.tag!, box)
          return
        }
      }
    }
    setHint(null)
  }

  function inspectCaret(editor: HTMLTextAreaElement) {
    const caret = editor.selectionStart
    const range = ranges.findIndex(
      ({ start, end }) => caret >= start && caret < end
    )
    const span =
      mirror.current?.querySelectorAll<HTMLElement>("[data-tag]")[range]
    const box = span?.getClientRects()[0]
    if (editor.selectionEnd === caret && box) showAt(ranges[range].tag, box)
    else setHint(null)
  }

  const decorations = ranges.map((range, i) => {
    const before = value.slice(ranges[i - 1]?.end ?? 0, range.start)
    return (
      <span key={range.start}>
        {before}
        <span className="draft-mask-range" data-tag={range.tag}>
          {value.slice(range.start, range.end)}
        </span>
      </span>
    )
  })
  const visibleHint = hint && ranges.some(({ tag }) => tag === hint.tag)

  return (
    <div className="draft-editor">
      <textarea
        ref={input}
        aria-label="Message Veil"
        placeholder={placeholder}
        maxLength={16000}
        value={value}
        onChange={(event) => {
          setHint(null)
          onChange(event.target.value)
        }}
        onScroll={() => {
          syncMirror()
          setHint(null)
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse")
            inspectPointer(event.clientX, event.clientY)
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setHint(null)
        }}
        onClick={(event) => {
          if (event.detail) inspectPointer(event.clientX, event.clientY)
        }}
        onSelect={(event) => inspectCaret(event.currentTarget)}
        onBlur={() => setHint(null)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setHint(null)
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault()
            onSend()
          }
        }}
      />
      <div className="draft-mirror" ref={mirror} aria-hidden="true">
        {decorations}
        {value.slice(ranges.at(-1)?.end ?? 0)}
        {"\u200b"}
      </div>
      {visibleHint && (
        <code
          className="draft-mask-hint"
          role="status"
          style={{
            left: "clamp(4px, " + hint.left + "px, 100% - 116px)",
            top: hint.top,
          }}
        >
          {hint.tag}
        </code>
      )}
    </div>
  )
}
