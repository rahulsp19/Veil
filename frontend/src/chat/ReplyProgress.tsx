import { useEffect, useRef } from "react"
import { CheckIcon, CaretDownIcon } from "@phosphor-icons/react"

type Props = {
  count: number
  types: Record<string, number>
  hasText: boolean
  restored: boolean
  demo: boolean
  state: "pending" | "complete" | "stopped" | "failed"
  error?: string
}

const names: Record<string, string> = {
  AADHAAR: "Aadhaar number",
  ID_NUMBER: "ID number",
  FATHER_NAME: "father's name",
  SIGNATURE: "signature",
  PAN: "PAN",
  PHONE: "phone",
  EMAIL: "email",
  NAME: "name",
  ACCOUNT: "account number",
  IFSC: "IFSC",
  PASSPORT: "passport number",
  ADDRESS: "address",
  DOB: "birth date",
  ISSUE_DATE: "issue date",
  FACE: "face",
  QR: "QR code",
  BARCODE: "barcode",
  REFERENCE: "booking reference",
  DATE: "date",
  GENDER: "gender entry",
  AMOUNT: "amount",
  CERTIFICATE: "certificate number",
  FOLIO: "folio number",
  SHARES: "share count",
  EMPID: "employee ID",
  SECRET: "secret",
  CUSTOM: "manually marked detail",
}

export function ReplyProgress({
  count,
  types,
  hasText,
  restored,
  demo,
  state,
  error,
}: Props) {
  const details = useRef<HTMLDetailsElement>(null)
  const waiting = state === "pending" && !hasText && !demo
  const failed = state === "failed" || state === "stopped"
  const status = failed
    ? error || (state === "stopped" ? "Reply stopped." : "The reply failed.")
    : waiting
      ? "Waiting for the model"
      : count
        ? count + (count === 1 ? " detail protected" : " details protected")
        : "No details masked"
  const masked = Object.entries(types)
    .map(([type, number]) => {
      const name = names[type] ?? "other detail"
      const label =
        number === 1 ? name : name + (name.endsWith("s") ? "es" : "s")
      return number + " " + label
    })
    .join(", ")

  useEffect(() => {
    if (hasText && details.current) details.current.open = false
  }, [hasText])

  if (!waiting && !hasText && !failed) return null

  return (
    <div className="reply-progress" data-waiting={waiting}>
      <details ref={details}>
        <summary>
          {waiting && (
            <span className="reply-progress-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
          <span className="reply-progress-title">{status}</span>
          <CaretDownIcon aria-hidden="true" />
        </summary>
        <ol>
          <li>
            <CheckIcon aria-hidden="true" /> Checked your message
          </li>
          {count > 0 && (
            <li>
              <CheckIcon aria-hidden="true" /> Masked {count}{" "}
              {count === 1 ? "detail" : "details"}
              {masked && " · " + masked}
            </li>
          )}
          {!demo && hasText && (
            <li>
              <CheckIcon aria-hidden="true" /> Received reply text from the
              model
            </li>
          )}
          {restored && (
            <li>
              <CheckIcon aria-hidden="true" /> Restored matching details
            </li>
          )}
        </ol>
      </details>
      <span role="status" aria-atomic="true" className="sr-only">
        {waiting && "Checked your message. "}
        {waiting &&
          count > 0 &&
          "Masked " + count + (count === 1 ? " detail. " : " details. ")}
        {status}
        {restored && !failed ? " · Restoring your details on this device" : ""}
      </span>
    </div>
  )
}
