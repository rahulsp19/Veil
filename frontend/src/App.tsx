import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowUpIcon,
  SparkleIcon,
  IdentificationCardIcon,
  FingerprintIcon,
  CheckIcon,
  CaretDownIcon,
  FilesIcon,
  PencilSimpleIcon,
  FileTextIcon,
  ListIcon,
  ChatCircleIcon,
  SidebarSimpleIcon,
  PaperclipIcon,
  PlusIcon,
  ArrowCounterClockwiseIcon,
  ScanIcon,
  GearSixIcon,
  FadersIcon,
  ShieldCheckIcon,
  StopIcon,
  XIcon,
} from "@phosphor-icons/react"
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
import { AttachmentDialog } from "./attachments/AttachmentDialog"
import {
  attachmentTypes,
  messageWithAttachment,
  readAttachment,
  type Attachment,
} from "./attachments/attachment"
import { useAttachmentDialog } from "./attachments/useAttachmentDialog"
import { useChatScroll } from "./chat/useChatScroll"
import { RestoredReply } from "./chat/RestoredReply"
import { TurnMasking, type MaskingTab } from "./chat/TurnMasking"
import { themes, type Theme } from "./lib/theme"
import { DialogLoadBoundary } from "./components/DialogLoadBoundary"
import { ReplyProgress } from "./chat/ReplyProgress"
import { readDevice, writeDevice } from "./lib/deviceStorage"
import {
  loadConnections,
  saveConnections,
  type Connection,
  type ModelChoice,
  type Provider,
} from "./lib/modelConnections"
import "./styles/workspace.css"
import "./styles/conversation.css"
import "./styles/themes.css"

const mark = import.meta.env.BASE_URL + "veil-mark.svg"
const SettingsDialog = lazy(() => import("./components/SettingsDialog"))
const AttachmentReview = lazy(() => import("./attachments/AttachmentReview"))

