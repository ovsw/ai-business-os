import { say } from '../data/words.js'

/**
 * Internal blockers' words (ovsw/ai-business-os#185): an agent stuck on a
 * task or issue because it needs something from a person, pinned to the
 * top of the task until it is cleared, and a project's count of them.
 * Magoris's own — `ui/internalBlockers.tsx`, `data/said.ts`.
 */
export const INTERNAL_BLOCKERS = say({
  /* On the task, pinned to the top of its thread. */
  head: ['Waiting on you', 'En attente de vous'],
  raisedBy: [(who: string, when: string) => `${who} is stuck · ${when}`, (who: string, when: string) => `${who} est bloqué · ${when}`],
  onIssue: [(title: string) => `On the issue “${title}”`, (title: string) => `Sur le ticket « ${title} »`],
  anAgent: ['An agent', 'Un agent'],
  commentGone: ['The comment saying what is missing was taken away.', 'Le commentaire disant ce qui manque a été retiré.'],
  clear: ['Clear', 'Lever'],
  missed: ['What planning missed', 'Ce que la planification a manqué'],
  missedTip: [
    'Clearing it hands the work back to the agent and wakes it. Say in a line what planning missed, so the next plan asks for it up front.',
    'Le lever rend le travail à l’agent et le réveille. Dites en une ligne ce que la planification a manqué, pour que le prochain plan le demande d’emblée.',
  ],
  missedExample: [
    'e.g. The page name was the client’s to choose, and nobody asked.',
    'p. ex. Le nom de la page revenait au client, et personne ne l’a demandé.',
  ],
  clearGo: ['Clear and hand back', 'Lever et rendre'],
  clearNo: ['Not yet', 'Pas encore'],
  notCleared: ['Couldn’t clear it. Try again.', 'Impossible de le lever. Réessayez.'],
  /* Cleared, but the task could not be read again after it. */
  clearedNotReread: ['Cleared, but the task couldn’t be reloaded.', 'Levé, mais la tâche n’a pas pu être rechargée.'],
  reread: ['Reload', 'Recharger'],

  /* A project's count, in its settings. */
  countHead: ['Internal blockers', 'Blocages internes'],
  countHint: [
    'Each one is an agent that got stuck because planning missed something. Raised each week, the last twelve weeks.',
    'Chacun est un agent resté bloqué parce que la planification a manqué quelque chose. Signalés chaque semaine, sur les douze dernières semaines.',
  ],
  countNow: [
    (raised: number, open: number) => `${raised} raised in all, ${open} still on`,
    (raised: number, open: number) => `${raised} signalés en tout, ${open} encore en cours`,
  ],
  weekOf: [(day: string, n: number) => `Week of ${day}: ${n}`, (day: string, n: number) => `Semaine du ${day} : ${n}`],
  countGone: ['Couldn’t read the count.', 'Impossible de lire le décompte.'],
})
