import { useState } from 'react'
import { WORK_MODEL as W } from '../../words/workModel.js'
import { api } from '../../data/api.js'
import { ahead } from '../../data/ahead.js'
import { SectionHead, Panel, Button } from '../kit.jsx'

/**
 * A project switched to the work model, from its settings
 * (ovsw/ai-business-os#181). Once: a switched project stays switched, so
 * the press is asked twice, and afterwards the section only says so.
 */
export function WorkModelSwitch({
  projectId,
  may,
  switched,
  onChanged,
}: {
  projectId: string
  may: boolean
  /** Whether it already works by stages — its lists say. */
  switched: boolean
  onChanged: () => Promise<void> | void
}) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)

  async function go() {
    setBusy(true)
    setTrouble(null)
    try {
      await api(`/projects/${projectId}/work-model`, { method: 'POST' })
      /* The lists read again: the stages are the project's lists now. */
      await ahead(`/projects/${projectId}/lists`, true).catch(() => {})
      setAsking(false)
      await onChanged()
    } catch {
      setTrouble(W.couldNotSwitch)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex flex-col gap-3" data-testid="work-model">
      <SectionHead>{W.head}</SectionHead>
      <Panel>
        <div className="flex min-h-[56px] flex-wrap items-center gap-4 px-4 py-3">
          <span className="flex min-w-px flex-1 flex-col gap-1">
            <span className="text-base text-ink">{switched ? W.switched : W.switchTitle}</span>
            <span className="text-sm text-ink-3">{W.switchHint}</span>
          </span>
          {!switched && may && !asking && (
            <Button data-testid="work-model-switch" onClick={() => setAsking(true)}>
              {W.switchOn}
            </Button>
          )}
        </div>
        {!switched && asking && (
          <div className="flex flex-wrap items-center gap-3 px-4 pb-3">
            <span className="min-w-px flex-1 text-sm text-ink">{W.switchSure}</span>
            <Button data-testid="work-model-no" disabled={busy} onClick={() => setAsking(false)}>
              {W.switchNo}
            </Button>
            <Button tone="primary" data-testid="work-model-yes" disabled={busy} onClick={() => void go()}>
              {W.switchYes}
            </Button>
          </div>
        )}
        {trouble && <p className="px-4 pb-3 text-sm text-danger">{trouble}</p>}
      </Panel>
    </section>
  )
}
