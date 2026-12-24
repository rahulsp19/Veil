import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"

export const attachmentTypes = ".pdf,.txt,.md,.png,.jpg,.jpeg,.webp"
export const isImageFile = (file: File) => /\.(png|jpe?g|webp)$/i.test(file.name)
export const maxDocumentLength = 16000

const maxBytes = 10 * 1024 * 1024
const maxPages = 25

export type Attachment = { name: string; text: string }

class DocumentReadError extends Error {}

async function pdfText(file: File) {
  const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist")
  GlobalWorkerOptions.workerSrc = workerUrl
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWorkerFetch: false,
    useWasm: false,
    stopAtErrors: true,
  })

  try {
    const pdf = await task.promise
    if (pdf.numPages > maxPages) {
      throw new DocumentReadError("Choose a PDF with 25 pages or fewer.")
    }

    const pages: string[] = []
    let length = 0
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const reader = page.streamTextContent().getReader()
      let text = ""
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          for (const item of value.items) {
            if (!("str" in item)) continue
            text += item.str + (item.hasEOL ? "\n" : "")
            if (length + text.length > maxDocumentLength) {
              throw new DocumentReadError(
                "Choose a document with 16,000 characters or fewer."
              )
            }
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined)
      }

      if (!text.trim()) {
        throw new DocumentReadError(
          "One or more pages have no selectable text. Choose a text-based PDF or paste the relevant text."
        )
      }
      pages.push(text.trim())
      length += text.length + 2
      page.cleanup()
    }
    return pages.join("\n\n")
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") {
      throw new DocumentReadError("Choose a PDF that opens without a password.")
    }
    throw error
  } finally {
    await task.destroy().catch(() => undefined)
  }
}

export async function readAttachment(file: File): Promise<Attachment> {
  if (file.size > maxBytes)
    throw new DocumentReadError("Choose a file under 10 MB.")
  const allowed = /\.(pdf|txt|md)$/i.exec(file.name)
  if (!allowed) {
    throw new DocumentReadError(
      "Choose a text-based PDF, TXT, or Markdown file."
    )
  }

  try {
    const raw =
      allowed[1].toLowerCase() === "pdf"
        ? await pdfText(file)
        : new TextDecoder("utf-8", { fatal: true }).decode(
            await file.arrayBuffer()
          )
    const text = raw.replace(/\r\n?/g, "\n").trim()
    const hasBinaryControls = [...text].some((character) => {
      const code = character.charCodeAt(0)
      return code < 32 && code !== 9 && code !== 10
    })
    if (!text || hasBinaryControls) {
      throw new DocumentReadError("This file has no readable text.")
    }
    if (text.length > maxDocumentLength) {
      throw new DocumentReadError(
        "Choose a document with 16,000 characters or fewer."
      )
    }
    return { name: file.name, text }
  } catch (error) {
    if (error instanceof DocumentReadError) throw error
    throw new DocumentReadError(
      "Veil couldn’t read this file. Try a text-based PDF or a UTF-8 text file."
    )
  }
}

export function messageWithAttachment(message: string, document?: string) {
  if (!document) return message
  const attached = "Attached document:\n" + document
  return message.trim() ? message + "\n\n" + attached : attached
}

export const detectionNote =
  "Detection can miss things. Check the masked preview before sending."