type Turn = {
  user: string
  attachment?: Attachment
  maskCount: number
  maskTypes?: Record<string, number>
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
const historyKey = "veil.chat-history"
const chatsKey = "veil.saved-chats"

function savedChats() {
  if (!readDevice<boolean>(historyKey, false)) return [fresh()]
  const stored = readDevice<
    (Omit<Conversation, "vault"> & { vault: [string, string][] })[]
  >(chatsKey, [])
  if (!Array.isArray(stored)) return [fresh()]
  const chats = stored.flatMap((chat) => {
    if (
      typeof chat?.id !== "string" ||
      !Array.isArray(chat.turns) ||
      !Array.isArray(chat.vault) ||
      !Array.isArray(chat.privacy?.manual) ||
      !Array.isArray(chat.privacy?.excluded)
    )
      return []
    const vault = new Map(
      chat.vault.filter(
        (pair) =>
          Array.isArray(pair) && pair.every((item) => typeof item === "string")
      )
    )
    const turns = chat.turns.map((turn): Turn =>
      turn.state === "pending"
        ? {
            ...turn,
            state: "stopped",
            error: "Reply interrupted when this tab closed.",
          }
        : turn
    )
    return [{ ...fresh(), id: chat.id, vault, turns, privacy: chat.privacy }]
  })
  return chats.length ? chats : [fresh()]
}
const starters = [
  {
    icon: FileTextIcon,
    title: "Draft an email reminder",
    prompt: "Draft a short project review reminder for sam@example.test.",
  },
  {
    icon: IdentificationCardIcon,
    title: "Format a phone number",
    prompt:
      "Format this sample contact for a sign-up sheet: Sam, +91 98765 43210.",
  },
  {
    icon: FingerprintIcon,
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
      <ScanIcon />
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
        title="Dismiss masking introduction"
        className="icon"
        onClick={close}
      >
        <XIcon />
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
  const [chats, setChats] = useState<Conversation[]>(savedChats)
  const [historyEnabled, setHistoryEnabled] = useState(
    () => readDevice<boolean>(historyKey, false) === true
  )
  const [historyNotice, setHistoryNotice] = useState("")
  const [connections, setConnections] = useState(loadConnections)
  const [defaultModel, setDefaultModel] = useState<ModelChoice>(() =>
    readDevice("veil.default-model", "server")
  )
  const [theme, setTheme] = useState<Theme>(() => {
    const value = readDevice<Theme>("veil.theme", "Veil")
    return themes.includes(value) ? value : "Veil"
  })
  const [index, setIndex] = useState(0)
  const chat = chats[index]
  const [attachmentReviewChat, setAttachmentReviewChat] = useState<
    string | null
  >(null)
  const attachmentReviewTrigger = useRef<HTMLButtonElement>(null)
  const [intro, setIntro] = useState(firstVisit)
  const [introRun, setIntroRun] = useState(0)
  const [nav, setNav] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const navigationToggle = useRef<HTMLButtonElement>(null)
  const sidebarToggle = useRef<HTMLButtonElement>(null)
  const [selectedMessage, setSelectedMessage] = useState<number | null>(null)
  const [inspectedTurn, setInspectedTurn] = useState<{
    index: number
    tab: MaskingTab
    open: boolean
  } | null>(null)
  const turnInspection = useRef<HTMLElement>(null)
  const privacyTrigger = useRef<HTMLButtonElement>(null)
  const composer = useRef<HTMLFormElement>(null)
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
  const [settingsOpenRequest, setSettingsOpenRequest] = useState(0)
  const input = useRef<HTMLTextAreaElement>(null)
  const { viewport, latestMessage } = useChatScroll(chat.id, chat.turns.length)
  const [reading, setReading] = useState<string | null>(null)
  const draftPreview = useRef<HTMLElement>(null)
  const draftPreviewTrigger = useRef<HTMLButtonElement>(null)
  const guide = useAttachmentDialog(importFile)
  const readingHere = reading === chat.id
  const hasAttachment = Boolean(chat.attachment)
  const hasDraft = Boolean(chat.draft || hasAttachment)
  const canSend =
    !readingHere && Boolean(chat.draft.trim() || chat.attachment?.text.trim())
  const hasTextDraft = Boolean(chat.draft.trim())
  const proposal = useMemo(() => {
    const message = mask(chat.draft, chat.vault, false, chat.privacy)
    const attached = chat.attachment?.text
      ? mask(chat.attachment.text, message.vault, true, chat.privacy)
      : null
    const tags = new Set([...message.detected, ...(attached?.detected ?? [])])
    const types: Record<string, number> = {}
    for (const tag of tags) {
      const type = placeholderKind(tag)
      types[type] = (types[type] ?? 0) + 1
    }
    return {
      message: message.masked,
      ranges: message.ranges,
      attachment: attached?.masked,
      vault: attached?.vault ?? message.vault,
      entries: new Map([...message.entries, ...(attached?.entries ?? [])]),
      count: tags.size,
      types,
    }
  }, [chat.draft, chat.attachment, chat.vault, chat.privacy])
  const latest = chat.turns.at(-1)
  const maskCount = [...proposal.vault.keys()].filter(
    (tag) => placeholderKind(tag) !== "TEXT"
  ).length
  const inspectedMessages = chat.turns.map((turn, i) => ({
    label: "Message " + (i + 1),
    content: messageWithAttachment(turn.user, turn.attachment?.text),
    demo: turn.demo,
  }))
  const visibleChats = chats
    .map((item, i) => ({ item, i }))
    .filter(
      ({ item }) =>
        item.turns.length ||
        item.draft ||
        item.attachment ||
        item.id === reading
    )
  const configuredConnection =
    defaultModel === "server" || defaultModel === "demo"
      ? undefined
      : connections[defaultModel]
  const activeModel: ModelChoice =
    defaultModel === "server" || defaultModel === "demo" || configuredConnection
      ? defaultModel
      : "demo"
  const liveModel = Boolean(
    configuredConnection || (activeModel === "server" && provider?.ready)
  )
  const label =
    configuredConnection?.model ??
    (activeModel === "server" && provider?.ready
      ? provider.model
      : "Local demo")

  useEffect(() => {
    if (!historyEnabled) return
    const stored = chats
      .filter((item) => item.turns.length)
      .map(({ id, turns, vault, privacy }) => ({
        id,
        turns,
        vault: [...vault],
        privacy,
      }))
    if (!writeDevice(chatsKey, stored.length ? stored : undefined)) {
      const timeout = window.setTimeout(
        () => setHistoryNotice("Browser storage could not save chat history."),
        0
      )
      return () => window.clearTimeout(timeout)
    }
  }, [chats, historyEnabled])

  function changeHistory(value: boolean) {
    const persisted = writeDevice(historyKey, value ? true : undefined)
    const cleared = value || writeDevice(chatsKey, undefined)
    setHistoryEnabled(value && persisted)
    setHistoryNotice(
      persisted && cleared
        ? ""
        : "Browser storage is unavailable. The change may not persist."
    )
  }

  function changeDefaultModel(value: ModelChoice) {
    setDefaultModel(value)
    writeDevice("veil.default-model", value)
  }

  function changeConnection(id: Provider, connection?: Connection) {
    const next = { ...connections }
    if (connection) next[id] = connection
    else {
      delete next[id]
      if (defaultModel === id) changeDefaultModel("demo")
    }
    setConnections(next)
    return saveConnections(next)
  }

  function changeTheme(value: Theme) {
    setTheme(value)
    writeDevice("veil.theme", value)
  }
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
      setAttachmentReviewChat((open) => open ?? id)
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
  function openAttachmentReview() {
    if (!readingHere) setAttachmentReviewChat(chat.id)
  }
  function dismissAttachmentReview() {
    setAttachmentReviewChat(null)
    requestAnimationFrame(() =>
      attachmentReviewTrigger.current?.focus({ preventScroll: true })
    )
  }
  function submitDraft() {
    if (hasAttachment) openAttachmentReview()
    else void send()
  }
  function openPreviewFromPrivacy() {
    if (hasAttachment) {
      openAttachmentReview()
      return
    }
    if (hasTextDraft) {
      const source = draftPreviewTrigger.current ?? privacyTrigger.current
      draftPreview.current?.showPopover({ source: source ?? undefined })
    } else if (latest?.answer) {
      inspectTurn(chat.turns.length - 1, "reply")
    }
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
    setIntro(false)
    input.current?.focus()
  }
  function select(i: number) {
    setIndex(i)
    setAttachmentReviewChat(null)
    setMessageStatus("")
    setNav(false)
    draftPreview.current?.hidePopover()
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
  async function send(fromReview = false) {
    if (
      controller.current ||
      guide.request ||
      (hasAttachment && !fromReview) ||
      !canSend
    )
      return
    setAttachmentReviewChat(null)
    draftPreview.current?.hidePopover()
    const live = liveModel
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
      maskTypes: proposal.types,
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
            (answer) => revise({ answer }),
            configuredConnection &&
              activeModel !== "server" &&
              activeModel !== "demo"
              ? { provider: activeModel, connection: configuredConnection }
              : undefined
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
  function inspectTurn(index: number, tab: MaskingTab = "message") {
    setInspectedTurn({ index, tab, open: true })
    requestAnimationFrame(() => turnInspection.current?.focus())
  }
  function openSettings() {
    if (nav) {
      setNav(false)
      navigationToggle.current?.focus()
    }
    setSettingsOpenRequest((request) => request + 1)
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
    draftPreview.current?.hidePopover()
    setAttachmentReviewChat(null)
  }
  function clearAllChats() {
    if (busy || reading) return
    writeDevice(chatsKey, undefined)
    setChats([fresh()])
    select(0)
  }
  const guideLink = (
    <button
      type="button"
      className="attachment-link"
      aria-haspopup="dialog"
      disabled={busy}
      onClick={guide.showExamples}
    >
      What gets masked?
    </button>
  )
  return (
    <div
      data-theme={theme.toLowerCase()}
      className={
        "app-shell" +
        (collapsed ? " sidebar-collapsed" : "") +
        (nav ? " navigation-open" : "")
      }
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        event.dataTransfer.dropEffect =
          busy || reading || guide.request ? "none" : "copy"
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        if (busy || reading || guide.request) return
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
          guide.reviewFile(file)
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
            title="Collapse sidebar"
            aria-controls="chat-navigation"
            aria-expanded={!collapsed}
            onClick={toggleSidebar}
          >
            <SidebarSimpleIcon />
          </button>
          <button
            className="mobile icon"
            aria-label="Close navigation"
            title="Close navigation"
            onClick={closeNavigation}
          >
            <SidebarSimpleIcon />
          </button>
        </div>
        <button className="start" disabled={busy} onClick={newChat}>
          <span className="start-icon">
            <PlusIcon />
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
              <ChatCircleIcon />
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
            <ScanIcon />
            <span title="How masking works">How masking works</span>
          </button>
          <button onClick={openSettings} aria-haspopup="dialog">
            <GearSixIcon />
            <span>Settings</span>
          </button>
        </div>
      </aside>
      <main className={"main-pane" + (latest ? " has-conversation" : "")}>
        <header className="top">
          <button
            ref={navigationToggle}
            className="open-nav icon"
            aria-label="Open navigation"
            title="Open navigation"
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
              <ListIcon />
            </span>
            <span className="desktop-collapse">
              <SidebarSimpleIcon />
            </span>
          </button>
          <span className="top-label">
            {latest ? title(chat) : "New conversation"}
          </span>
          <button
            className="mobile icon mobile-settings"
            aria-label="Open settings"
            title="Open settings"
            aria-haspopup="dialog"
            onClick={openSettings}
          >
            <GearSixIcon />
          </button>
          <button
            type="button"
            ref={privacyTrigger}
            className="privacy-opening"
            popoverTarget="veil-chat-privacy"
          >
            <ShieldCheckIcon /> <span>Privacy</span>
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
                    <ShieldCheckIcon /> Masking runs on your device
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
                            <PaperclipIcon /> {t.attachment.name}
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
                          <FilesIcon />
                        </button>
                        <button
                          type="button"
                          className="icon"
                          title="Edit message"
                          aria-label="Edit message"
                          disabled={busy || readingHere}
                          onClick={() => editTurn(t)}
                        >
                          <PencilSimpleIcon />
                        </button>
                      </div>
                      {(t.maskCount > 0 ||
                        (inspectedTurn?.index === i && inspectedTurn.open)) && (
                        <div className="sent-mask-summary">
                          {t.maskCount > 0 && (
                            <>
                              <span>
                                {t.maskCount}{" "}
                                {t.maskCount === 1 ? "detail" : "details"}{" "}
                                hidden
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <button
                            type="button"
                            aria-expanded={
                              inspectedTurn?.index === i && inspectedTurn.open
                            }
                            aria-controls={
                              inspectedTurn?.index === i
                                ? "veil-sent-preview-" + i
                                : undefined
                            }
                            onClick={() =>
                              setInspectedTurn(
                                inspectedTurn?.index === i
                                  ? {
                                      ...inspectedTurn,
                                      open: !inspectedTurn.open,
                                      tab: inspectedTurn.open
                                        ? inspectedTurn.tab
                                        : "message",
                                    }
                                  : { index: i, tab: "message", open: true }
                              )
                            }
                          >
                            {inspectedTurn?.index === i && inspectedTurn.open
                              ? "Hide masking"
                              : "View masking"}
                            <CaretDownIcon aria-hidden="true" />
                          </button>
                        </div>
                      )}
                      {inspectedTurn?.index === i && (
                        <TurnMasking
                          id={"veil-sent-preview-" + i}
                          panel={turnInspection}
                          tab={inspectedTurn.tab}
                          open={inspectedTurn.open}
                          onTab={(tab) =>
                            setInspectedTurn({ index: i, tab, open: true })
                          }
                          demo={t.demo}
                          message={
                            <MaskedText
                              text={messageWithAttachment(
                                t.user,
                                t.attachment?.text
                              )}
                              vault={chat.vault}
                            />
                          }
                          reply={
                            t.answer ? (
                              <MaskedText text={t.answer} vault={chat.vault} />
                            ) : t.state === "pending" ? (
                              "Waiting for a reply…"
                            ) : (
                              "No reply available."
                            )
                          }
                        />
                      )}
                      <div className="assistant-response">
                        <div className="speaker">
                          <SparkleIcon aria-hidden="true" />
                          <span className="response-model">{t.model}</span>
                        </div>
                        <ReplyProgress
                          count={t.maskCount}
                          types={t.maskTypes ?? {}}
                          hasText={Boolean(t.answer)}
                          restored={
                            Boolean(t.answer) &&
                            replyParts(
                              t.answer,
                              chat.vault,
                              t.state === "pending"
                            ).some((part) => part.tag)
                          }
                          demo={t.demo}
                          state={t.state}
                          error={t.error}
                        />
                        <p className="answer">
                          {t.answer ? (
                            <RestoredReply
                              text={t.answer}
                              vault={chat.vault}
                              streaming={t.state === "pending"}
                            />
                          ) : null}
                        </p>
                        {t.error && (
                          <div className="error">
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
                submitDraft()
              }}
            >
              <DraftEditor
                key={chat.id}
                input={input}
                value={chat.draft}
                ranges={proposal.ranges}
                placeholder={latest ? "Reply…" : "Write a message…"}
                onChange={draft}
                onSend={submitDraft}
              />
              {chat.attachment && (
                <div className="attachment-chip">
                  <PaperclipIcon />
                  <span
                    className="attachment-chip-name"
                    title={chat.attachment.name}
                  >
                    {chat.attachment.name}
                  </span>
                  <button
                    ref={attachmentReviewTrigger}
                    type="button"
                    className="attachment-review-trigger"
                    aria-haspopup="dialog"
                    disabled={readingHere}
                    onClick={openAttachmentReview}
                  >
                    {proposal.count} masked · Review
                  </button>
                  <button
                    type="button"
                    className="icon"
                    aria-label="Remove attachment"
                    title="Remove attachment"
                    onClick={() =>
                      update(chat.id, (c) => ({ ...c, attachment: undefined }))
                    }
                  >
                    <XIcon />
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
                    onClick={guide.chooseFile}
                  >
                    <PaperclipIcon />
                  </button>
                  <span className="toolbar-guide-link">{guideLink}</span>
                  {!hasAttachment && proposal.count > 0 && (
                    <button
                      ref={draftPreviewTrigger}
                      type="button"
                      className="mask-count"
                      aria-label={proposal.count + " masked · Preview"}
                      popoverTarget="veil-draft-preview"
                    >
                      <span aria-hidden="true">
                        {proposal.count}
                        <span className="mask-count-label"> masked</span>
                        {" · Preview"}
                      </span>
                    </button>
                  )}
                  {!hasAttachment && hasTextDraft && (
                    <section
                      id="veil-draft-preview"
                      className="command-popover draft-mask-preview"
                      popover="auto"
                      ref={draftPreview}
                      aria-label="Masked draft"
                    >
                      <strong>What the AI would see</strong>
                      <p className="masked-preview-text" tabIndex={0}>
                        <MaskedText
                          text={proposal.message}
                          vault={proposal.vault}
                        />
                      </p>
                    </section>
                  )}
                </div>
                <div className="model-actions">
                  <button
                    type="button"
                    className="model"
                    popoverTarget="veil-model-menu"
                  >
                    <i className={liveModel ? "online" : ""} />
                    <span className="model-label">{label}</span>
                    <CaretDownIcon />
                  </button>
                  {busy ? (
                    <button
                      className="submit"
                      type="button"
                      aria-label="Stop response"
                      title="Stop response"
                      onClick={() => controller.current?.abort()}
                    >
                      <StopIcon />
                    </button>
                  ) : (
                    <button
                      className="submit"
                      disabled={!canSend}
                      aria-label={
                        hasAttachment ? "Review before sending" : "Send message"
                      }
                      title={
                        hasAttachment ? "Review before sending" : "Send message"
                      }
                      aria-haspopup={hasAttachment ? "dialog" : undefined}
                    >
                      {hasAttachment ? <FileTextIcon /> : <ArrowUpIcon />}
                    </button>
                  )}
                </div>
              </div>
              <div
                className="command-popover model-command"
                id="veil-model-menu"
                popover="auto"
                ref={modelMenu}
                aria-label="Model options"
              >
                <div className="command-state">
                  <CheckIcon />
                  <span>
                    <strong>{label}</strong>
                    <small>
                      {configuredConnection
                        ? "API key configured in Settings"
                        : liveModel
                          ? "Server model connected"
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
                  <FadersIcon />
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
                  if (file) guide.reviewFile(file)
                }}
              />
            </form>
            {latest ? (
              <p className="chat-session-note">
                Masking runs on your device.{" "}
                {historyEnabled
                  ? "Chats are saved on this device."
                  : "Chats are kept for this session."}
              </p>
            ) : (
              <div className="under-composer">
                {intro ? (
                  <Intro key={introRun} close={() => setIntro(false)} />
                ) : (
                  <p className="device-note">
                    <ShieldCheckIcon /> Masking runs on your device
                  </p>
                )}
                <span className="support-guide-link">{guideLink}</span>
              </div>
            )}
            <p className="attachment-help" role="status">
              {readingHere ? "Reading file on this device…" : ""}
            </p>
            {chat.attachmentError && (
              <p className="attachment-error" role="alert">
                {chat.attachmentError}
              </p>
            )}
            {!latest && !hasAttachment && (
              <div className="suggestions" aria-label="Example prompts">
                {starters.map(({ icon: Icon, title, prompt }) => (
                  <button
                    key={title}
                    className="sample-btn"
                    onClick={() => chooseStarter(prompt)}
                  >
                    <Icon aria-hidden="true" />
                    <span>{title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {!latest && (
          <footer className="note">
            {historyEnabled
              ? "Conversations are saved on this device"
              : "Conversations are kept for this session"}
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
        previewLabel={
          hasAttachment
            ? "Review attachment"
            : hasTextDraft
              ? "Preview masked draft"
              : latest?.answer
                ? "Preview masked reply"
                : undefined
        }
        onPreview={openPreviewFromPrivacy}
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
      {guide.request && (
        <AttachmentDialog
          request={guide.request}
          dismiss={guide.dismiss}
          approve={guide.approve}
        />
      )}
      {!guide.request &&
        attachmentReviewChat === chat.id &&
        chat.attachment && (
          <DialogLoadBoundary
            label="Document review"
            onDismiss={dismissAttachmentReview}
          >
            <Suspense
              fallback={
                <span role="status" className="sr-only">
                  Opening document review…
                </span>
              }
            >
              <AttachmentReview
                attachment={chat.attachment}
                masked={
                  <MaskedText
                    text={
                      messageWithAttachment(
                        proposal.message,
                        proposal.attachment
                      ) || "Add document text or write a message to preview it."
                    }
                    vault={proposal.vault}
                  />
                }
                original={messageWithAttachment(
                  chat.draft,
                  chat.attachment.text
                )}
                sendDisabled={busy || !canSend}
                onEdit={changeAttachment}
                onDismiss={dismissAttachmentReview}
                onSend={() => void send(true)}
              />
            </Suspense>
          </DialogLoadBoundary>
        )}
      {settingsOpenRequest > 0 && (
        <DialogLoadBoundary
          label="Settings"
          onDismiss={() => setSettingsOpenRequest(0)}
        >
          <Suspense
            fallback={
              <span role="status" className="sr-only">
                Opening Settings…
              </span>
            }
          >
            <SettingsDialog
              openRequest={settingsOpenRequest}
              controls={{
                history: historyEnabled,
                onHistory: changeHistory,
                historyNotice,
                canClear: !busy && !reading && visibleChats.length > 0,
                onClear: clearAllChats,
                model: activeModel,
                onModel: changeDefaultModel,
                serverModel: provider?.ready ? provider.model : undefined,
                connections,
                onConnection: changeConnection,
                theme,
                onTheme: changeTheme,
              }}
            />
          </Suspense>
        </DialogLoadBoundary>
      )}
      <dialog
        className="model-dialog"
        ref={setup}
        onClick={(e) => {
          if (e.target === setup.current) setup.current.close()
        }}
      >
        <div className="dialog-top">
          <GearSixIcon />
          <button
            className="icon"
            aria-label="Close settings"
            title="Close settings"
            onClick={() => setup.current?.close()}
          >
            <XIcon />
          </button>
        </div>
        <h2>Model connection</h2>
        {provider?.ready ? (
          <p>
            <CheckIcon /> Server key configured for{" "}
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
          <ArrowCounterClockwiseIcon />
          Check connection
        </button>
      </dialog>
    </div>
  )
}
