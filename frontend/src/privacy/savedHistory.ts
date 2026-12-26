import {
  collectPlaceholders,
  mask,
  type MaskSettings,
  type NameDetector,
  type Vault,
} from "./privacy.ts"

export function maskedReplyForExport(
  reply: string,
  vault: Vault,
  privacy: MaskSettings,
  detect: NameDetector | undefined
) {
  if (!detect) return undefined
  try {
    const settings = historyMaskSettings(privacy, vault, collectPlaceholders([reply]))
    const result = mask(reply, vault, settings, detect, true)
    return result.uncertain ? "[TEXT_0]" : result.masked
  } catch {
    return undefined
  }
}

type HistoryTurn = {
  user: string
  answer: string
  attachment?: { name: string; text: string }
  imageReferences?: string[]
  state: "pending" | "complete" | "stopped" | "failed"
  demo: boolean
  maskCount: number
  feedback?: "up" | "down"
}

export function turnPlaceholders(turns: readonly HistoryTurn[]) {
  return collectPlaceholders(
    turns.flatMap((turn) => [
      turn.user,
      turn.answer,
      turn.attachment?.text ?? "",
      ...(turn.imageReferences ?? []),
    ])
  )
}

export function historyMaskSettings(
  privacy: MaskSettings,
  vault: Vault,
  reservedTags: ReadonlySet<string>
): MaskSettings {
  return {
    mode: "strict",
    manual: [
      ...new Set([...privacy.manual, ...privacy.excluded, ...vault.values()]),
    ],
    excluded: [],
    reservedTags,
  }
}

export function snapshotHistory(
  chat: {
    id: string
    turns: HistoryTurn[]
    privacy: MaskSettings
    vault: Vault
  },
  detect: NameDetector
) {
  const settings = historyMaskSettings(
    chat.privacy,
    chat.vault,
    turnPlaceholders(chat.turns)
  )
  let vault = new Map(chat.vault)
  function safeText(value: string) {
    const scanned = mask(value, vault, settings, detect, true)
    vault = scanned.vault
    return scanned.uncertain ? "[TEXT_0]" : scanned.masked
  }
  return {
    id: chat.id,
    mode: chat.privacy.mode,
    turns: chat.turns.map((turn) => ({
      user: safeText(turn.user),
      answer: turn.state === "complete" ? safeText(turn.answer) : "",
      attachment: turn.attachment
        ? { name: "Document", text: safeText(turn.attachment.text) }
        : undefined,
      state: turn.state === "pending" ? ("stopped" as const) : turn.state,
      demo: turn.demo === true,
      model: turn.demo ? "Local demo" : "Saved model reply",
      maskCount: Number.isInteger(turn.maskCount) ? turn.maskCount : 0,
      feedback:
        turn.feedback === "up" || turn.feedback === "down"
          ? turn.feedback
          : undefined,
    })),
  }
}
