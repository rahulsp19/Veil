import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import {
  CaretDownIcon,
  EyeIcon,
  EyeSlashIcon,
  FireIcon,
  LaptopIcon,
  MoonIcon,
  PlugIcon,
  SunIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "@phosphor-icons/react"
import {
  compatibleEndpoint,
  providers,
  testConnection,
  type Connection,
  type Connections,
  type ModelChoice,
  type Provider,
} from "../lib/modelConnections"

import { themes, type Theme } from "../lib/theme"
export type SettingsControls = {
  history: boolean
  onHistory: (value: boolean) => void
  historyNotice: string
  canClear: boolean
  onClear: () => void
  model: ModelChoice
  onModel: (value: ModelChoice) => void
  serverModel?: string
  connections: Connections
  onConnection: (provider: Provider, connection?: Connection) => boolean
  theme: Theme
  onTheme: (value: Theme) => void
}

function Row({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-copy">
        <h4>{title}</h4>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  )
}

function Chats({ controls }: { controls: SettingsControls }) {
  const [confirm, setConfirm] = useState(false)
  return (
    <>
      <Row
        title="Chat History"
        description={
          controls.history
            ? "Save masked chats in this browser. Reopened chats show placeholders."
            : "Chats stay in memory for this session."
        }
      >
        <button
          type="button"
          className="settings-switch"
          role="switch"
          aria-label="Chat History"
          aria-checked={controls.history}
          onClick={() => controls.onHistory(!controls.history)}
        >
          <span />
        </button>
      </Row>
      {controls.historyNotice && (
        <p className="settings-notice" role="status">
          {controls.historyNotice}
        </p>
      )}
      <Row
        title="Default AI Model"
        description="Choose the model Veil uses when you send a message."
      >
        <select
          className="settings-select"
          aria-label="Default AI Model"
          value={controls.model}
          onChange={(event) =>
            controls.onModel(event.target.value as ModelChoice)
          }
        >
          <option value="demo">Local demo</option>
          {(controls.serverModel || controls.model === "server") && (
            <option value="server">
              {controls.serverModel
                ? "Server · " + controls.serverModel
                : "Server model (disconnected)"}
            </option>
          )}
          {providers.map(
            ({ id, name }) =>
              controls.connections[id] && (
                <option key={id} value={id}>
                  {name} · {controls.connections[id]?.model}
                </option>
              )
          )}
        </select>
      </Row>
      <Row
        title="Clear all chats"
        description="Delete every chat, draft and restoration value from this browser."
      >
        {!confirm && (
          <button
            type="button"
            className="settings-pill settings-danger"
            disabled={!controls.canClear}
            onClick={() => setConfirm(true)}
          >
            <FireIcon /> Clear all chats
          </button>
        )}
      </Row>
      {confirm && (
        <section
          className="settings-confirm"
          aria-label="Confirm clearing all chats"
        >
          <p>Delete all chats from this device? This cannot be undone.</p>
          <div className="settings-actions">
            <button
              type="button"
              className="settings-pill"
              autoFocus
              onClick={() => setConfirm(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="settings-pill settings-danger"
              disabled={!controls.canClear}
              onClick={() => {
                controls.onClear()
                setConfirm(false)
              }}
            >
              Delete all chats
            </button>
          </div>
        </section>
      )}
    </>
  )
}

function ProviderSettings({
  provider,
  saved,
  onSave,
}: {
  provider: (typeof providers)[number]
  saved?: Connection
  onSave: (id: Provider, connection?: Connection) => boolean
}) {
  const id = useId()
  const initial = {
    key: "",
    model: provider.model,
    baseURL: "",
    remember: false,
  }
  const [draft, setDraft] = useState<Connection>(saved ?? initial)
  const [visible, setVisible] = useState(false)
  const [status, setStatus] = useState("")
  const [testing, setTesting] = useState(false)
  const testRequest = useRef<AbortController | null>(null)
  useEffect(() => () => testRequest.current?.abort(), [])

  function update(values: Partial<Connection>) {
    testRequest.current?.abort()
    setTesting(false)
    setStatus("")
    setDraft((current) => ({ ...current, ...values }))
  }

  function validated() {
    const config = {
      ...draft,
      key: draft.key.trim(),
      model: draft.model.trim(),
      baseURL: draft.baseURL.trim(),
    }
    if (!/^[\x21-\x7e]{1,512}$/.test(config.key))
      throw new Error("Enter an API key without spaces.")
    if (!/^[\w./:-]{1,160}$/.test(config.model))
      throw new Error("Enter a valid model ID.")
    if (provider.id === "other") {
      try {
        compatibleEndpoint(config.baseURL)
      } catch {
        throw new Error(
          "Enter an HTTPS API base URL or a localhost URL, including its API version."
        )
      }
    }
    return config
  }

  async function test() {
    const request = new AbortController()
    testRequest.current?.abort()
    testRequest.current = request
    setTesting(true)
    setStatus("Testing connection…")
    try {
      await testConnection(provider.id, validated(), request.signal)
      if (!request.signal.aborted) setStatus("Connection verified.")
    } catch (error) {
      if (!request.signal.aborted)
        setStatus(
          error instanceof Error && error.name !== "TimeoutError"
            ? error.message
            : "The connection test timed out."
        )
    } finally {
      if (testRequest.current === request) setTesting(false)
    }
  }

  function save() {
    try {
      const config = validated()
      testRequest.current?.abort()
      setTesting(false)
      const persisted = onSave(provider.id, config)
      setVisible(false)
      setStatus(
        !persisted
          ? "Saved for this session. Browser storage is unavailable."
          : config.remember
            ? "Saved on this device."
            : "Saved for this session."
      )
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Could not save connection."
      )
    }
  }

  return (
    <details className="settings-provider">
      <summary>
        <span className="settings-provider-logo" aria-hidden="true">
          {provider.id === "other" ? (
            <PlugIcon />
          ) : (
            <img
              src={
                import.meta.env.BASE_URL + "providers/" + provider.id + ".png"
              }
              alt=""
            />
          )}
        </span>
        <span>{provider.name}</span>
        <small>
          {saved
            ? saved.remember
              ? "Saved on device"
              : "Session key saved"
            : "Not configured"}
        </small>
        <CaretDownIcon
          className="settings-provider-chevron"
          aria-hidden="true"
        />
      </summary>
      <div className="settings-provider-form">
        <label htmlFor={id + "-key"}>API key</label>
        <div className="settings-key">
          <input
            id={id + "-key"}
            type={visible ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            value={draft.key}
            onChange={(event) => update({ key: event.target.value })}
          />
          <button
            type="button"
            className="icon"
            aria-label={visible ? "Hide API key" : "Show API key"}
            title={visible ? "Hide API key" : "Show API key"}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeSlashIcon /> : <EyeIcon />}
          </button>
        </div>
        {provider.id === "other" && (
          <>
            <label htmlFor={id + "-url"}>Base URL</label>
            <input
              id={id + "-url"}
              type="url"
              placeholder="https://example.test/v1"
              value={draft.baseURL}
              onChange={(event) => update({ baseURL: event.target.value })}
            />
            <p className="settings-field-note">
              This endpoint must allow requests from Veil’s browser origin.
            </p>
          </>
        )}
        <label htmlFor={id + "-model"}>Model ID</label>
        <input
          id={id + "-model"}
          value={draft.model}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => update({ model: event.target.value })}
        />
        <label className="settings-remember">
          <input
            type="checkbox"
            checked={draft.remember}
            onChange={(event) => update({ remember: event.target.checked })}
          />
          Remember on this device
        </label>
        <p className="settings-description">
          Remembering stores this key unencrypted on this device.
        </p>
        <div className="settings-actions">
          <button
            type="button"
            className="settings-pill"
            disabled={testing || !draft.key.trim()}
            onClick={() => void test()}
          >
            Test
          </button>
          <button
            type="button"
            className="settings-pill settings-primary"
            disabled={!draft.key.trim()}
            onClick={save}
          >
            Save
          </button>
          <button
            type="button"
            className="settings-pill settings-danger"
            disabled={!saved && !draft.key}
            onClick={() => {
              update(initial)
              setVisible(false)
              setStatus(
                onSave(provider.id)
                  ? "Connection removed."
                  : "Removed for this session. Browser storage is unavailable."
              )
            }}
          >
            Remove
          </button>
        </div>
        {status && (
          <p className="settings-notice" role="status">
            {status}
          </p>
        )}
      </div>
    </details>
  )
}

export function SettingsContent({
  section,
  controls,
  feedbackUrl,
}: {
  section: string
  controls: SettingsControls
  feedbackUrl?: string
}) {
  if (section === "chats") return <Chats controls={controls} />
  if (section === "models")
    return (
      <>
        <p className="settings-intro">
          Keys expire when this tab closes unless you choose to remember them.
          Testing sends a short sample prompt to the provider.
        </p>
        {providers.map((provider) => (
          <ProviderSettings
            key={provider.id}
            provider={provider}
            saved={controls.connections[provider.id]}
            onSave={controls.onConnection}
          />
        ))}
      </>
    )
  if (section === "appearance") {
    const icons = {
      Veil: undefined,
      Light: SunIcon,
      Dark: MoonIcon,
      System: LaptopIcon,
    }
    return (
      <Row title="Theme" description="Choose how Veil looks on this device.">
        <div className="settings-themes" role="group" aria-label="Theme">
          {themes.map((theme) => {
            const Icon = icons[theme]
            return (
              <button
                key={theme}
                type="button"
                className="settings-pill"
                aria-pressed={controls.theme === theme}
                onClick={() => controls.onTheme(theme)}
              >
                {Icon ? (
                  <Icon aria-hidden="true" />
                ) : (
                  <img
                    src={import.meta.env.BASE_URL + "veil-mark.svg"}
                    alt=""
                  />
                )}
                {theme}
              </button>
            )
          })}
        </div>
      </Row>
    )
  }
  if (section === "about")
    return (
      <>
        <Row
          title="About Veil"
          description="Veil is a browser-based chat app that helps you review personal details before sending a message to an AI model."
        />
        <Row
          title="How masking works"
          description="Veil replaces detected details with placeholders on your device and restores matching details in replies. Detection can miss things. Review the masked preview before sending."
        />
        <Row
          title="Privacy"
          description="Original files and restoration values stay in this tab. A connected provider receives masked chat text. The provider's policies apply to the text it receives. Chat History saves masked turns with placeholders."
        />
      </>
    )
  if (section === "feedback" && feedbackUrl)
    return (
      <Row
        title="How is Veil working for you?"
        description="Open the feedback page to share your experience."
      >
        <div className="settings-actions">
          <a
            className="settings-pill"
            href={feedbackUrl}
            target="_blank"
            rel="noreferrer"
          >
            <ThumbsUpIcon /> Helpful
          </a>
          <a
            className="settings-pill"
            href={feedbackUrl}
            target="_blank"
            rel="noreferrer"
          >
            <ThumbsDownIcon /> Needs work
          </a>
        </div>
      </Row>
    )
}
