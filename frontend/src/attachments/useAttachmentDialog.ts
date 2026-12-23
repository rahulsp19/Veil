import { useRef, useState } from "react"

const skipKey = "veil.document-guide.skip"

export type AttachmentRequest =
  { kind: "reference" } | { kind: "file"; file: File; skipExamples: boolean }

export function useAttachmentDialog(onFile: (file: File) => void) {
  const picker = useRef<HTMLInputElement>(null)
  const preference = useRef<boolean | undefined>(undefined)
  const [request, setRequest] = useState<AttachmentRequest | null>(null)

  function readPreference() {
    if (preference.current !== undefined) return preference.current
    try {
      return localStorage.getItem(skipKey) === "1"
    } catch {
      return false
    }
  }

  function chooseFile() {
    if (!request) picker.current?.click()
  }

  function reviewFile(file: File) {
    const skipExamples = readPreference()
    setRequest((current) => current ?? { kind: "file", file, skipExamples })
  }

  function showExamples() {
    setRequest((current) => current ?? { kind: "reference" })
  }

  function dismiss() {
    setRequest(null)
  }

  function approve(skipExamples: boolean) {
    if (request?.kind !== "file") return
    if (skipExamples !== request.skipExamples) {
      preference.current = skipExamples
      try {
        if (skipExamples) localStorage.setItem(skipKey, "1")
        else localStorage.removeItem(skipKey)
      } catch {
        // The preference still applies until this tab is refreshed.
      }
    }
    dismiss()
    onFile(request.file)
  }

  return {
    request,
    picker,
    chooseFile,
    reviewFile,
    showExamples,
    dismiss,
    approve,
  }
}
