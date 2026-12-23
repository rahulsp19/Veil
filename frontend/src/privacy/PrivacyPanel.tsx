import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react"
import { ChevronDown, Ellipsis, Eye, EyeOff, Plus, X } from "lucide-react"
import {
  canCorrect,
  placeholderKind,
  replyParts,
  type MaskedValue,
  type PrivacyMode,
  type Vault,
} from "./privacy"

export type InspectedMessage = {
  label: string
  content: string
  demo?: boolean
}

const categories: Record<string, string> = {
  NAME: "Names",
  EMAIL: "Emails",
  PHONE: "Phone numbers",
  ADDRESS: "Addresses",
  DOB: "Birth dates",
  DATE: "Dates",
  GENDER: "Gender",
  ACCOUNT: "Accounts",
  AMOUNT: "Amounts",
  IFSC: "IFSC codes",
  CERTIFICATE: "Certificates",
  FOLIO: "Folios",
  SHARES: "Shares",
  PASSPORT: "Passports",
  AADHAAR: "Aadhaar numbers",
  PAN: "PAN numbers",
  EMPID: "Employee IDs",
  SECRET: "Secrets",
  CUSTOM: "Manual masks",
}

type Props = {
  composer: RefObject<HTMLFormElement | null>
  trigger: RefObject<HTMLButtonElement | null>
  mode: PrivacyMode
  onMode: (mode: PrivacyMode) => void
  vault: Vault
  draftValues: Map<string, MaskedValue>
  messages: InspectedMessage[]
  selected: number | null
  onSelect: (index: number | null) => void
  onMask: (value: string) => string
  onExclude: (value: MaskedValue) => void
  exclusions: readonly string[]
  onRestoreMasking: (value: string) => void
  onClear: () => void
  clearDisabled: boolean
}

