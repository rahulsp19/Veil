import { readDevice, writeDevice } from "./deviceStorage"

export const providers = [
  { id: "gemini", name: "Gemini", model: "gemini-2.5-flash" },
  { id: "openai", name: "ChatGPT (OpenAI API)", model: "gpt-5-mini" },
  { id: "groq", name: "Groq", model: "llama-3.3-70b-versatile" },
  { id: "claude", name: "Claude", model: "claude-haiku-4-5" },
  { id: "other", name: "Other (OpenAI-compatible)", model: "" },
] as const

export type Provider = (typeof providers)[number]["id"]
export type ModelChoice = Provider | "server" | "demo"
export type Connection = {
  key: string
  model: string
  baseURL: string
  remember: boolean
}
export type Connections = Partial<Record<Provider, Connection>>
export type ChatMessage = { role: string; content: string; image?: string }
const connectionKey = "veil.connections"

export function loadConnections(): Connections {
  const stored = readDevice<Connections | null>(connectionKey, null)
  let session: Connections | null = null
  try {
    session = JSON.parse(sessionStorage.getItem(connectionKey) ?? "null")
  } catch {
    // A blocked storage area still allows connections for the current page.
  }
  const connections: Connections = {}
  for (const { id } of providers) {
    const item = session?.[id] ?? stored?.[id]
    if (
      typeof item?.key === "string" &&
      item.key &&
      typeof item.model === "string" &&
      item.model &&
      typeof item.baseURL === "string" &&
      typeof item.remember === "boolean"
    )
      connections[id] = item
  }
  return connections
}

export function saveConnections(connections: Connections) {
  const remembered = Object.fromEntries(
    Object.entries(connections).filter(([, connection]) => connection.remember)
  )
  const persisted = writeDevice(
    connectionKey,
    Object.keys(remembered).length ? remembered : undefined
  )
  const session = Object.fromEntries(
    Object.entries(connections).filter(([, connection]) => !connection.remember)
  )
  try {
    if (Object.keys(session).length)
      sessionStorage.setItem(connectionKey, JSON.stringify(session))
    else sessionStorage.removeItem(connectionKey)
    return persisted
  } catch {
    return false
  }
}

export function compatibleEndpoint(raw: string) {
  const url = new URL(raw)
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Enter an HTTPS API base URL or a localhost URL, including its API version."
    )
  return url.href.replace(/\/+$/, "") + "/chat/completions"
}

function providerError(status: number) {
  if (status === 401 || status === 403)
    return "The provider rejected this key or its permissions."
  if (status === 404) return "The endpoint or model ID could not be found."
  if (status === 429) return "The provider rate or usage limit was reached."
  return "The provider could not complete the request. Check the connection and model ID."
}

export async function requestCompatible(
  connection: Connection,
  messages: ChatMessage[],
  stream: boolean,
  signal: AbortSignal
) {
  const endpoint = compatibleEndpoint(connection.baseURL)
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + connection.key,
    },
    body: JSON.stringify({
      model: connection.model,
      stream,
      messages: [
        {
          role: "system",
          content:
            "Preserve any placeholders such as [EMAIL_1] exactly where those details belong.",
        },
        ...messages.map(({ role, content, image }) => ({
          role,
          content: image
            ? [
                { type: "text", text: content },
                { type: "image_url", image_url: { url: image } },
              ]
            : content,
        })),
      ],
    }),
    signal,
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
  }).catch(() => {
    signal.throwIfAborted()
    throw new Error(
      "The endpoint could not be reached from this browser. Check its URL and CORS settings."
    )
  })
  if (!response.ok) throw new Error(providerError(response.status))
  return response
}

export async function testConnection(
  id: Provider,
  connection: Connection,
  signal: AbortSignal
) {
  const testSignal = AbortSignal.any([signal, AbortSignal.timeout(20000)])
  if (id === "other") {
    const response = await requestCompatible(
      connection,
      [{ role: "user", content: "Reply with OK." }],
      false,
      testSignal
    )
    const data = await response.json().catch(() => null)
    if (!data?.choices?.[0]?.message)
      throw new Error("The endpoint did not return an OpenAI-compatible reply.")
    return
  }
  const response = await fetch("/api/connections/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: id,
      key: connection.key,
      model: connection.model,
    }),
    signal: testSignal,
  })
  if (!response.ok)
    throw new Error(
      (await response.json().catch(() => null))?.error ||
        "Veil’s local model relay could not be reached."
    )
}
