import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowUp,
  Sparkles,
  ContactRound,
  Fingerprint,
  Check,
  ChevronDown,
  Copy,
  Eye,
  Pencil,
  FilePenLine,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Plus,
  RotateCcw,
  ScanLine,
  Settings2,
  SlidersHorizontal,
  ShieldCheck,
  Square,
  X,
} from "lucide-react"
import {
  canCorrect,
  mask,
  placeholderKind,
  replyParts,
  restore,
  type MaskSettings,
  type MaskedValue,
  type Vault,
} from "./privacy/privacy"
import { PrivacyPanel } from "./privacy/PrivacyPanel"
import { DraftEditor } from "./chat/DraftEditor"
import { ReplyActions } from "./chat/ReplyActions"
import { demoReply } from "./chat/demoReply"
import { streamChat } from "./chat/stream"
import { AttachmentGuide } from "./attachments/AttachmentGuide"
import {
  attachmentTypes,
  detectionNote,
  maxDocumentLength,
  messageWithAttachment,
  readAttachment,
  type Attachment,
} from "./attachments/attachment"
import { useAttachmentGuide } from "./attachments/useAttachmentGuide"
import { useChatScroll } from "./chat/useChatScroll"
import { RestoredReply } from "./chat/RestoredReply"
import "./styles/workspace.css"
import "./styles/conversation.css"

const mark = import.meta.env.BASE_URL + "veil-mark.svg"

type Turn = {
  user: string
  attachment?: Attachment
  maskCount: number
  answer: string
  demo: boolean
  model: string
  feedback?: "up" | "down"
  state: "complete" | "pending" | "stopped" | "failed"
  error?: string
}
type Conversation = {
  id: string
  draft: string
  attachment?: Attachment
  attachmentError?: string
  turns: Turn[]
  vault: Vault
  privacy: MaskSettings
}
const fresh = (): Conversation => ({
  id: crypto.randomUUID(),
  draft: "",
  turns: [],
  vault: new Map(),
  privacy: { mode: "standard", manual: [], excluded: [] },
})
const starters = [
  {
    icon: FilePenLine,
    title: "Draft an email reminder",
    prompt: "Draft a short project review reminder for sam@example.test.",
  },
  {
    icon: ContactRound,
    title: "Format a phone number",
    prompt:
      "Format this sample contact for a sign-up sheet: Sam, +91 98765 43210.",
  },
  {
    icon: Fingerprint,
    title: "Review a PAN entry",
    prompt: "Draft a confirmation for the sample PAN ABCDE1234F.",
  },
]
const title = (c: Conversation) => {
  const first = c.turns[0]
  return (
    first?.user.trim().slice(0, 42) ||
    (first?.attachment ? "Document chat" : "New chat")
  )
}
const seenKey = "veil.masking-intro.seen"
function firstVisit() {
  try {
    return !localStorage.getItem(seenKey)
  } catch {
    return true
  }
}

function Intro({ close }: { close: () => void }) {
  const [step, setStep] = useState(0)
  useEffect(() => {
    try {
      localStorage.setItem(seenKey, "1")
    } catch {
      /* Optional visit preference. */
    }
    const a = setTimeout(() => setStep(1), 1000),
      b = setTimeout(() => setStep(2), 2500)
    return () => {
      clearTimeout(a)
      clearTimeout(b)
    }
  }, [])
  return (
    <div className="intro-strip">
      <ScanLine size={17} />
      <div className="motion-sequence">
        <span>
          {
            ["Your draft", "What the model sees", "Restored on your device"][
              step
            ]
          }
        </span>
        <code key={step}>{step === 1 ? "[EMAIL_1]" : "sam@example.test"}</code>
      </div>
      <div className="static-sequence">Email → [EMAIL_1] → original email</div>
      <button
        aria-label="Dismiss masking introduction"
        className="icon"
        onClick={close}
      >
        <X size={15} />
      </button>
    </div>
  )
}

function MaskedText({ text, vault }: { text: string; vault: Vault }) {
  return replyParts(text, vault).map((part, index) =>
    part.tag ? <mark key={index}>{part.tag}</mark> : part.text
  )
}

