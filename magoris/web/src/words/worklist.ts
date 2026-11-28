import { say } from '../data/words.js'

/**
 * The owner's worklist (ovsw/ai-business-os#187): everything assigned to
 * you in projects that work by stages, by why it is yours. Magoris's own —
 * `ui/worklist.tsx`.
 */
export const WORKLIST = say({
  tab: ['Worklist', 'Liste de travail'],
  hint: [
    'Everything on you in projects that work by stages, the most freeing first.',
    'Tout ce qui vous revient dans les projets qui travaillent par étapes, le plus libérateur d’abord.',
  ],

  /* Why it is yours: the groups, in their order. */
  internal_blocker: ['Internal blockers', 'Blocages internes'],
  internal_review: ['Internal Review', 'Revue interne'],
  triage_planning: ['Triage and Planning', 'Triage et planification'],
  build: ['Work you build', 'Travail que vous construisez'],

  /* Filtering and sorting. */
  project: ['Project', 'Projet'],
  projectTip: ['Show the work of one project only.', 'N’afficher que le travail d’un projet.'],
  everyProject: ['All projects', 'Tous les projets'],
  reason: ['Reason', 'Raison'],
  reasonTip: [
    'Show one reason only, to batch the same kind of work: every review in one sitting.',
    'N’afficher qu’une raison, pour regrouper le même genre de travail : toutes les revues d’une traite.',
  ],
  everyReason: ['All reasons', 'Toutes les raisons'],
  sort: ['Sort', 'Trier'],
  sortTip: [
    'By reason puts what frees the most work first. By project keeps each project’s work together.',
    'Par raison met d’abord ce qui libère le plus de travail. Par projet garde ensemble le travail de chaque projet.',
  ],
  byReason: ['By reason', 'Par raison'],
  byProject: ['By project', 'Par projet'],
  notSetUp: ['Not set up yet', 'Pas encore mis en place'],
  notSetUpTip: [
    'Work you built yourself only because the PM agent wasn’t set up for it yet, finished or not: what to automate next.',
    'Le travail que vous avez fait vous-même seulement parce que l’agent PM n’était pas encore prêt pour cela, terminé ou non : ce qu’il faut automatiser ensuite.',
  ],

  /* A row. */
  stuck: ['An agent is stuck', 'Un agent est bloqué'],
  whyMe: ['Why you', 'Pourquoi vous'],
  whyMeTip: [
    'Say whether this had to be you, or the PM agent just isn’t set up for it yet.',
    'Dites si cela devait être vous, ou si l’agent PM n’est simplement pas encore prêt pour cela.',
  ],
  notSaid: ['Not said', 'Non précisé'],
  had_to_be_me: ['Had to be me', 'Devait être moi'],
  not_set_up_yet: ['Not set up yet', 'Pas encore mis en place'],
  notMarked: ['Couldn’t save that. Try again.', 'Impossible d’enregistrer. Réessayez.'],

  /* A task's stage. */
  triage: ['Triage', 'Triage'],
  planning: ['Planning', 'Planification'],
  planned: ['Planned', 'Planifiée'],
  work_started: ['Work Started', 'Travail commencé'],
  client_review: ['Client Review', 'Revue client'],
  done: ['Done', 'Terminée'],
  rejected: ['Rejected', 'Rejetée'],
  canceled: ['Canceled', 'Annulée'],

  /* Nothing, or no answer. */
  nothing: ['Nothing on you', 'Rien ne vous attend'],
  nothingBody: [
    'Work assigned to you in projects that work by stages appears here.',
    'Le travail qui vous est attribué dans les projets qui travaillent par étapes apparaît ici.',
  ],
  nothingNotSetUp: ['Nothing marked “Not set up yet”', 'Rien n’est marqué « Pas encore mis en place »'],
  nothingNotSetUpBody: [
    'Work you built yourself and marked “Not set up yet” appears here.',
    'Le travail que vous avez fait vous-même et marqué « Pas encore mis en place » apparaît ici.',
  ],
  notRead: ['Couldn’t read the worklist.', 'Impossible de lire la liste de travail.'],
  retry: ['Try again', 'Réessayer'],
})

/** Why something is on the worklist, as a group's head says it. */
export const REASON_SAID: Record<string, string> = {
  internal_blocker: WORKLIST.internal_blocker,
  internal_review: WORKLIST.internal_review,
  triage_planning: WORKLIST.triage_planning,
  build: WORKLIST.build,
}

/** A task's stage, as a row says it. */
export const TASK_STAGE_SAID: Record<string, string> = {
  triage: WORKLIST.triage,
  planning: WORKLIST.planning,
  planned: WORKLIST.planned,
  work_started: WORKLIST.work_started,
  internal_review: WORKLIST.internal_review,
  client_review: WORKLIST.client_review,
  done: WORKLIST.done,
  rejected: WORKLIST.rejected,
  canceled: WORKLIST.canceled,
}
