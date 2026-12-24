import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs/promises"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { createApi } from "../../backend/src/api.mjs"

const require = createRequire(
  new URL("../../backend/package.json", import.meta.url)
)
const express = require("express")
const dist = new URL("../dist/", import.meta.url)

export async function openBrowser(
  reply = () => "Processed the fictional test.",
  assets = dist
) {
  const requests = []
  const forwarded = []
  const app = express()
  app.use("/api/chat", express.json({ limit: "3200kb" }), (req, _res, next) => {
    requests.push(req.body)
    next()
  })
  app.use(
    "/api",
    createApi({
      model: "fictional-test-model",
      client: {
        responses: {
          create: async function* (body) {
            forwarded.push(body)
            yield {
              type: "response.output_text.delta",
              delta: reply(forwarded.length),
            }
            yield { type: "response.completed" }
          },
        },
      },
    })
  )
  app.use(
    express.static(
      typeof assets === "string"
        ? assets
        : require("node:url").fileURLToPath(assets)
    )
  )
  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  const origin = "http://127.0.0.1:" + server.address().port
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "veil-fictional-"))
  const chrome = spawn(
    process.env.VEIL_CHROME ??
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    [
      "--headless",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-extensions",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" }
  )
  let socket
  async function close() {
    socket?.close()
    chrome.kill()
    server.closeAllConnections()
    server.close()
    const root = await fs.realpath(os.tmpdir())
    const target = await fs.realpath(profile).catch(() => undefined)
    if (target && path.dirname(target).toLowerCase() === root.toLowerCase())
      await fs
        .rm(target, { recursive: true, force: true, maxRetries: 3 })
        .catch(() => {})
  }
  try {
    const port = await waitFor(async () => {
      const data = await fs
        .readFile(path.join(profile, "DevToolsActivePort"), "utf8")
        .catch(() => "")
      return data.split("\n")[0]
    }, "browser startup")
    const tabs = await waitFor(async () => {
      try {
        return await (
          await fetch("http://127.0.0.1:" + port + "/json/list", {
            signal: AbortSignal.timeout(2000),
          })
        ).json()
      } catch {
        return undefined
      }
    }, "browser debug port")
    socket = new WebSocket(
      tabs.find((tab) => tab.type === "page").webSocketDebuggerUrl
    )
    await new Promise((resolve, reject) => {
      socket.onopen = resolve
      socket.onerror = reject
      socket.onclose = () =>
        reject(new Error("Browser closed during connection"))
    })
    let id = 0
    const pending = new Map()
    const external = []
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      if (message.method === "Network.requestWillBeSent") {
        const url = message.params.request.url
        if (/^https?:/.test(url) && !url.startsWith(origin + "/"))
          external.push(url)
      }
      const callback = pending.get(message.id)
      if (callback) {
        pending.delete(message.id)
        clearTimeout(callback.timeout)
        message.error
          ? callback.reject(Error(message.error.message))
          : callback.resolve(message.result)
      }
    }
    socket.onclose = () => {
      for (const callback of pending.values()) {
        clearTimeout(callback.timeout)
        callback.reject(new Error("Browser debugging connection closed"))
      }
      pending.clear()
    }
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const requestId = ++id
        const timeout = setTimeout(() => {
          pending.delete(requestId)
          reject(new Error("Browser command timed out: " + method))
        }, 90000)
        pending.set(requestId, { resolve, reject, timeout })
        try {
          socket.send(JSON.stringify({ id: requestId, method, params }))
        } catch (error) {
          clearTimeout(timeout)
          pending.delete(requestId)
          reject(error)
        }
      })
    async function run(expression) {
      const { result, exceptionDetails } = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      })
      if (exceptionDetails)
        throw new Error(
          exceptionDetails.exception?.description ??
            exceptionDetails.exception?.value ??
            exceptionDetails.text
        )
      return result.value
    }
    const call = (fn, ...args) =>
      run("(" + fn.toString() + ")(..." + JSON.stringify(args) + ")")
    const exists = (selector) =>
      call((selector) => Boolean(document.querySelector(selector)), selector)
    const click = (selector) =>
      call((selector) => document.querySelector(selector).click(), selector)
    const fill = (selector, value, event = "input") =>
      call(
        (selector, value, event) => {
          const element = document.querySelector(selector)
          Object.getOwnPropertyDescriptor(
            element.constructor.prototype,
            "value"
          ).set.call(element, value)
          element.dispatchEvent(new Event(event, { bubbles: true }))
        },
        selector,
        value,
        event
      )
    const actions = {
      run,
      call,
      exists,
      click,
      fill,
      send,
      close,
      origin,
      requests,
      forwarded,
      external,
    }
    await send("Network.enable")
    await send("Page.navigate", { url: origin + "/" })
    await waitFor(() => exists(".composer"), "app startup")
    return actions
  } catch (error) {
    await close()
    throw error
  }
}

export async function waitFor(check, label, timeout = 20000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await sleep(75)
  }
  assert.fail("Timed out waiting for " + label)
}

export async function builtImageModules(
  assets = dist,
  prefixes = ["imageMasking", "nameDetection"]
) {
  const files = await fs.readdir(
    typeof assets === "string"
      ? path.join(assets, "assets")
      : new URL("assets/", assets)
  )
  return Object.fromEntries(
    prefixes.map((prefix) => [
      prefix,
      "/assets/" + files.find((file) => file.startsWith(prefix + "-")),
    ])
  )
}
