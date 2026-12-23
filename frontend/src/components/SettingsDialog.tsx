import { useId, useLayoutEffect, useRef, useState } from "react"
import {
  ChatCircleIcon,
  HeartStraightIcon,
  SparkleIcon,
  XIcon,
} from "@phosphor-icons/react"
import "../styles/settings.css"
import { SettingsContent, type SettingsControls } from "./SettingsContent"

const tabs = [
  { key: "chats", label: "Chats", icon: <ChatCircleIcon /> },
  { key: "models", label: "AI Models", icon: <SparkleIcon /> },
  {
    key: "appearance",
    label: "Appearance",
    icon: <span className="settings-color-wheel" />,
  },
  {
    key: "about",
    label: "About & Legal",
    icon: <img src={import.meta.env.BASE_URL + "veil-mark.svg"} alt="" />,
  },
  {
    key: "feedback",
    label: "Feedback",
    icon: <HeartStraightIcon />,
  },
] as const

const feedbackSetting = import.meta.env.VITE_FEEDBACK_URL?.trim()
const feedbackUrl =
  feedbackSetting &&
  /^https?:\/\//i.test(feedbackSetting) &&
  URL.canParse(feedbackSetting)
    ? feedbackSetting
    : undefined
const visibleTabs = tabs.filter((tab) => tab.key !== "feedback" || feedbackUrl)
type Tab = (typeof tabs)[number]["key"]

export default function SettingsDialog({
  openRequest,
  controls,
}: {
  openRequest: number
  controls: SettingsControls
}) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [active, setActive] = useState<Tab>("chats")
  const [contentVersion, setContentVersion] = useState(0)
  const buttons = useRef<Partial<Record<Tab, HTMLButtonElement>>>({})

  useLayoutEffect(() => {
    const node = dialog.current
    if (node && !node.open) node.showModal()
  }, [openRequest])

  return (
    <dialog
      ref={dialog}
      className="settings-dialog"
      aria-labelledby={id + "-title"}
      onClose={() => setContentVersion((version) => version + 1)}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } =
          event.currentTarget.getBoundingClientRect()
        const { clientX: x, clientY: y } = event
        if (x < left || x > right || y < top || y > bottom)
          event.currentTarget.close()
      }}
    >
      <div className="settings-layout">
        <aside className="settings-navigation">
          <h2 id={id + "-title"}>Veil Settings</h2>
          <div
            className="settings-tabs"
            role="tablist"
            aria-label="Settings categories"
          >
            {visibleTabs.map(({ key, label, icon }, index) => (
              <button
                key={key}
                ref={(node) => {
                  buttons.current[key] = node ?? undefined
                }}
                id={id + "-" + key}
                type="button"
                role="tab"
                aria-selected={key === active}
                aria-controls={id + "-" + key + "-pane"}
                tabIndex={key === active ? 0 : -1}
                onClick={() => setActive(key)}
                onKeyDown={(event) => {
                  const last = visibleTabs.length - 1
                  let next: number
                  switch (event.key) {
                    case "Home":
                      next = 0
                      break
                    case "End":
                      next = last
                      break
                    case "ArrowDown":
                    case "ArrowRight":
                      next = index === last ? 0 : index + 1
                      break
                    case "ArrowUp":
                    case "ArrowLeft":
                      next = index === 0 ? last : index - 1
                      break
                    default:
                      return
                  }
                  event.preventDefault()
                  const tab = visibleTabs[next].key
                  setActive(tab)
                  buttons.current[tab]?.focus()
                }}
              >
                <span
                  className={"settings-tab-icon settings-tab-icon--" + key}
                  aria-hidden="true"
                >
                  {icon}
                </span>
                {label}
              </button>
            ))}
          </div>
        </aside>
        <button
          type="button"
          className="icon settings-close"
          aria-label="Close settings"
          title="Close settings"
          autoFocus
          onClick={() => dialog.current?.close()}
        >
          <XIcon aria-hidden="true" />
        </button>
        {visibleTabs.map(({ key, label }) => (
          <section
            key={key}
            id={id + "-" + key + "-pane"}
            className="settings-pane"
            role="tabpanel"
            aria-labelledby={id + "-" + key}
            tabIndex={0}
            hidden={key !== active}
          >
            <h3>{label}</h3>
            <SettingsContent
              key={contentVersion}
              section={key}
              controls={controls}
              feedbackUrl={feedbackUrl}
            />
          </section>
        ))}
      </div>
    </dialog>
  )
}
