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
  normalizeMode,
  placeholderKind,
  replyParts,
  restore,
  type MaskSettings,
  type MaskedValue,
  type Vault,
  type NameDetector,
} from "./privacy/privacy"
import { useNameModel } from "./privacy/useNameModel"
import {
  addImageReplyValues,
  maskKnownImageValues,
  withImageReferences,
  type ImageReplyValues,
} from "./privacy/imageReplyValues"
import {
  historyMaskSettings,
  maskedReplyForExport,
  snapshotHistory,
  turnPlaceholders,
} from "./privacy/savedHistory"
import { PrivacyPanel } from "./privacy/PrivacyPanel"
import { DraftEditor } from "./chat/DraftEditor"
import { ReplyActions } from "./chat/ReplyActions"
import { demoReply } from "./chat/demoReply"
import { streamChat } from "./chat/stream"
import { AttachmentDialog } from "./attachments/AttachmentDialog"
import {
  attachmentTypes,
  isImageFile,
  messageWithAttachment,
  readAttachment,
  type Attachment,
} from "./attachments/attachment"
import type { Box, ImageDraft } from "./attachments/imageMasking"
import { useAttachmentDialog } from "./attachments/useAttachmentDialog"
import { useChatScroll } from "./chat/useChatScroll"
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
const ImageReview = lazy(() => import("./attachments/ImageReview"))
const RestoredReply = lazy(() =>
  import("./chat/RestoredReply").then(({ RestoredReply }) => ({
    default: RestoredReply,
  }))
)

type Turn = {
  user: string
  attachment?: Attachment
  image?: string
  imageReferences?: string[]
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
  image?: ImageDraft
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
  privacy: { mode: "balanced", manual: [], excluded: [] },
})
const historyKey = "veil.chat-history"
const chatsKey = "veil.saved-chats"