export function PrivacyPanel({
  composer,
  trigger,
  mode,
  onMode,
  vault,
  draftValues,
  messages,
  selected,
  onSelect,
  onMask,
  onExclude,
  exclusions,
  onRestoreMasking,
  onClear,
  clearDisabled,
}: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const received = useRef<HTMLDetailsElement>(null)
  const help = useRef<HTMLElement>(null)
  const [revealed, setRevealed] = useState(() => new Map<string, string>())
  const [manual, setManual] = useState("")
  const [notice, setNotice] = useState("")
  const [confirmClear, setConfirmClear] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  useEffect(() => {
    const node = panel.current
    const dock = composer.current
    if (!node || !dock) return
    const dockView = dock.closest(".room")
    const composeArea = dock.closest(".compose-area")
    const updatePosition = () => {
      if (!node.matches(":popover-open")) return
      const top = dock.getBoundingClientRect().top
      const anchorBottom = trigger.current?.getBoundingClientRect().bottom ?? 44
      node.style.setProperty("--privacy-dock-top", top + "px")
      node.style.setProperty(
        "--privacy-desktop-limit",
        Math.max(80, top - anchorBottom - 16) + "px"
      )
    }
    const observer = new ResizeObserver(updatePosition)
    function onToggle() {
      if (node?.matches(":popover-open")) {
        updatePosition()
        if (dockView) observer.observe(dockView)
        if (composeArea) observer.observe(composeArea)
        if (dock) observer.observe(dock)
      } else {
        observer.disconnect()
        setRevealed(new Map())
        setManual("")
        setNotice("")
        setConfirmClear(false)
        setShowHelp(false)
        node
          ?.querySelectorAll("details[open]")
          .forEach((item) => item.removeAttribute("open"))
      }
    }
    node.addEventListener("toggle", onToggle)
    window.addEventListener("resize", updatePosition)
    dockView?.addEventListener("scroll", updatePosition, { passive: true })
    return () => {
      observer.disconnect()
      node.removeEventListener("toggle", onToggle)
      window.removeEventListener("resize", updatePosition)
      dockView?.removeEventListener("scroll", updatePosition)
    }
  }, [composer, trigger])

  useEffect(() => {
    if (selected === null || !panel.current?.matches(":popover-open")) return
    const frame = requestAnimationFrame(() =>
      received.current?.scrollIntoView({ block: "nearest" })
    )
    return () => cancelAnimationFrame(frame)
  }, [selected])

  const groups = new Map<string, MaskedValue[]>()
  for (const [tag, value] of vault) {
    const kind = placeholderKind(tag)
    if (!categories[kind]) continue
    const items = groups.get(kind) ?? []
    items.push({ tag, value, kind })
    groups.set(kind, items)
  }
  const count = [...groups.values()].reduce(
    (total, items) => total + items.length,
    0
  )
  const index =
    selected !== null && selected < messages.length
      ? selected
      : messages.length - 1
  const message = messages[index]

  function submitMask(event: FormEvent) {
    event.preventDefault()
    const error = onMask(manual)
    setNotice(error || "Manual mask added to this chat.")
    if (!error) setManual("")
  }

  function toggleReveal(key: string, value: string) {
    setRevealed((prior) => {
      const next = new Map(prior)
      if (next.get(key) === value) next.delete(key)
      else next.set(key, value)
      return next
    })
  }

  const content = (
    <>
      <header className="privacy-panel-header">
        <h2 id="privacy-panel-title">
          {count === 0
            ? "Nothing hidden yet"
            : count +
              (count === 1
                ? " detail hidden from the AI"
                : " details hidden from the AI")}
        </h2>
        <button
          type="button"
          className="icon"
          aria-label="Close privacy popover"
          onClick={() => panel.current?.hidePopover()}
        >
          <X size={18} />
        </button>
      </header>
      <div className="privacy-panel-body">
        <section
          className="protected-items"
          aria-labelledby={count ? "masked-items-title" : undefined}
        >
          {count > 0 && (
            <h3 id="masked-items-title" className="sr-only">
              Masked items
            </h3>
          )}
          {count === 0 && (
            <>
              <p className="privacy-example">
                <code>sam@example.test</code> {"→"} <code>[EMAIL_1]</code>
              </p>
            </>
          )}
          {[...groups].map(([kind, items]) => (
            <div key={kind} className="mask-group">
              <h4 className="sr-only">{categories[kind]}</h4>
              {items.map((entry) => {
                const { tag, value } = entry
                const exposed = revealed.get(tag) === value
                const editable = draftValues.has(tag) && canCorrect(entry)
                return (
                  <div key={tag} className="mask-entry">
                    <div className="mask-entry-main">
                      <code className="privacy-placeholder">{tag}</code>
                      <span className="mask-original">
                        {exposed ? value : "••••••"}
                      </span>
                      <button
                        type="button"
                        className="icon mask-reveal"
                        aria-label={(exposed ? "Hide " : "Reveal ") + tag}
                        aria-pressed={exposed}
                        onClick={() => toggleReveal(tag, value)}
                      >
                        {exposed ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                      {editable && (
                        <>
                          <button
                            type="button"
                            className="icon mask-options-trigger"
                            aria-label={"Masking options for " + tag}
                            popoverTarget={"veil-mask-options-" + tag}
                          >
                            <Ellipsis size={16} />
                          </button>
                          <div
                            id={"veil-mask-options-" + tag}
                            className="command-popover mask-options"
                            popover="auto"
                          >
                            <button
                              type="button"
                              onClick={(event) => {
                                event.currentTarget
                                  .closest<HTMLElement>("[popover]")
                                  ?.hidePopover()
                                onExclude(entry)
                              }}
                            >
                              Stop masking {tag}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
        </section>

        <section className="privacy-mode" aria-labelledby="privacy-mode-label">
          <div className="privacy-property-row">
            <label htmlFor="chat-privacy-mode" id="privacy-mode-label">
              Privacy mode
            </label>
            <span className="privacy-select">
              <select
                id="chat-privacy-mode"
                value={mode}
                aria-describedby="privacy-mode-description"
                onChange={(event) =>
                  onMode(
                    event.target.value === "expanded" ? "expanded" : "standard"
                  )
                }
              >
                <option value="standard">Standard</option>
                <option value="expanded">Expanded</option>
              </select>
              <ChevronDown size={13} aria-hidden="true" />
            </span>
          </div>
          <p id="privacy-mode-description">
            {mode === "expanded"
              ? "Also masks labeled personal details in typed messages."
              : "Masks common identifiers and labeled document fields."}
          </p>
        </section>
        <details className="privacy-manual">
          <summary className="privacy-disclosure">
            <span>Mask something missed</span>
            <ChevronDown
              size={14}
              className="disclosure-indicator"
              aria-hidden="true"
            />
          </summary>
          <form className="manual-mask" onSubmit={submitMask}>
            <label htmlFor="manual-mask-value" className="sr-only">
              Exact text from your draft
            </label>
            <div>
              <input
                id="manual-mask-value"
                placeholder="Exact text from your draft"
                maxLength={240}
                autoComplete="off"
                spellCheck={false}
                value={manual}
                onChange={(event) => setManual(event.target.value)}
              />
              <button
                className="icon"
                type="submit"
                aria-label="Add manual mask"
                disabled={!manual.trim()}
              >
                <Plus size={17} />
              </button>
            </div>
            <p role="status">{notice}</p>
          </form>
        </details>
        <details ref={received} className="received-message">
          <summary className="privacy-disclosure">
            What the AI received
            <ChevronDown
              size={14}
              className="disclosure-indicator"
              aria-hidden="true"
            />
          </summary>
          <div className="privacy-property-row">
            {message && (
              <span className="privacy-select">
                <select
                  aria-label="Message to inspect"
                  value={index}
                  onChange={(event) => onSelect(Number(event.target.value))}
                >
                  {messages.map((item, i) => (
                    <option key={i} value={i}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} aria-hidden="true" />
              </span>
            )}
          </div>
          {message ? (
            <>
              <pre tabIndex={0}>
                {replyParts(message.content, vault).map((part, i) =>
                  part.tag ? <mark key={i}>{part.tag}</mark> : part.text
                )}
              </pre>
              {message.demo && (
                <p className="privacy-preview-note">
                  Local demo · no message was sent to the AI
                </p>
              )}
            </>
          ) : (
            <p className="privacy-empty">
              Your masked message will appear here.
            </p>
          )}
        </details>
        {exclusions.length > 0 && (
          <details className="privacy-corrections">
            <summary className="privacy-disclosure">
              <span>Masking exceptions ({exclusions.length})</span>
              <ChevronDown
                size={14}
                className="disclosure-indicator"
                aria-hidden="true"
              />
            </summary>
            {exclusions.map((value, i) => {
              const key = "exception-" + i
              const exposed = revealed.get(key) === value
              return (
                <div key={value} className="mask-entry">
                  <div className="mask-entry-main">
                    <span className="mask-original">
                      {exposed ? value : "••••••"}
                    </span>
                    <button
                      className="icon mask-reveal"
                      type="button"
                      aria-label={
                        (exposed ? "Hide" : "Reveal") + " exception " + (i + 1)
                      }
                      aria-pressed={exposed}
                      onClick={() => toggleReveal(key, value)}
                    >
                      {exposed ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <button
                    className="privacy-text-button"
                    type="button"
                    onClick={() => onRestoreMasking(value)}
                  >
                    Restore masking
                  </button>
                </div>
              )
            })}
          </details>
        )}
        {showHelp && (
          <section
            className="privacy-explainer"
            ref={help}
            id="veil-privacy-help"
          >
            <p>
              This panel shows the personal details Veil found and replaced
              before sending your message to the AI. For example, your name
              becomes [Name_1]. When the AI replies, Veil puts your original
              details back on your device.
            </p>
            <p>
              Original values stay on your device and are cleared when the
              session ends. Detection can miss things, so check what the AI will
              receive.
            </p>
          </section>
        )}
      </div>
      <footer className="privacy-panel-footer">
        {confirmClear ? (
          <>
            <p>Clear this chat’s messages, draft, and local masking data?</p>
            <div>
              <button type="button" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
              <button
                type="button"
                disabled={clearDisabled}
                onClick={() => {
                  panel.current?.hidePopover()
                  onClear()
                  trigger.current?.focus({ preventScroll: true })
                }}
              >
                Clear this chat
              </button>
            </div>
          </>
        ) : (
          <div className="privacy-footer-actions">
            <button
              type="button"
              aria-expanded={showHelp}
              aria-controls={showHelp ? "veil-privacy-help" : undefined}
              onClick={() => {
                setShowHelp(!showHelp)
                if (!showHelp)
                  requestAnimationFrame(() =>
                    help.current?.scrollIntoView({ block: "nearest" })
                  )
              }}
            >
              How it works
            </button>
            <button
              type="button"
              disabled={clearDisabled}
              onClick={() => setConfirmClear(true)}
            >
              Clear data
            </button>
          </div>
        )}
      </footer>
    </>
  )

  return (
    <div
      id="veil-chat-privacy"
      className="privacy-sidebar privacy-popover"
      ref={panel}
      popover="auto"
      role="dialog"
      aria-labelledby="privacy-panel-title"
    >
      {content}
    </div>
  )
}