export default function App() {
  const [chats, setChats] = useState<Conversation[]>(() => [fresh()])
  const [index, setIndex] = useState(0)
  const chat = chats[index]
  const [preview, setPreview] = useState(false)
  const [intro, setIntro] = useState(firstVisit)
  const [introRun, setIntroRun] = useState(0)
  const [nav, setNav] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const navigationToggle = useRef<HTMLButtonElement>(null)
  const sidebarToggle = useRef<HTMLButtonElement>(null)
  const [selectedMessage, setSelectedMessage] = useState<number | null>(null)
  const [inspectedTurn, setInspectedTurn] = useState<number | null>(null)
  const turnInspection = useRef<HTMLElement>(null)
  const privacyTrigger = useRef<HTMLButtonElement>(null)
  const composer = useRef<HTMLFormElement>(null)
  const privacyMenu = useRef<HTMLDivElement>(null)
  const modelMenu = useRef<HTMLDivElement>(null)
  const [messageStatus, setMessageStatus] = useState("")
  const [provider, setProvider] = useState<{
    ready: boolean
    model: string
  } | null>(null)
  const [statusError, setStatusError] = useState(false)
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const setup = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const { viewport, latestMessage } = useChatScroll(chat.id, chat.turns.length)
  const [reading, setReading] = useState<string | null>(null)
  const inspection = useRef<HTMLElement>(null)
  const guide = useAttachmentGuide(importFile)
  const readingHere = reading === chat.id
  const hasAttachment = Boolean(chat.attachment)
  const hasDraft = Boolean(chat.draft || hasAttachment)
  const canSend =
    !readingHere && Boolean(chat.draft.trim() || chat.attachment?.text.trim())
  const showPreview = preview || hasAttachment
  const proposal = useMemo(() => {
    const message = mask(chat.draft, chat.vault, false, chat.privacy)
    const attached = chat.attachment?.text
      ? mask(chat.attachment.text, message.vault, true, chat.privacy)
      : null
    return {
      message: message.masked,
      ranges: message.ranges,
      attachment: attached?.masked,
      vault: attached?.vault ?? message.vault,
      entries: new Map([...message.entries, ...(attached?.entries ?? [])]),
      count: attached
        ? new Set([...message.detected, ...attached.detected]).size
        : message.count,
    }
  }, [chat.draft, chat.attachment, chat.vault, chat.privacy])
  const latest = chat.turns.at(-1)
  const maskCount = [...proposal.vault.keys()].filter(
    (tag) => placeholderKind(tag) !== "TEXT"
  ).length
  const draftPayload = messageWithAttachment(
    proposal.message,
    proposal.attachment
  )
  const inspectedMessages = chat.turns.map((turn, i) => ({
    label: "Message " + (i + 1),
    content: messageWithAttachment(turn.user, turn.attachment?.text),
    demo: turn.demo,
  }))
  if (draftPayload.trim())
    inspectedMessages.push({
      label: "Draft preview",
      content: draftPayload,
      demo: false,
    })
  const visibleChats = chats
    .map((item, i) => ({ item, i }))
    .filter(
      ({ item }) =>
        item.turns.length ||
        item.draft ||
        item.attachment ||
        item.id === reading
    )
  const label = provider?.ready ? provider.model : "Local demo"
  function checkProvider(signal?: AbortSignal) {
    return fetch("/api/status", { signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to check model")
        return response.json()
      })
      .then(
        (status) => {
          if (!signal?.aborted) {
            setProvider(status)
            setStatusError(false)
          }
        },
        () => {
          if (!signal?.aborted) {
            setProvider(null)
            setStatusError(true)
          }
        }
      )
  }
  useEffect(() => {
    const statusRequest = new AbortController()
    void checkProvider(statusRequest.signal)
    return () => {
      statusRequest.abort()
      controller.current?.abort()
    }
  }, [])
  function update(id: string, change: (c: Conversation) => Conversation) {
    setChats((all) => all.map((c) => (c.id === id ? change(c) : c)))
  }
  function draft(text: string) {
    update(chat.id, (c) => ({ ...c, draft: text }))
  }
  async function importFile(file: File) {
    if (reading || busy) return
    const id = chat.id
    setReading(id)
    update(id, (c) => ({ ...c, attachmentError: undefined }))
    try {
      const attachment = await readAttachment(file)
      update(id, (c) => ({ ...c, attachment }))
      setIntro(false)
    } catch (error) {
      update(id, (c) => ({
        ...c,
        attachmentError:
          error instanceof Error
            ? error.message
            : "Veil couldn’t read this file.",
      }))
    } finally {
      setReading(null)
    }
  }
  function changeAttachment(text: string) {
    update(chat.id, (c) =>
      c.attachment ? { ...c, attachment: { ...c.attachment, text } } : c
    )
  }
  function togglePreview() {
    if (hasAttachment) inspection.current?.focus()
    else setPreview(!preview)
  }
  function closeNavigation() {
    setNav(false)
    navigationToggle.current?.focus()
  }
  function toggleSidebar() {
    setCollapsed(!collapsed)
    requestAnimationFrame(() => {
      const target = collapsed
        ? sidebarToggle.current
        : navigationToggle.current
      target?.focus()
    })
  }
  function chooseStarter(prompt: string) {
    draft(prompt)
    setPreview(true)
    setIntro(false)
    input.current?.focus()
  }
  function select(i: number) {
    setIndex(i)
    setMessageStatus("")
    setNav(false)
    setPreview(false)
    setIntro(false)
    setSelectedMessage(null)
    setInspectedTurn(null)
  }
  function newChat() {
    const blank = chats.findIndex(
      (c) =>
        !c.turns.length &&
        !c.draft &&
        !c.attachment &&
        !c.privacy.manual.length &&
        !c.privacy.excluded.length &&
        c.privacy.mode === "standard" &&
        c.id !== reading
    )
    if (blank >= 0) select(blank)
    else {
      setChats((all) => [...all, fresh()])
      select(chats.length)
    }
    input.current?.focus()
  }
  async function send() {
    if (controller.current || guide.dialog.current?.open || !canSend) return
    const live = Boolean(provider?.ready)
    setSelectedMessage(null)
    setInspectedTurn(null)
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setIntro(false)
    input.current?.focus({ preventScroll: true })
    const id = chat.id
    const history = chat.turns
      .filter((t) => t.state === "complete" && !t.demo)
      .flatMap((t) => [
        {
          role: "user",
          content: messageWithAttachment(t.user, t.attachment?.text),
        },
        { role: "assistant", content: t.answer },
      ])
    const part: Turn = {
      user: proposal.message,
      attachment:
        chat.attachment && proposal.attachment
          ? { name: chat.attachment.name, text: proposal.attachment }
          : undefined,
      answer: "",
      maskCount: proposal.count,
      demo: !live,
      model: live ? label : "Local demo",
      state: "pending",
    }
    update(id, (c) => ({
      ...c,
      draft: "",
      attachment: undefined,
      attachmentError: undefined,
      vault: proposal.vault,
      turns: [...c.turns, part],
    }))
    function revise(patch: Partial<Turn>) {
      update(id, (c) => ({
        ...c,
        turns: c.turns.map((t, i) =>
          i === c.turns.length - 1 ? { ...t, ...patch } : t
        ),
      }))
    }
    try {
      const payload = messageWithAttachment(part.user, part.attachment?.text)
      const answer = live
        ? await streamChat(
            [...history, { role: "user", content: payload }],
            abort.signal,
            (answer) => revise({ answer })
          )
        : await demoReply(payload, abort.signal)
      revise({ answer, state: "complete" })
    } catch (err) {
      revise({
        state: abort.signal.aborted ? "stopped" : "failed",
        error: abort.signal.aborted
          ? "Reply stopped."
          : err instanceof Error
            ? err.message
            : "The connection failed.",
      })
    } finally {
      controller.current = null
      setBusy(false)
    }
  }
  function editTurn(turn: Turn) {
    if (busy || readingHere) return
    if (
      hasDraft &&
      !window.confirm("Replace your current draft with this message?")
    )
      return
    update(chat.id, (c) => ({
      ...c,
      draft: restore(turn.user, chat.vault),
      attachment: turn.attachment
        ? {
            ...turn.attachment,
            text: restore(turn.attachment.text, chat.vault),
          }
        : undefined,
      attachmentError: undefined,
    }))
    input.current?.focus()
  }
  async function copyMessage(turn: Turn) {
    try {
      await navigator.clipboard.writeText(restore(turn.user, chat.vault))
      setMessageStatus("Copied message.")
    } catch {
      setMessageStatus("Clipboard unavailable. Select the message to copy it.")
    }
  }
  function inspectTurn(index: number) {
    setInspectedTurn(index)
    requestAnimationFrame(() => turnInspection.current?.focus())
  }
  function changePrivacy(change: Partial<MaskSettings>) {
    update(chat.id, (c) => ({ ...c, privacy: { ...c.privacy, ...change } }))
  }
  function addManualMask(value: string) {
    const exact = value.trim()
    if (!exact) return "Enter the exact text to mask."
    if (
      ![chat.draft, chat.attachment?.text].some((text) => text?.includes(exact))
    )
      return "That text is missing from the current draft."
    if (chat.privacy.manual.includes(exact))
      return "This text is already masked."
    changePrivacy({ manual: [...chat.privacy.manual, exact] })
    setSelectedMessage(null)
    return ""
  }
  function excludeMatch(entry: MaskedValue) {
    if (
      !proposal.entries.has(entry.tag) ||
      !canCorrect(entry) ||
      chat.privacy.excluded.includes(entry.value)
    )
      return
    changePrivacy({ excluded: [...chat.privacy.excluded, entry.value] })
    setSelectedMessage(null)
  }
  function clearChat() {
    if (busy || readingHere) return
    update(chat.id, () => fresh())
    setSelectedMessage(null)
    setInspectedTurn(null)
    setPreview(false)
  }
  const guideLink = (
    <button
      type="button"
      className="attachment-link"
      aria-haspopup="dialog"
      disabled={busy}
      onClick={() => guide.open({ kind: "reference" })}
    >
      What gets masked?
    </button>
  )
  return (
    <div
      className={
        "app-shell" +
        (collapsed ? " sidebar-collapsed" : "") +
        (nav ? " navigation-open" : "")
      }
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        event.dataTransfer.dropEffect =
          busy || reading || guide.dialog.current?.open ? "none" : "copy"
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        if (busy || reading || guide.dialog.current?.open) return
        if (event.dataTransfer.files.length !== 1) {
          update(chat.id, (c) => ({
            ...c,
            attachmentError: "Attach one file at a time.",
          }))
          return
        }
        const file = event.dataTransfer.files[0]
        if (file) {
          input.current?.focus()
          guide.open({ kind: "drop", file })
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && nav) closeNavigation()
      }}
    >
      <button
        type="button"
        className="scrim"
        aria-label="Close navigation"
        onClick={closeNavigation}
      />
      <aside
        id="chat-navigation"
        className={"side " + (nav ? "shown" : "")}
        aria-label="Chat navigation"
      >
        <div className="brand">
          <img src={mark} alt="" />
          <span>Veil</span>
          <button
            ref={sidebarToggle}
            className="desktop-collapse icon"
            aria-label="Collapse sidebar"
            aria-controls="chat-navigation"
            aria-expanded={!collapsed}
            onClick={toggleSidebar}
          >
            <PanelLeftClose size={17} />
          </button>
          <button
            className="mobile icon"
            aria-label="Close navigation"
            onClick={closeNavigation}
          >
            <PanelLeftClose size={18} />
          </button>
        </div>
        <button className="start" disabled={busy} onClick={newChat}>
          <span className="start-icon">
            <Plus size={17} />
          </span>
          New chat
        </button>
        <nav className="chat-list" aria-label="Session chats">
          {visibleChats.length > 0 && <p className="slabel">This session</p>}
          {visibleChats.map(({ item, i }) => (
            <button
              key={item.id}
              title={item.turns.length ? title(item) : "Unsent draft"}
              aria-current={i === index ? "page" : undefined}
              disabled={busy && i !== index}
              onClick={() => select(i)}
            >
              <MessageSquare size={15} />
              <span>{item.turns.length ? title(item) : "Unsent draft"}</span>
            </button>
          ))}
        </nav>
        <div className="side-bottom">
          <button
            onClick={() => {
              setIntro(true)
              setIntroRun((n) => n + 1)
              setNav(false)
            }}
          >
            <ScanLine size={16} />
            <span title="How masking works">How masking works</span>
          </button>
          <button
            onClick={() => {
              setNav(false)
              setup.current?.showModal()
            }}
          >
            <Settings2 size={16} />
            <span title="Model connection">Model connection</span>
          </button>
        </div>
      </aside>
      <main className={"main-pane" + (latest ? " has-conversation" : "")}>
        <header className="top">
          <button
            ref={navigationToggle}
            className="open-nav icon"
            aria-label="Open navigation"
            aria-controls="chat-navigation"
            aria-expanded={nav}
            onClick={() => {
              if (matchMedia("(max-width: 760px)").matches) {
                setNav(true)
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLButtonElement>(".brand .mobile")
                    ?.focus()
                )
              } else toggleSidebar()
            }}
          >
            <span className="mobile">
              <Menu size={19} />
            </span>
            <span className="desktop-collapse">
              <PanelLeftOpen size={18} />
            </span>
          </button>
          <span className="top-label">
            {latest ? title(chat) : "New conversation"}
          </span>
          <button
            className="mobile icon mobile-settings"
            aria-label="Open model settings"
            onClick={() => setup.current?.showModal()}
          >
            <Settings2 size={17} />
          </button>
          <button
            type="button"
            ref={privacyTrigger}
            className="privacy-opening"
            popoverTarget="veil-chat-privacy"
          >
            <ShieldCheck size={16} /> <span>Privacy</span>
            {maskCount > 0 && (
              <span
                className="privacy-count"
                aria-label={maskCount + " hidden details"}
              >
                {maskCount}
              </span>
            )}
          </button>
        </header>
        <div className={"room " + (latest ? "in-chat" : "")}>
          {!latest && (
            <h1 className="welcome" data-has-draft={hasDraft}>
              <img src={mark} alt="" />
              Veil
            </h1>
          )}
          {latest && (
            <div
              className="messages"
              ref={viewport}
              tabIndex={0}
              aria-label="Chat history"
            >
              <div className="thread-column">
                <header className="thread-heading">
                  <h1>{title(chat)}</h1>
                  <p>
                    <ShieldCheck size={15} /> Masking runs on your device
                  </p>
                </header>
                <div role="log" aria-label="Conversation">
                  {chat.turns.map((t, i) => (
                    <article
                      key={chat.id + ":" + i}
                      ref={t === latest ? latestMessage : undefined}
                      data-latest={t === latest || undefined}
                    >
                      <div className="user-msg">
                        {t.attachment && (
                          <span className="sent-attachment">
                            <Paperclip size={14} /> {t.attachment.name}
                          </span>
                        )}
                        {restore(t.user, chat.vault)}
                      </div>
                      <div
                        className="user-message-actions"
                        role="group"
                        aria-label="Message actions"
                      >
                        <button
                          type="button"
                          className="icon"
                          title="Copy message"
                          aria-label="Copy message"
                          disabled={!t.user.trim()}
                          onClick={() => void copyMessage(t)}
                        >
                          <Copy size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon"
                          title="Edit message"
                          aria-label="Edit message"
                          disabled={busy || readingHere}
                          onClick={() => editTurn(t)}
                        >
                          <Pencil size={16} />
                        </button>
                      </div>
                      {t.maskCount > 0 && (
                        <div className="sent-mask-summary">
                          <span>
                            {t.maskCount}{" "}
                            {t.maskCount === 1 ? "detail" : "details"} hidden
                          </span>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            aria-expanded={inspectedTurn === i}
                            aria-controls={
                              inspectedTurn === i
                                ? "veil-sent-preview-" + i
                                : undefined
                            }
                            onClick={() =>
                              setInspectedTurn(inspectedTurn === i ? null : i)
                            }
                          >
                            {inspectedTurn === i ? "Hide" : "View"}
                          </button>
                        </div>
                      )}
                      {inspectedTurn === i && (
                        <section
                          className="inspection turn-inspection"
                          id={"veil-sent-preview-" + i}
                          ref={turnInspection}
                          tabIndex={-1}
                          aria-label="Masked sent message"
                        >
                          <div className="turn-inspection-heading">
                            <strong>What the AI received</strong>
                            {!t.maskCount && (
                              <button
                                type="button"
                                className="icon"
                                aria-label="Close masked message"
                                onClick={() => setInspectedTurn(null)}
                              >
                                <X size={15} />
                              </button>
                            )}
                          </div>
                          {t.demo && (
                            <small>
                              Local demo · no message was sent to the AI
                            </small>
                          )}
                          <p>
                            <MaskedText
                              text={messageWithAttachment(
                                t.user,
                                t.attachment?.text
                              )}
                              vault={chat.vault}
                            />
                          </p>
                        </section>
                      )}
                      <div className="assistant-response">
                        <div className="speaker">
                          <Sparkles size={16} aria-hidden="true" />
                          <span className="response-model">{t.model}</span>
                        </div>
                        <p className="answer">
                          {t.answer ? (
                            <RestoredReply
                              text={t.answer}
                              vault={chat.vault}
                              streaming={t.state === "pending"}
                            />
                          ) : t.state === "pending" ? (
                            "Thinking…"
                          ) : null}
                        </p>
                        {t.error && (
                          <div className="error">
                            {t.error}{" "}
                            <button
                              onClick={() => editTurn(t)}
                              disabled={busy || readingHere}
                            >
                              Edit and resend
                            </button>
                          </div>
                        )}
                        {t.state === "complete" && (
                          <ReplyActions
                            visibleReply={restore(t.answer, chat.vault)}
                            maskedReply={t.answer}
                            onInspect={() => inspectTurn(i)}
                            feedback={t.feedback}
                            onFeedback={(feedback) =>
                              update(chat.id, (c) => ({
                                ...c,
                                turns: c.turns.map((turn, position) =>
                                  position === i ? { ...turn, feedback } : turn
                                ),
                              }))
                            }
                          />
                        )}
                      </div>
                    </article>
                  ))}
                  <span className="sr-only" role="status">
                    {messageStatus}
                  </span>
                </div>
              </div>
            </div>
          )}
          <div className="compose-area">
            <form
              className="composer"
              ref={composer}
              onSubmit={(e) => {
                e.preventDefault()
                void send()
              }}
            >
              <DraftEditor
                key={chat.id}
                input={input}
                value={chat.draft}
                ranges={proposal.ranges}
                placeholder={latest ? "Reply…" : "Write a message…"}
                onChange={draft}
                onSend={() => void send()}
              />
              {chat.attachment && (
                <div className="attachment-chip">
                  <Paperclip size={15} />
                  <span title={chat.attachment.name}>
                    {chat.attachment.name}
                  </span>
                  <button
                    type="button"
                    className="icon"
                    aria-label="Remove attachment"
                    onClick={() =>
                      update(chat.id, (c) => ({ ...c, attachment: undefined }))
                    }
                  >
                    <X size={15} />
                  </button>
                </div>
              )}
              {latest && intro && (
                <Intro key={introRun} close={() => setIntro(false)} />
              )}
              <div className="toolbar">
                <div className="privacy-actions">
                  <button
                    type="button"
                    className="icon attach-button"
                    aria-label="Attach a file"
                    aria-haspopup="dialog"
                    title="Attach a file"
                    disabled={busy || Boolean(reading)}
                    onClick={() => guide.open({ kind: "picker" })}
                  >
                    <Paperclip size={18} />
                  </button>
                  <button
                    type="button"
                    className="inspect-btn"
                    aria-label="Privacy options"
                    popoverTarget="veil-privacy-menu"
                  >
                    <SlidersHorizontal size={16} />
                    <span>Privacy</span>
                  </button>

                  <span className="toolbar-guide-link">{guideLink}</span>
                  {proposal.count > 0 && (
                    <button
                      type="button"
                      className="mask-count"
                      aria-label={proposal.count + " masked"}
                      aria-controls="masking-inspection"
                      aria-expanded={showPreview}
                      onClick={togglePreview}
                    >
                      <span aria-hidden="true">
                        {proposal.count}
                        <span className="mask-count-label"> masked</span>
                      </span>
                    </button>
                  )}
                </div>
                <div className="model-actions">
                  <button
                    type="button"
                    className="model"
                    popoverTarget="veil-model-menu"
                  >
                    <i className={provider?.ready ? "online" : ""} />
                    <span className="model-label">{label}</span>
                    <ChevronDown size={12} />
                  </button>
                  {busy ? (
                    <button
                      className="submit"
                      type="button"
                      aria-label="Stop response"
                      onClick={() => controller.current?.abort()}
                    >
                      <Square size={14} />
                    </button>
                  ) : (
                    <button
                      className="submit"
                      disabled={!canSend}
                      aria-label="Send message"
                    >
                      <ArrowUp size={19} />
                    </button>
                  )}
                </div>
              </div>
              <div
                className="command-popover privacy-command"
                id="veil-privacy-menu"
                popover="auto"
                ref={privacyMenu}
                aria-label="Privacy options"
              >
                <button
                  type="button"
                  onClick={() => {
                    privacyMenu.current?.hidePopover()
                    togglePreview()
                  }}
                >
                  <Eye size={16} />
                  <span>
                    <strong>
                      {showPreview && !hasAttachment
                        ? "Hide masking preview"
                        : "Preview masked message"}
                    </strong>
                    <small>See what the AI receives</small>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    privacyMenu.current?.hidePopover()
                    setIntro(true)
                    setIntroRun((run) => run + 1)
                  }}
                >
                  <ScanLine size={16} />
                  <span>
                    <strong>How masking works</strong>
                    <small>Replay the masking example</small>
                  </span>
                </button>
              </div>
              <div
                className="command-popover model-command"
                id="veil-model-menu"
                popover="auto"
                ref={modelMenu}
                aria-label="Model options"
              >
                <div className="command-state">
                  <Check size={16} />
                  <span>
                    <strong>{label}</strong>
                    <small>
                      {provider?.ready
                        ? "Connected model"
                        : "Replies run locally in demo mode"}
                    </small>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    modelMenu.current?.hidePopover()
                    setup.current?.showModal()
                  }}
                >
                  <Settings2 size={16} />
                  <span>
                    <strong>Model connection</strong>
                    <small>Manage your model setup</small>
                  </span>
                </button>
              </div>
              <input
                type="file"
                ref={guide.picker}
                accept={attachmentTypes}
                hidden
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ""
                  if (file) void importFile(file)
                }}
              />
            </form>
            {latest ? (
              <p className="chat-session-note">
                Masking runs on your device. Chats are kept for this session.
              </p>
            ) : (
              <div className="under-composer">
                {intro ? (
                  <Intro key={introRun} close={() => setIntro(false)} />
                ) : (
                  <p className="device-note">
                    <ShieldCheck size={15} /> Masking runs on your device
                  </p>
                )}
                <span className="support-guide-link">{guideLink}</span>
              </div>
            )}
            <div className="attachment-help">
              <span role="status">
                {readingHere
                  ? "Reading file on this device…"
                  : hasAttachment
                    ? "Document ready to review"
                    : ""}
              </span>
            </div>
            {chat.attachmentError && (
              <p className="attachment-error" role="alert">
                {chat.attachmentError}
              </p>
            )}
            {chat.attachment && (
              <details key={chat.attachment.name} className="attachment-editor">
                <summary>Edit extracted text</summary>
                <textarea
                  aria-label="Extracted document text"
                  spellCheck={false}
                  maxLength={maxDocumentLength}
                  value={chat.attachment.text}
                  onChange={(event) => changeAttachment(event.target.value)}
                />
              </details>
            )}
            {showPreview && (
              <section
                className="inspection"
                ref={inspection}
                tabIndex={0}
                id="masking-inspection"
                aria-label="Masking preview"
              >
                <strong>What the AI sees</strong>
                {hasAttachment && (
                  <div className="attachment-review-note">{detectionNote}</div>
                )}
                <p>
                  <MaskedText
                    text={
                      hasDraft
                        ? messageWithAttachment(
                            proposal.message,
                            proposal.attachment
                          ) ||
                          "Add document text or write a message to preview it."
                        : latest
                          ? messageWithAttachment(
                              latest.user,
                              latest.attachment?.text
                            )
                          : "Type a message to preview its masked text."
                    }
                    vault={hasDraft ? proposal.vault : chat.vault}
                  />
                </p>
                {!hasDraft && latest?.answer && (
                  <>
                    <strong>Masked reply</strong>
                    <p>
                      <MaskedText text={latest.answer} vault={chat.vault} />
                    </p>
                  </>
                )}
              </section>
            )}
            {!latest && (
              <div className="suggestions" aria-label="Example prompts">
                {starters.map(({ icon: Icon, title, prompt }) => (
                  <button
                    key={title}
                    className="sample-btn"
                    onClick={() => chooseStarter(prompt)}
                  >
                    <Icon size={17} aria-hidden="true" />
                    <span>{title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {!latest && (
          <footer className="note">
            Conversations are kept for this session
          </footer>
        )}
      </main>
      <PrivacyPanel
        key={chat.id}
        composer={composer}
        trigger={privacyTrigger}
        mode={chat.privacy.mode}
        onMode={(mode) => {
          changePrivacy({ mode })
          setSelectedMessage(null)
        }}
        vault={proposal.vault}
        draftValues={proposal.entries}
        messages={inspectedMessages}
        selected={selectedMessage}
        onSelect={setSelectedMessage}
        onMask={addManualMask}
        onExclude={excludeMatch}
        exclusions={chat.privacy.excluded}
        onRestoreMasking={(value) =>
          changePrivacy({
            excluded: chat.privacy.excluded.filter((item) => item !== value),
          })
        }
        onClear={clearChat}
        clearDisabled={
          busy ||
          readingHere ||
          !(
            hasDraft ||
            latest ||
            proposal.vault.size ||
            chat.privacy.manual.length ||
            chat.privacy.excluded.length ||
            chat.privacy.mode !== "standard"
          )
        }
      />
      <AttachmentGuide
        dialog={guide.dialog}
        dismiss={guide.dismiss}
        proceed={guide.proceed}
      />
      <dialog
        className="model-dialog"
        ref={setup}
        onClick={(e) => {
          if (e.target === setup.current) setup.current.close()
        }}
      >
        <div className="dialog-top">
          <Settings2 size={19} />
          <button
            className="icon"
            aria-label="Close settings"
            onClick={() => setup.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <h2>Model connection</h2>
        {provider?.ready ? (
          <p>
            <Check size={15} /> Server key configured for{" "}
            <code>{provider.model}</code>.
          </p>
        ) : (
          <>
            <p>
              {statusError
                ? "The chat server is unavailable. Start it from the backend folder."
                : "Live replies need a server API key. The local demo works while the model is disconnected."}
            </p>
            <ol>
              <li>
                Copy <code>.env.example</code> to <code>.env</code> in the
                backend folder.
              </li>
              <li>
                Set <code>OPENAI_API_KEY</code> to your own key.
              </li>
              <li>Restart the server, then check the connection.</li>
            </ol>
          </>
        )}
        <button className="check" onClick={() => void checkProvider()}>
          <RotateCcw size={14} />
          Check connection
        </button>
      </dialog>
    </div>
  )
}
