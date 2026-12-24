import { useEffect, useState } from "react"
import type { NameDetector } from "./privacy"

type Model =
  { state: "loading" | "failed" } | { state: "ready"; detect: NameDetector }
let model: Promise<NameDetector> | undefined

export function useNameModel() {
  const [local, setLocal] = useState<Model>({ state: "loading" })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    model ??= import("./nameDetection").then(({ createNameDetector }) =>
      createNameDetector()
    )
    void model.then(
      (detect) => {
        if (active) setLocal({ state: "ready", detect })
      },
      () => {
        if (active) setLocal({ state: "failed" })
      }
    )
    return () => {
      active = false
    }
  }, [attempt])
  return {
    ...local,
    retry() {
      model = undefined
      setLocal({ state: "loading" })
      setAttempt((previous) => previous + 1)
    },
  }
}
