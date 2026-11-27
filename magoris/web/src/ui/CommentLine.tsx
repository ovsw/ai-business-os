import { useEffect, useRef, useState } from 'react'
import { asDoc, trimmed, withCard } from '../data/doc.js'
import { useLinkCard } from '../data/linkCard.js'
import { type ChatComposerHandle, ChatComposer } from './ChatComposer.jsx'
import type { Callable } from './Editor.jsx'
import { useAttach } from './kit.jsx'
import { LinkCard } from './LinkCard.jsx'

type Body = { type: 'doc'; content: unknown[] }

/**
 * The line a comment is written on: a new one, a reply, and one being
 * changed — `docs/specs/comments.md`.
 *
 * It was a single-line input of plain words, as the chat's was before
 * TRA-97, and for the same reason it is the chat's line now: what is said
 * under a task is a list of steps, a snippet, a link on a word. Enter says
 * it; Shift+Enter is a new line. One line and its editor rather than a
 * second one that would drift from the first.
 *
 * What it adds to the chat's line is what a comment had already: files that
 * become rows in the project's Docs, and the card of the first address
 * written, which goes with the words unless taken off.
 */
export function CommentLine({
  placeholder,
  testId,
  projectId,
  people = [],
  autoFocus = false,
  initial,
  holding = false,
  lazy = false,
  onCancel,
  onSend,
}: {
  placeholder: string
  testId?: string
  /** Where a file put on this line becomes a row, and what # can name. */
  projectId: string
  /** Who @ can name — the people of the thing's project. None: no @. */
  people?: readonly Callable[]
  autoFocus?: boolean
  /** A comment being changed: its words, with Cancel and Save. */
  initial?: unknown[]
  /** Something beside the words is kept, so saving no words means something. */
  holding?: boolean
  /**
   * Drawn as the line it will be, and made a line when pressed: a reply's,
   * which stands under every thread — an editor each, on a task twenty
   * threads long, for lines nobody is writing on.
   */
  lazy?: boolean
  onCancel?: () => void
  /** Refused, the words go back on the line. */
  onSend: (body: Body) => Promise<unknown> | void
}) {
  const field = useRef<ChatComposerHandle>(null)
  const attach = useAttach(projectId)
  /* The card for an address in the line, shown over it and sent with it
     unless taken off. Not while changing a comment: its card, kept or taken
     out, is beside the line already. */
  const [text, setText] = useState('')
  const link = useLinkCard(onCancel ? '' : text)
  const [asleep, setAsleep] = useState(lazy)
  /* Cancelled while a file was still going up, a Save says nothing: the
     line is gone, and what was on it was let go of. */
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  if (asleep) {
    return (
      <button
        type="button"
        {...(testId ? { 'data-testid': testId } : {})}
        onClick={() => setAsleep(false)}
        /* Files carried over it wake it, so there is a line to let go on. */
        onDragEnter={() => setAsleep(false)}
        className="w-full cursor-text truncate bg-[var(--track)] px-4 py-3 text-left text-base text-ink-3"
        style={{ borderRadius: 'var(--r-card)', lineHeight: 1.43 }}
      >
        {placeholder}
      </button>
    )
  }
  return (
    <div
      className="flex w-full flex-col"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (attach.take(e.dataTransfer)) e.preventDefault()
      }}
    >
      <ChatComposer
        ref={field}
        comment
        placeholder={placeholder}
        projectId={projectId}
        people={people}
        autoFocus={autoFocus || lazy}
        {...(testId ? { testId } : {})}
        {...(initial ? { initial: { type: 'doc', content: initial.length ? initial : [{ type: 'paragraph' }] } } : {})}
        {...(onCancel ? { onCancel } : {})}
        clip={attach.clip}
        tray={
          (attach.strip || link.card) && (
            <div className="flex min-w-px flex-1 flex-col gap-2">
              {attach.strip}
              {link.card && <LinkCard card={link.card} onRemove={link.remove} />}
            </div>
          )
        }
        holding={holding || attach.held.length > 0 || attach.uploading}
        onPaste={(data) => attach.take(data)}
        onWords={setText}
        onSend={async (doc) => {
          const card = link.card
          link.reset()
          setText('')
          const words = trimmed(doc.content)
          /* A file still on its way up is waited for, as a message's is. */
          await attach.ready()
          if (!here.current) return
          const body = withCard({ type: 'doc' as const, content: [...words, ...asDoc('', attach.spend()).content] }, card)
          try {
            await onSend(body)
          } catch {
            if (!onCancel) field.current?.set({ type: 'doc', content: words })
          }
        }}
      />
    </div>
  )
}
