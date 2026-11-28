import { useState } from 'react'
import { WORK_MODEL as W } from '../../words/workModel.js'
import { api } from '../../data/api.js'
import { ahead } from '../../data/ahead.js'
import { SectionHead, Panel, Button, Hairline } from '../kit.jsx'
import { InternalBlockerCount } from '../internalBlockers.jsx'

/**
 * A project switched to the work model, from its settings
 * (ovsw/ai-business-os#181). Once: a switched project stays switched, so
 * the press is asked twice, and afterwards the section only says so — and
 * whether its site is launched, which decides when a task's pull request is
 * merged (#186).
 */
export function WorkModelSwitch({
  projectId,
  may,
  switched,
  launched,
  onChanged,
}: {
  projectId: string
  may: boolean
  /** Whether it already works by stages — its lists say. */
  switched: boolean
  /** Whether its site is launched. */
  launched: boolean
  onChanged: () => Promise<void> | void
}) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  /* Switched from here, even while its lists haven't been read again. */
  const [done, setDone] = useState(false)
  const isSwitched = switched || done
  /* As set from here, until the project has been read again. */
  const [live, setLive] = useState<boolean | null>(null)
  const isLaunched = live ?? launched

  async function launch(on: boolean) {
    setBusy(true)
    setTrouble(null)
    try {
      await api(`/projects/${projectId}/work-model`, { method: 'PATCH', body: JSON.stringify({ launched: on }) })
    } catch {
      setTrouble(W.notLaunched)
      setBusy(false)
      return
    }
    setLive(on)
    try {
      /* Read again, the project says it from now on — and whatever another manager sets after. */
      await onChanged()
      setLive(null)
    } catch {
      /* Not read again: what was set here stays shown. */
    } finally {
      setBusy(false)
    }
  }

  async function go() {
    setBusy(true)
    setTrouble(null)
    try {
      await api(`/projects/${projectId}/work-model`, { method: 'POST' })
    } catch {
      setTrouble(W.couldNotSwitch)
      setBusy(false)
      return
    }
    setDone(true)
    setAsking(false)
    try {
      /* The lists read again: the stages are the project's lists now. */
      await ahead(`/projects/${projectId}/lists`, true)
      await onChanged()
    } catch {
      setTrouble(W.switchedNotShown)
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
            <span className="text-base text-ink">{isSwitched ? W.switched : W.switchTitle}</span>
            <span className="text-sm text-ink-3">{W.switchHint}</span>
          </span>
          {!isSwitched && may && !asking && (
            <Button data-testid="work-model-switch" onClick={() => setAsking(true)}>
              {W.switchOn}
            </Button>
          )}
        </div>
        {!isSwitched && asking && (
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
        {/* Once switched, whether its site is launched (#186). */}
        {isSwitched && (
          <>
            <Hairline inset={16} />
            <label className="flex min-h-[56px] items-center gap-4 px-4 py-3">
              <span className="flex min-w-px flex-1 flex-col gap-1">
                <span className="text-base text-ink">{W.launched}</span>
                <span className="text-sm text-ink-3">{W.launchedTip}</span>
              </span>
              <input
                type="checkbox"
                data-testid="work-model-launched"
                checked={isLaunched}
                disabled={!may || busy}
                onChange={(e) => void launch(e.target.checked)}
              />
            </label>
          </>
        )}
        {/* Once switched, how often its agents got stuck (#185). */}
        {isSwitched && (
          <>
            <Hairline inset={16} />
            <InternalBlockerCount projectId={projectId} />
          </>
        )}
      </Panel>
    </section>
  )
}
