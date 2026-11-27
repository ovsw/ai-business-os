import { useEffect, useRef, useState } from 'react'
import { api } from '../../data/api.js'
import { recall } from '../../data/memory.js'
import { HEADS } from '../../data/words.js'
import { NEW as W } from '../../words/new.js'
import { TASK_DETAIL as T } from '../../words/taskDetail.js'
import { Icon } from '../glyphs.jsx'
import { Glass } from '../Glass.jsx'
import { Fluid, Hairline, Over, findField, inWindow } from '../kit.jsx'

/** A task picked for the new one to wait on, as search found it. */
export type Picked = { id: string; number: number; title: string; project_id: string; key: string }

/** A project's key by its id, from what the shell last read. */
const keyOf = (projectId: string): string =>
  recall<{ projects?: { id: string; key?: string | null }[] }>('shell')?.projects?.find((p) => p.id === projectId)?.key ?? ''

export const handleOf = (p: Picked) => `${p.key}-${p.number}`

/**
 * What a task about to be made waits on, picked in the window it is made in.
 *
 * The task screen's own search for a blocker — every project this person can
 * read — in the menu the labels open, so a task that cannot start yet is said
 * to be waiting from its first moment rather than opened again to say it.
 */
export function BlockerPick({
  value,
  said,
  onPick,
  not = [],
  face,
}: {
  value: Picked[]
  /** What these are the blockers of, for whoever cannot see the handles. */
  said: string
  onPick: (next: Picked[]) => void
  /** Tasks never offered: the one the new task is made to block. */
  not?: string[]
  /** What the trigger draws instead of the handles — as a chip, on a phone. */
  face?: React.ReactNode
}) {
  const [at, setAt] = useState<{ x: number; y: number; r: number } | null>(null)
  const [typed, setTyped] = useState('')
  const [found, setFound] = useState<Picked[]>([])
  /* The words those results answer: Enter takes one only while they are still the words typed. */
  const [foundFor, setFoundFor] = useState('')
  const asked = useRef(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const on = new Set(value.map((p) => p.id))

  /* Shut by Escape wherever the focus is, as the labels' menu is. */
  useEffect(() => {
    if (!at) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setAt(null)
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [at])

  const look = (q: string) => {
    const mine = ++asked.current
    if (!q.trim()) return setFound([])
    void api<{ results: { type: string; id: string; number: number | null; title: string | null; project_id: string | null }[] }>(
      `/search?q=${encodeURIComponent(q.trim())}&type=task`,
    )
      .then((r) => {
        if (mine !== asked.current) return
        const skip = new Set(not)
        setFoundFor(q.trim())
        setFound(
          r.results
            .filter((x) => x.type === 'task' && x.number && x.project_id && !skip.has(x.id))
            .slice(0, 6)
            .map((x) => ({ id: x.id, number: x.number!, title: x.title ?? '', project_id: x.project_id!, key: keyOf(x.project_id!) })),
        )
      })
      .catch(() => {})
  }

  const toggle = (p: Picked) => onPick(on.has(p.id) ? value.filter((x) => x.id !== p.id) : [...value, p])
  /* What is picked first, then what the search found besides. */
  const rows = [...value, ...found.filter((f) => !on.has(f.id))]

  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-blocker-pick
        aria-label={W.blockersOf(said)}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => {
          if (at) return setAt(null)
          /* A search from the last time it was open does not answer into this one. */
          asked.current++
          setTyped('')
          setFound([])
          const box = trigger.current?.getBoundingClientRect()
          if (box) setAt({ x: box.left, y: box.bottom, r: box.right })
        }}
        className="flex min-w-px items-center gap-2 text-base"
        style={{ color: value.length ? 'var(--ink)' : 'var(--ink-3)' }}
      >
        {face ??
          (value.length === 0 ? (
            <span>{HEADS.none}</span>
          ) : value.length === 1 ? (
            /* One is itself, title and all; more are their handles. */
            <span className="flex min-w-px items-center gap-2">
              <span className="shrink-0 font-mono text-sm tabular-nums text-ink-3">{handleOf(value[0]!)}</span>
              <span className="truncate">{value[0]!.title}</span>
            </span>
          ) : (
            <span className="truncate font-mono text-sm tabular-nums">
              {value.slice(0, 2).map(handleOf).join(', ')}
              {value.length > 2 && <span className="text-ink-3"> +{value.length - 2}</span>}
            </span>
          ))}
      </button>
      {at && <Over onClose={() => setAt(null)} />}
      {at && (
        <div
          data-over
          data-blocker-menu
          role="menu"
          className="fixed z-40"
          style={{ left: inWindow(at.x, 300, at.r), top: at.y + 6, width: 300 }}
        >
          <Glass data-fluid radius={16} className="overflow-hidden py-1">
            <input
              {...findField}
              data-testid="new-blocker-search"
              autoFocus
              value={typed}
              aria-label={T.findBlocker}
              placeholder={W.findBlockerExample}
              onChange={(e) => {
                setTyped(e.target.value)
                look(e.target.value)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setAt(null)
                /* Enter takes the first found, as the task screen's search does. */
                if (e.key === 'Enter') {
                  e.preventDefault()
                  const first = foundFor === typed.trim() ? found.find((f) => !on.has(f.id)) : undefined
                  if (first) {
                    onPick([...value, first])
                    setTyped('')
                    setFound([])
                  }
                }
              }}
              className="w-full bg-transparent px-3 py-2 text-base outline-none text-ink"
            />
            <Hairline inset={0} />
            <div className="relative max-h-[240px] overflow-y-auto py-1" data-menu data-reads-down>
              <Fluid />
              {rows.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={on.has(p.id)}
                  data-row
                  data-blocker-option={p.id}
                  onClick={() => toggle(p)}
                  className="flex w-full items-center gap-3 px-3 text-left text-base text-ink"
                  style={{ height: 'var(--row-h)' }}
                >
                  <span className="shrink-0 font-mono text-sm tabular-nums text-ink-3">{handleOf(p)}</span>
                  <span className="min-w-px flex-1 truncate">{p.title}</span>
                  {on.has(p.id) && <Icon name="tasks" size={14} className="text-ink-2" />}
                </button>
              ))}
              {typed.trim() && found.length === 0 && <span className="block px-3 py-1 text-sm text-ink-3">{T.noTaskFound}</span>}
            </div>
          </Glass>
        </div>
      )}
    </>
  )
}