function savedChats() {
  if (!readDevice<boolean>(historyKey, false)) return [fresh()]
  const stored = readDevice<
    | { version: 2 | 3; chats: { id: string; turns: Turn[]; mode: unknown }[] }
    | (Omit<Conversation, "vault"> & { vault: [string, string][] })[]
    | null
  >(chatsKey, null)
  const legacy = Array.isArray(stored)
  const items =
    legacy ? stored : stored?.version === 2 || stored?.version === 3 ? stored.chats : []
  if (!Array.isArray(items)) return [fresh()]
  const chats = items.flatMap((chat) => {
    if (
      typeof chat?.id !== "string" ||
      !Array.isArray(chat.turns) ||
      !chat.turns.every(
        (turn) =>
          typeof turn?.user === "string" && typeof turn?.answer === "string"
      )
    )
      return []
    const earlier = legacy && "vault" in chat ? chat : undefined
    const vault: Vault = new Map(
      Array.isArray(earlier?.vault)
        ? earlier.vault.filter(
            (pair) =>
              Array.isArray(pair) &&
              pair.length === 2 &&
              pair.every((item) => typeof item === "string")
          )
        : []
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
    return [
      {
        ...fresh(),
        id: chat.id,
        vault,
        turns,
        privacy: {
          mode: normalizeMode(
            earlier?.privacy?.mode ?? ("mode" in chat ? chat.mode : undefined)
          ),
          manual: [
            ...(Array.isArray(earlier?.privacy?.manual)
              ? earlier.privacy.manual
              : []),
            ...(Array.isArray(earlier?.privacy?.excluded)
              ? earlier.privacy.excluded
              : []),
          ].filter((value) => typeof value === "string"),
          excluded: [],
        },
      },
    ]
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

function sentContent(turn: Turn) {
  return withImageReferences(
    messageWithAttachment(turn.user, turn.attachment?.text),
    turn.imageReferences
  )
}

function prepareDraft(chat: Conversation, detect?: NameDetector) {
  const privacy = {
    ...chat.privacy,
    reservedTags: turnPlaceholders(chat.turns),
  }
  const message = mask(chat.draft, chat.vault, privacy, detect)
  const attached = chat.attachment?.text
    ? mask(chat.attachment.text, message.vault, privacy, detect)
    : null
  const tags = new Set([...message.detected, ...(attached?.detected ?? [])])
  const types: Record<string, number> = { ...chat.image?.types }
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
    count: Object.values(types).reduce((total, value) => total + value, 0),
    types,
    uncertain: message.uncertain || Boolean(attached?.uncertain),
  }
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
  const nameModel = useNameModel()
  const nameDetector =
    nameModel.state === "ready" ? nameModel.detect : undefined
  const [sendBlock, setSendBlock] = useState<{
    chatId: string
    message: string
  }>()
  const guide = useAttachmentDialog(importFile)
  const readingHere = reading === chat.id
  const hasAttachment = Boolean(chat.attachment || chat.image)
  const hasDraft = Boolean(chat.draft || hasAttachment)
  const hasTextDraft = Boolean(chat.draft.trim())
  const scan = useMemo(() => {
    try {
      if (!nameDetector) throw new Error("Name model unavailable.")
      return { proposal: prepareDraft(chat, nameDetector), failed: false }
    } catch {
      return {
        proposal: prepareDraft({
          ...chat,
          draft: "",
          attachment: undefined,
          image: undefined,
        }),
        failed: true,
      }
    }
  }, [chat, nameDetector])
  const { proposal } = scan
  const scanBlock = readingHere
    ? "Scanning the attachment on this device…"
    : nameModel.state === "loading"
      ? "Loading the on-device name model. Sending is blocked."
      : nameModel.state === "failed"
        ? "The on-device name model failed to load. Sending is blocked."
        : chat.attachmentError
          ? "The attachment scan failed. Remove the failed attachment before sending."
          : scan.failed
            ? "The privacy scan failed. Edit the draft and try again."
            : ""
  const requiresReview =
    hasAttachment || chat.privacy.mode === "strict" || proposal.uncertain
  const latest = chat.turns.at(-1)
  const maskCount = [...proposal.vault.keys()].filter(
    (tag) => placeholderKind(tag) !== "TEXT"
  ).length
  const inspectedMessages = chat.turns.map((turn, i) => ({
    label: "Message " + (i + 1),
    content: sentContent(turn),
    demo: turn.demo,
  }))
  const visibleChats = chats
    .map((item, i) => ({ item, i }))
    .filter(
      ({ item }) =>
        item.turns.length ||
        item.draft ||
        item.attachment ||
        item.image ||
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
  const canSend =
    !scanBlock &&
    Boolean(hasTextDraft || chat.attachment?.text.trim() || chat.image) &&
    chat.image?.quality.level !== "retake" &&
    (!chat.image || liveModel)
  const label =
    configuredConnection?.model ??
    (activeModel === "server" && provider?.ready
      ? provider.model
      : "Local demo")

  useEffect(() => {
    const previous = readDevice<{ version?: number } | undefined>(chatsKey, undefined)
    if (previous && previous.version !== 3)
      writeDevice(chatsKey, undefined)
  }, [])

  useEffect(() => {
    if (!historyEnabled || !nameDetector) return
    let saved = false
    try {
      const stored = chats
        .filter((chat) => chat.turns.length)
        .map((chat) => snapshotHistory(chat, nameDetector))
      saved = writeDevice(
        chatsKey,
        stored.length ? { version: 3, chats: stored } : undefined
      )
    } catch {
      // Do not write an unsanitized fallback if masking fails.
    }
    if (!saved) {
      const timeout = window.setTimeout(
        () => setHistoryNotice("Browser storage could not save chat history."),
        0
      )
      return () => window.clearTimeout(timeout)
    }
  }, [chats, historyEnabled, nameDetector])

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
    setSendBlock(undefined)
    update(chat.id, (c) => ({ ...c, draft: text }))
  }
  async function importFile(file: File) {
    if (reading || busy) return
    const id = chat.id
    setReading(id)
    update(id, (c) => ({ ...c, attachmentError: undefined }))
    try {
      if (isImageFile(file)) {
        if (!nameDetector)
          throw new Error(
            "Wait for the local name model before scanning an image."
          )
        const { scanImage } = await import("./attachments/imageMasking")
        const image = await scanImage(
          file,
          { ...chat.privacy, excluded: [] },
          nameDetector
        )
        update(id, (c) => ({ ...c, image, attachment: undefined }))
      } else {
        const attachment = await readAttachment(file)
        update(id, (c) => ({ ...c, attachment, image: undefined }))
      }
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
    setSendBlock(undefined)
    update(chat.id, (c) =>
      c.attachment ? { ...c, attachment: { ...c.attachment, text } } : c
    )
  }
  function changeImageBoxes(boxes: Box[]) {
    update(chat.id, (c) =>
      c.image ? { ...c, image: { ...c.image, boxes } } : c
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
    if (requiresReview) openAttachmentReview()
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
        !c.image &&
        !c.privacy.manual.length &&
        !c.privacy.excluded.length &&
        c.privacy.mode === "balanced" &&
        c.id !== reading
    )
    if (blank >= 0) select(blank)
    else {
      setChats((all) => [...all, fresh()])
      select(chats.length)
    }
    input.current?.focus()
  }
  async function send(
    fromReview = false,
    imageData?: string,
    imageValues: ImageReplyValues = {}
  ) {
    if (
      controller.current ||
      guide.request ||
      (requiresReview && !fromReview) ||
      Boolean(chat.image) !== Boolean(imageData) ||
      !canSend
    )
      return
    const live = liveModel
    let transitVault = proposal.vault
    let imageReferences: string[] = []
    let history: { role: string; content: string }[]
    try {
      const reserved = turnPlaceholders(chat.turns)
      if (imageData) {
        const reviewed = addImageReplyValues(
          imageValues,
          transitVault,
          reserved
        )
        transitVault = reviewed.vault
        imageReferences = reviewed.references
      }
      const historyPrivacy = historyMaskSettings(
        chat.privacy,
        transitVault,
        reserved
      )
      history = live
        ? chat.turns.slice(-49).flatMap((turn) => {
            if (turn.state !== "complete" || turn.demo) return []
            const user = mask(
              messageWithAttachment(turn.user, turn.attachment?.text),
              transitVault,
              historyPrivacy,
              nameDetector,
              true
            )
            const assistant = mask(
              turn.answer,
              user.vault,
              historyPrivacy,
              nameDetector,
              true
            )
            if (
              user.uncertain ||
              assistant.uncertain ||
              !user.masked.trim() ||
              !assistant.masked.trim()
            )
              return []
            transitVault = assistant.vault
            return [
              {
                role: "user",
                content: withImageReferences(
                  maskKnownImageValues(user.masked, transitVault),
                  turn.imageReferences
                ),
              },
              {
                role: "assistant",
                content: maskKnownImageValues(assistant.masked, transitVault),
              },
            ]
          })
        : []
    } catch {
      setSendBlock({
        chatId: chat.id,
        message:
          "Could not scan the conversation context safely. Sending is blocked.",
      })
      return
    }
    setSendBlock(undefined)
    setAttachmentReviewChat(null)
    draftPreview.current?.hidePopover()
    setSelectedMessage(null)
    setInspectedTurn(null)
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setIntro(false)
    if (fromReview)
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    else input.current?.focus({ preventScroll: true })
    const id = chat.id
    const part: Turn = {
      user: maskKnownImageValues(proposal.message, transitVault),
      image: imageData,
      imageReferences,
      attachment:
        chat.attachment && proposal.attachment
          ? {
              name: chat.attachment.name,
              text: maskKnownImageValues(proposal.attachment, transitVault),
            }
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
      image: undefined,
      attachmentError: undefined,
      vault: transitVault,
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
      const payload = sentContent(part)
      const answer = live
        ? await streamChat(
            [
              ...history,
              {
                role: "user",
                content: payload || "Describe the masked image.",
                ...(imageData ? { image: imageData } : {}),
              },
            ],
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
      image: undefined,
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
                        {t.image && (
                          <img
                            className="sent-masked-image"
                            src={t.image}
                            alt="Masked image sent with this message"
                          />
                        )}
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
                              text={sentContent(t)}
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
                            replyParts(t.answer, chat.vault).some(
                              (part) => part.tag
                            )
                          }
                          demo={t.demo}
                          state={t.state}
                          error={t.error}
                        />
                        <div className="answer">
                          {t.answer ? (
                            <Suspense fallback={null}>
                              <RestoredReply
                                text={t.answer}
                                vault={chat.vault}
                              />
                            </Suspense>
                          ) : null}
                        </div>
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
                            prepareMaskedReply={() =>
                              maskedReplyForExport(t.answer, chat.vault, chat.privacy, nameDetector)
                            }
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
              {(chat.attachment || chat.image) && (
                <div className="attachment-chip">
                  <PaperclipIcon />
                  <span
                    className="attachment-chip-name"
                    title={chat.attachment?.name ?? chat.image?.name}
                  >
                    {chat.attachment?.name ?? chat.image?.name}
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
                      update(chat.id, (c) => ({
                        ...c,
                        attachment: undefined,
                        image: undefined,
                      }))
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
                        requiresReview
                          ? "Review before sending"
                          : "Send message"
                      }
                      title={
                        scanBlock ||
                        (requiresReview
                          ? "Review before sending"
                          : "Send message")
                      }
                      aria-haspopup={requiresReview ? "dialog" : undefined}
                    >
                      {requiresReview ? <FileTextIcon /> : <ArrowUpIcon />}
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
            {(hasDraft || readingHere) && scanBlock && (
              <div className="attachment-help" role="status">
                {scanBlock}{" "}
                {nameModel.state === "failed" && (
                  <button type="button" onClick={nameModel.retry}>
                    Retry
                  </button>
                )}
              </div>
            )}
            {sendBlock?.chatId === chat.id && (
              <p className="attachment-error" role="alert">
                {sendBlock.message}
              </p>
            )}
            {chat.attachmentError && (
              <div className="attachment-error" role="alert">
                {chat.attachmentError}{" "}
                <button
                  type="button"
                  onClick={() =>
                    update(chat.id, (c) => ({
                      ...c,
                      attachmentError: undefined,
                    }))
                  }
                >
                  Discard failed attachment
                </button>
              </div>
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
            chat.privacy.mode !== "balanced"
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
        (hasDraft || chat.attachmentError) && (
          <DialogLoadBoundary
            label="Masking review"
            onDismiss={dismissAttachmentReview}
          >
            <Suspense
              fallback={
                <span role="status" className="sr-only">
                  Opening document review…
                </span>
              }
            >
              {chat.image ? (
                <ImageReview
                  image={chat.image}
                  caption={
                    <MaskedText
                      text={proposal.message}
                      vault={proposal.vault}
                    />
                  }
                  blocked={
                    scanBlock ||
                    (!chat.image.isId && chat.image.mode !== chat.privacy.mode
                      ? "Privacy mode changed. Attach the image again to scan in this mode."
                      : "") ||
                    (!liveModel
                      ? "Connect a vision-capable model to send the masked image."
                      : "") ||
                    (sendBlock?.chatId === chat.id ? sendBlock.message : "")
                  }
                  onBoxes={changeImageBoxes}
                  onDismiss={dismissAttachmentReview}
                  onSend={(jpeg, values) => void send(true, jpeg, values)}
                />
              ) : (
                <AttachmentReview
                  attachment={chat.attachment}
                  masked={
                    <MaskedText
                      text={
                        messageWithAttachment(
                          proposal.message,
                          proposal.attachment
                        ) ||
                        "Add document text or write a message to preview it."
                      }
                      vault={proposal.vault}
                    />
                  }
                  original={messageWithAttachment(
                    chat.draft,
                    chat.attachment?.text
                  )}
                  sendDisabled={busy || !canSend}
                  reviewReason={
                    scanBlock ||
                    (sendBlock?.chatId === chat.id ? sendBlock.message : "") ||
                    (proposal.uncertain
                      ? "Some detections are uncertain. Check the masked preview before sending."
                      : chat.privacy.mode === "strict"
                        ? "Strict mode requires review before every send."
                        : undefined)
                  }
                  onEdit={changeAttachment}
                  onDismiss={dismissAttachmentReview}
                  onSend={() => void send(true)}
                />
              )}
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
