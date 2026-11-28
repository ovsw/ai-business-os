import { say } from '../data/words.js'

/**
 * External blockers' words (ovsw/ai-business-os#184): what a project
 * switched to stages waits for from a client, on a task's screen, on the
 * board and in the project's list. Magoris's own — `ui/blockers.tsx`.
 */
export const BLOCKERS = say({
  head: ['Waiting on the client', 'En attente du client'],
  hint: [
    'Something the client or another contractor owes us. It holds the whole task, or the issues it names.',
    'Quelque chose que le client ou un autre prestataire nous doit. Il bloque toute la tâche, ou les tickets qu’il nomme.',
  ],
  waitsOnClient: ['Waiting on client', 'En attente du client'],
  waitingGroup: [(n: number) => `Waiting on client · ${n}`, (n: number) => `En attente du client · ${n}`],

  /* Raising one. */
  raise: ['Add blocker', 'Ajouter un blocage'],
  needed: ['What is needed', 'Ce qu’il faut'],
  neededExample: ['e.g. Brand photos', 'ex. Photos de la marque'],
  neededTip: ['What we are waiting for, as you would ask for it.', 'Ce que nous attendons, comme vous le demanderiez.'],
  from: ['Who from', 'De qui'],
  fromExample: ['e.g. Acme’s marketing lead', 'ex. Responsable marketing d’Acme'],
  fromTip: ['The client, or the contractor who owes it.', 'Le client, ou le prestataire qui le doit.'],
  reach: ['How it is asked', 'Comment le demander'],
  reachTip: ['A call is scheduled; an async ask is sent.', 'Un appel se planifie ; une demande asynchrone s’envoie.'],
  call: ['Call', 'Appel'],
  async: ['Async', 'Asynchrone'],
  holds: ['What it holds', 'Ce qu’il bloque'],
  holdsTip: [
    'Tick the issues it holds. With none ticked, it holds the whole task.',
    'Cochez les tickets qu’il bloque. Si aucun n’est coché, il bloque toute la tâche.',
  ],
  wholeTask: ['The whole task', 'Toute la tâche'],
  raiseGo: ['Add', 'Ajouter'],

  /* One already raised, holding this task too. */
  join: ['Add to an existing blocker', 'Ajouter à un blocage existant'],
  joinWhich: ['Blocker', 'Blocage'],
  joinTip: [
    'An ask already made for another task of this project. It holds this task too, so it is asked once.',
    'Une demande déjà faite pour une autre tâche de ce projet. Elle bloque aussi cette tâche, pour n’être faite qu’une fois.',
  ],
  joinPick: ['Pick a blocker', 'Choisissez un blocage'],
  joinNone: ['No other open blocker in this project.', 'Aucun autre blocage ouvert dans ce projet.'],
  joinGo: ['Hold this task too', 'Bloquer aussi cette tâche'],

  /* Its stage. */
  stage: ['Stage of the blocker', 'Étape du blocage'],
  to_spec: ['To Spec', 'À spécifier'],
  ready_to_send: ['Ready to send', 'Prêt à envoyer'],
  scheduled: ['Scheduled', 'Planifié'],
  sent: ['Sent', 'Envoyé'],
  solved: ['Solved', 'Résolu'],
  dropped: ['Dropped', 'Abandonné'],
  drop: ['Drop', 'Abandonner'],
  dropWhy: ['Why it’s dropped', 'Pourquoi il est abandonné'],
  dropGo: ['Drop it', 'L’abandonner'],
  dropExample: ['e.g. They sent it by email', 'ex. Ils l’ont envoyé par e-mail'],
  droppedBecause: [(why: string) => `Dropped: ${why}`, (why: string) => `Abandonné : ${why}`],
  chase: ['Chased today', 'Relancé aujourd’hui'],
  askedOn: [(day: string) => `Asked ${day}`, (day: string) => `Demandé le ${day}`],
  chasedOn: [(day: string, n: number) => `chased ${day} (${n})`, (day: string, n: number) => `relancé le ${day} (${n})`],
  holdsWhole: ['Holds the whole task', 'Bloque toute la tâche'],
  holdsIssues: [(titles: string) => `Holds ${titles}`, (titles: string) => `Bloque ${titles}`],
  alsoHolds: [
    (n: number) => `and ${n} more task${n === 1 ? '' : 's'}`,
    (n: number) => `et ${n} autre${n === 1 ? '' : 's'} tâche${n === 1 ? '' : 's'}`,
  ],
  sentPast: [
    (n: number) => `Sent. The client already had ${n} ask${n === 1 ? '' : 's'} waiting, so go easy.`,
    (n: number) => `Envoyé. Le client avait déjà ${n} demande${n === 1 ? '' : 's'} en attente, allez-y doucement.`,
  ],
  notRead: ['Couldn’t load the blockers.', 'Impossible de charger les blocages.'],
  retry: ['Try again', 'Réessayer'],
  notSaved: ['Couldn’t save the blocker. Try again.', 'Impossible d’enregistrer le blocage. Réessayez.'],

  /* The project's list. */
  listHint: [
    'Everything this project waits on from the client. Ready to send puts the ask holding the most work first.',
    'Tout ce que ce projet attend du client. « Prêt à envoyer » met en premier la demande qui bloque le plus de travail.',
  ],
  byStage: ['By stage', 'Par étape'],
  byOverdue: ['Most overdue', 'Les plus en retard'],
  nothing: ['Nothing is waiting on the client.', 'Rien n’attend le client.'],
  sentLimit: ['Asks in Sent before a warning', 'Demandes envoyées avant un avertissement'],
  sentLimitTip: [
    'Sending one more ask than this warns you, and still sends it.',
    'Envoyer une demande de plus vous avertit, et l’envoie quand même.',
  ],
  limitExample: ['e.g. 3', 'ex. 3'],
  save: ['Save', 'Enregistrer'],
  inSent: [(n: number, of: number) => `${n} of ${of} in Sent`, (n: number, of: number) => `${n} sur ${of} envoyées`],

  /* A task's client review (#186). */
  clientReview: ['Client review', 'Revue client'],
  clientReviewTip: [
    'The ask to the client to look at the finished task. A task needs one to go to Client Review. It holds no work, and its answer is approved or changes wanted.',
    'La demande au client de regarder la tâche terminée. Une tâche en a besoin pour passer en revue client. Elle ne bloque aucun travail, et sa réponse est « approuvé » ou « modifications demandées ».',
  ],
  reviewNeededExample: ['e.g. Client review for the home page', 'ex. Revue client de la page d’accueil'],
  reviewHolds: ['The task’s client review', 'La revue client de la tâche'],
  clientApproved: ['Client approved', 'Le client approuve'],
  clientChanges: ['Changes wanted', 'Modifications demandées'],
  changesWhat: ['What the client wants changed', 'Ce que le client veut changer'],
  changesTip: [
    'It becomes a new issue of this task, and the task goes back to Work Started.',
    'Cela devient un nouveau ticket de cette tâche, et la tâche revient à « Travail commencé ».',
  ],
  changesExample: ['e.g. Make the logo bigger', 'ex. Agrandir le logo'],
  changesGo: ['Reopen the task', 'Rouvrir la tâche'],
  answered: [
    (outcome: string): string => (outcome === 'approved' ? 'The client approved' : 'The client wanted changes'),
    (outcome: string): string => (outcome === 'approved' ? 'Le client a approuvé' : 'Le client a demandé des modifications'),
  ],
})

/** A blocker's stage as a person reads it. */
export const BLOCKER_STAGE_SAID: Record<string, string> = {
  to_spec: BLOCKERS.to_spec,
  ready_to_send: BLOCKERS.ready_to_send,
  scheduled: BLOCKERS.scheduled,
  sent: BLOCKERS.sent,
  solved: BLOCKERS.solved,
  dropped: BLOCKERS.dropped,
}
