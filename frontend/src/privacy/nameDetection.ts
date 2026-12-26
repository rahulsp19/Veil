import winkNLP from "wink-nlp"
import english from "wink-eng-lite-web-model"
import type { Match, NameDetector } from "./privacy"

// The trained POS model identifies proper nouns. A small first-name seed and
// person contexts separate likely people from dates and ordinary prose.
const firstNames = new Set(
  "rahul aanya aarav aditi anika arjun ananya amir chen dev diya imran isha kabir kalpana kavya liam maya meera neha nikhil noah omar priya reema rhea rohan sana sara sita sofia vikas zara".split(
    " "
  )
)
const nonNames = new Set(
  "i a the please hello hi hey dear birthday happy regards thanks thank monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december contact call ask tell send email phone team review draft note project route god india delhi mumbai london paris gst pdf png jpeg pan ifsc aadhaar passport dob address name account example use password".split(
    " "
  )
)
const personCue =
  /\b(?:dear|hello|hi|met|meet|call|contact|ask|tell|notify|email|remind|to|for|with|by|from|mr\.?|mrs\.?|ms\.?|dr\.?)\s*$/i
const journeyCue =
  /\b(?:route|depart(?:ure)?|arriv(?:al|e)|travel|train|flight|boarding)\b[^.!?\r\n]*$/i
const organizationEnding =
  /^(?:labs?|ltd|inc|llc|corp|university|department|clinic)$/i
const selfIntroduction =
  /\b(?:my name is|i(?: am|'m|’m))\s+([\p{L}][\p{L}\p{M}'’-]+(?:\s+[\p{Lu}][\p{L}\p{M}'’-]+){0,2})/giu
const nameWord = /^[\p{L}][\p{L}\p{M}'’-]*$/u

export function createNameDetector(): NameDetector {
  const nlp = winkNLP(english, ["sbd", "ner", "pos"])
  if (nlp.readDoc("Rahul").tokens().out(nlp.its.pos)[0] !== "PROPN")
    throw new Error("Local name model failed its startup check.")

  return (text) => {
    if (!text.trim()) return { matches: [], uncertain: false }
    const doc = nlp.readDoc(text)
    const values = doc.tokens().out(nlp.its.value)
    const parts = doc.tokens().out(nlp.its.pos)
    const offsets: number[] = []
    let cursor = 0
    for (const value of values) {
      const at = text.indexOf(value, cursor)
      if (at < 0)
        throw new Error("Could not safely locate text from the name model.")
      offsets.push(at)
      cursor = at + value.length
    }
    const matches: Match[] = []
    let uncertain = false
    const onlyName =
      /^\s*\p{Lu}[\p{L}\p{M}'’-]*(?:[ \t]+\p{Lu}[\p{L}\p{M}'’-]*){0,2}\s*[.!?]?\s*$/u.test(
        text
      )

    function candidate(start: number, end: number, review: boolean) {
      if (matches.some((match) => match.end > start && match.start < end))
        return
      matches.push({ start, end, kind: "NAME" })
      uncertain ||= review
    }

    for (const intro of text.matchAll(selfIntroduction)) {
      const value = intro[1]
      const first = value.split(/\s+/)[0].toLowerCase()
      if (
        !firstNames.has(first) &&
        !/^\p{Lu}/u.test(value) &&
        !/^my name is\b/i.test(intro[0])
      )
        continue
      const start = intro.index + intro[0].lastIndexOf(value)
      candidate(start, start + value.length, !firstNames.has(first))
    }
    for (let i = 0; i < values.length; i++) {
      const word = values[i]
      const lower = word.toLowerCase()
      const known = firstNames.has(lower)
      const preceding = text.slice(Math.max(0, offsets[i] - 65), offsets[i])
      const context = personCue.test(preceding) && !journeyCue.test(preceding)
      if (!nameWord.test(word) || word.length < 2 || nonNames.has(lower))
        continue
      if (!known && parts[i] !== "PROPN" && !(context && /^\p{Lu}/u.test(word)))
        continue
      if (!known && !onlyName && !context && parts[i + 1] !== "PROPN")
        continue
      let last = i
      while (last + 1 < values.length && last - i < 3) {
        const next = values[last + 1]
        const join = text.slice(
          offsets[last] + values[last].length,
          offsets[last + 1]
        )
        if (
          !/^[ \t]+$/.test(join) ||
          !nameWord.test(next) ||
          parts[last + 1] !== "PROPN" ||
          nonNames.has(next.toLowerCase())
        )
          break
        last++
      }
      const start = offsets[i]
      const end = offsets[last] + values[last].length
      if (
        !known &&
        (journeyCue.test(preceding) || organizationEnding.test(values[last]))
      ) {
        i = last
        continue
      }
      candidate(start, end, !known)
      i = last
    }
    // Unsupported scripts warrant review even when the English model returns no matches.
    uncertain ||=
      /[\p{Script=Devanagari}\p{Script=Arabic}\p{Script=Han}\p{Script=Cyrillic}]/u.test(
        text
      )
    // A name may have been typed in lowercase, where POS tags alone give weak evidence.
    uncertain ||=
      /\b(?:send|contact|remind|message)\b[^.!?\r\n]{0,40}\b(?:to|for)\s+[a-z]{4,}\s*[.!?]?\s*$/i.test(
        text
      ) && !matches.length
    return { matches, uncertain }
  }
}
