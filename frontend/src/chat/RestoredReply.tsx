import { useState } from "react"
import Markdown from "react-markdown"
import type { ElementContent, Root, RootContent } from "hast"
import {
  replyParts,
  withoutPartialPlaceholder,
  type Vault,
} from "../privacy/privacy"

function markRestorations(vault: Vault) {
  // Parse the masked reply first. Original values never become Markdown,
  // link destinations, or HTML attributes.
  return () => (tree: Root) => {
    function replace(nodes: RootContent[]): RootContent[] {
      return nodes.flatMap((node): RootContent[] => {
        if (node.type === "element") {
          node.children = replace(node.children) as ElementContent[]
          return [node]
        }
        if (node.type !== "text") return [node]
        return replyParts(node.value, vault).map((part) =>
          part.tag
            ? {
                type: "element",
                tagName: "span",
                properties: { dataVeilTag: part.tag },
                children: [],
              }
            : { type: "text", value: part.text }
        )
      })
    }
    tree.children = replace(tree.children)
  }
}

function RestoredValue({ value, tag }: { value: string; tag: string }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <span className="restored-detail">
      <button
        type="button"
        className="restored-value"
        aria-label={value + ", show the placeholder used by the AI"}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {value}
      </button>
      {expanded && (
        <span className="restored-source">
          AI returned <code>{tag}</code>
        </span>
      )}
    </span>
  )
}

export function RestoredReply({ text, vault }: { text: string; vault: Vault }) {
  return (
    <Markdown
      skipHtml
      disallowedElements={["a", "img"]}
      unwrapDisallowed
      rehypePlugins={[markRestorations(vault)]}
      components={{
        span({ node, children }) {
          const tag = node?.properties.dataVeilTag
          const value = typeof tag === "string" ? vault.get(tag) : undefined
          return typeof tag === "string" && value !== undefined ? (
            <RestoredValue value={value} tag={tag} />
          ) : (
            <span>{children}</span>
          )
        },
      }}
    >
      {withoutPartialPlaceholder(text)}
    </Markdown>
  )
}
