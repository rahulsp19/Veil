import { useRef } from "react"

const skipKey = "veil.document-guide.skip"

type Intent =
  { kind: "picker" } | { kind: "drop"; file: File } | { kind: "reference" }

export function useAttachmentGuide(onFile: (file: File) => void) {
  const dialog = useRef<HTMLDialogElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const intent = useRef<Intent | null>(null)
  const skipped = useRef(false)

  function skipGuide() {
    if (skipped.current) return true
    try {
      return localStorage.getItem(skipKey) === "1"
    } catch {
      return false
    }
  }

  function resume(action: Intent) {
    if (action.kind === "picker") picker.current?.click()
    else if (action.kind === "drop") onFile(action.file)
  }

  function open(action: Intent) {
    if (!dialog.current || dialog.current.open) return
    if (action.kind !== "reference" && skipGuide()) {
      resume(action)
      return
    }
    intent.current = action
    dialog.current.showModal()
  }

  function dismiss() {
    intent.current = null
    dialog.current?.close()
  }

  function proceed(remember: boolean) {
    const action = intent.current
    if (remember) {
      skipped.current = true
      try {
        localStorage.setItem(skipKey, "1")
      } catch {
        // The preference still applies until this tab is refreshed.
      }
    }
    dismiss()
    if (action) resume(action)
  }

  return { dialog, picker, open, dismiss, proceed }
}
