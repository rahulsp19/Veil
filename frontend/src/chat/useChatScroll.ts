import { useLayoutEffect, useRef } from "react"

const sendScrollDuration = 300
const scrollKeys = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
])

export function useChatScroll(chatId: string, messageCount: number) {
  const viewport = useRef<HTMLDivElement>(null)
  const latestMessage = useRef<HTMLElement>(null)
  const previousChat = useRef(chatId)
  const hasMessages = messageCount > 0

  useLayoutEffect(() => {
    const scrollArea = viewport.current
    const room = scrollArea?.parentElement
    if (!scrollArea || !room) return

    const resize = () => {
      room.style.setProperty(
        "--chat-region-width",
        scrollArea.clientWidth + "px"
      )
      room.style.setProperty(
        "--chat-region-height",
        scrollArea.clientHeight + "px"
      )
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(scrollArea)
    return () => observer.disconnect()
  }, [chatId, hasMessages])

  useLayoutEffect(() => {
    const switchedChats = previousChat.current !== chatId
    previousChat.current = chatId
    const scrollArea = viewport.current
    const message = latestMessage.current
    if (!scrollArea || !message) return

    const inset =
      Number.parseFloat(
        getComputedStyle(scrollArea).getPropertyValue("--chat-scroll-inset")
      ) || 0
    const target = () =>
      Math.max(
        0,
        message.getBoundingClientRect().top -
          scrollArea.getBoundingClientRect().top +
          scrollArea.scrollTop -
          inset
      )

    if (
      switchedChats ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      scrollArea.scrollTop = target()
      return
    }

    const origin = scrollArea.scrollTop
    let frame = 0
    let start: number | undefined
    const stop = () => {
      cancelAnimationFrame(frame)
      scrollArea.removeEventListener("wheel", stop)
      scrollArea.removeEventListener("touchstart", stop)
      scrollArea.removeEventListener("pointerdown", stop)
      scrollArea.removeEventListener("keydown", onKeyDown)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (scrollKeys.has(event.key)) stop()
    }
    const tick = (now: number) => {
      start ??= now
      const time = Math.min((now - start) / sendScrollDuration, 1)
      const progress = 1 - (1 - time) ** 3
      scrollArea.scrollTop = origin + (target() - origin) * progress
      if (time < 1) frame = requestAnimationFrame(tick)
      else stop()
    }

    scrollArea.addEventListener("wheel", stop, { passive: true })
    scrollArea.addEventListener("touchstart", stop, { passive: true })
    scrollArea.addEventListener("pointerdown", stop)
    scrollArea.addEventListener("keydown", onKeyDown)
    frame = requestAnimationFrame(tick)
    return stop
  }, [chatId, messageCount])

  return { viewport, latestMessage }
}
