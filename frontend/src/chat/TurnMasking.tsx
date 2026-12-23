import { useRef, type ReactNode, type RefObject } from "react"

const tabs = [
  { key: "message", label: "Masked message" },
  { key: "reply", label: "Masked reply" },
] as const

export type MaskingTab = (typeof tabs)[number]["key"]

export function TurnMasking({
  id,
  panel,
  tab,
  open,
  onTab,
  message,
  reply,
  demo,
}: {
  id: string
  panel: RefObject<HTMLElement | null>
  tab: MaskingTab
  open: boolean
  onTab: (tab: MaskingTab) => void
  message: ReactNode
  reply: ReactNode
  demo: boolean
}) {
  const buttons = useRef<Partial<Record<MaskingTab, HTMLButtonElement>>>({})

  return (
    <div className="masking-reveal" data-open={open} inert={!open}>
      <div className="masking-reveal-clip">
        <section
          className="turn-inspection"
          id={id}
          ref={panel}
          tabIndex={-1}
          aria-label="Message masking"
        >
          <div
            className="turn-masking-tabs"
            role="tablist"
            aria-label="Masked exchange"
          >
            {tabs.map(({ key, label }, index) => (
              <button
                key={key}
                ref={(node) => {
                  buttons.current[key] = node ?? undefined
                }}
                type="button"
                role="tab"
                id={id + "-" + key}
                aria-selected={tab === key}
                aria-controls={id + "-" + key + "-panel"}
                tabIndex={tab === key ? 0 : -1}
                onClick={() => onTab(key)}
                onKeyDown={(event) => {
                  let next: MaskingTab
                  switch (event.key) {
                    case "Home":
                      next = "message"
                      break
                    case "End":
                      next = "reply"
                      break
                    case "ArrowLeft":
                    case "ArrowRight":
                      next = tabs[1 - index].key
                      break
                    default:
                      return
                  }
                  event.preventDefault()
                  onTab(next)
                  buttons.current[next]?.focus()
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            className="turn-masking-panel"
            id={id + "-message-panel"}
            role="tabpanel"
            aria-labelledby={id + "-message"}
            tabIndex={0}
            hidden={tab !== "message"}
          >
            <p className="masked-preview-text">{message}</p>
          </div>
          <div
            className="turn-masking-panel"
            id={id + "-reply-panel"}
            role="tabpanel"
            aria-labelledby={id + "-reply"}
            tabIndex={0}
            hidden={tab !== "reply"}
          >
            <p className="masked-preview-text">{reply}</p>
          </div>
          {demo && (
            <p className="masking-demo-note">
              Local demo · No message sent to a model
            </p>
          )}
        </section>
      </div>
    </div>
  )
}
