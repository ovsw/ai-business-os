import { say } from '../data/words.js'

/**
 * The work model's words (ovsw/ai-business-os#181, #182): a project switched to
 * stages, a task's size, accepting, rejecting, splitting and canceling.
 * Magoris's own — `ui/workModel.tsx`, `ui/projectSettings/workModel.tsx`.
 */
export const WORK_MODEL = say({
  /* A project's settings. */
  head: ['Work model', 'Modèle de travail'],
  switchTitle: ['Work by stages', 'Travailler par étapes'],
  switchHint: [
    'One list per stage, from Triage to Done. Every new task arrives in Triage and needs a size to be accepted. A task has one assignee, and Triage, Planning and Internal Review give it to you. A switched project stays switched.',
    'Une liste par étape, du triage à « Terminé ». Chaque nouvelle tâche arrive au triage et doit recevoir une taille pour être acceptée. Une tâche a une seule personne assignée, et le triage, la planification et la revue interne vous la confient. Un projet basculé le reste.',
  ],
  switchOn: ['Switch', 'Basculer'],
  switchSure: ['Switch this project for good?', 'Basculer ce projet définitivement ?'],
  switchYes: ['Yes, switch', 'Oui, basculer'],
  switchNo: ['Not now', 'Pas maintenant'],
  switched: ['This project works by stages.', 'Ce projet travaille par étapes.'],
  couldNotSwitch: ['Couldn’t switch the project. Try again.', 'Impossible de basculer le projet. Réessayez.'],
  switchedNotShown: [
    'The project is switched, but its stages couldn’t be shown. Reload the page.',
    'Le projet est basculé, mais ses étapes n’ont pas pu s’afficher. Rechargez la page.',
  ],
  stage: ['Stage', 'Étape'],
  stageHint: [
    'A stage of the work model: it can be renamed, not removed.',
    'Une étape du modèle de travail : on peut la renommer, pas la retirer.',
  ],

  /* A task's size. */
  size: ['Size', 'Taille'],
  noSize: ['No size', 'Sans taille'],
  sizeOf: [(what: string) => `Size of ${what}`, (what: string) => `Taille de ${what}`],
  large: ['Large', 'Grande'],
  medium: ['Medium', 'Moyenne'],
  small: ['Small', 'Petite'],
  tiny: ['Tiny', 'Minuscule'],

  /* A request in Triage. */
  triageHead: ['A request in Triage', 'Une demande au triage'],
  triageWaits: [
    'Accept it at its size, split it into several tasks, or reject it.',
    'Acceptez-la à sa taille, découpez-la en plusieurs tâches ou rejetez-la.',
  ],
  accept: ['Accept', 'Accepter'],
  acceptAs: [(size: string) => `Accept as ${size}`, (size: string) => `Accepter comme ${size}`],
  reject: ['Reject', 'Rejeter'],
  rejectWhy: ['Why it’s rejected', 'Pourquoi elle est rejetée'],
  rejectExample: ['e.g. Not part of this contract', 'ex. Hors du périmètre du contrat'],
  rejectTip: [
    'Shown on the task under its title, so whoever opens it knows why.',
    'Affiché sur la tâche sous son titre, pour que quiconque l’ouvre sache pourquoi.',
  ],
  split: ['Split', 'Découper'],
  /* A split closes the request or task: the new tasks replace it (#200). */
  splitHint: [
    'Splitting closes this request: it moves to Canceled, and the tasks below replace it in Planning, each with its own size.',
    'Découper ferme cette demande : elle passe dans « Annulée », et les tâches ci-dessous la remplacent en planification, chacune avec sa taille.',
  ],
  splitHintPlanning: [
    'Splitting closes this task: it moves to Canceled, and the tasks below replace it in Planning, each with its own size.',
    'Découper ferme cette tâche : elle passe dans « Annulée », et les tâches ci-dessous la remplacent en planification, chacune avec sa taille.',
  ],
  splitTitle: ['Title of a task', 'Titre d’une tâche'],
  splitExample: ['e.g. Contact form', 'ex. Formulaire de contact'],
  splitTip: [
    'Each title becomes a new task in Planning, with the size beside it.',
    'Chaque titre devient une nouvelle tâche en planification, avec la taille à côté.',
  ],
  splitAdd: ['Add a task', 'Ajouter une tâche'],
  splitGo: ['Confirm split', 'Confirmer le découpage'],
  pickSize: ['Pick a size first.', 'Choisissez d’abord une taille.'],
  pickSizes: ['Pick a size for each task.', 'Choisissez une taille pour chaque tâche.'],
  /* Under the title of what was split, before the handles of what replaced it. */
  splitInto: ['Split into', 'Découpée en'],
  and: ['and', 'et'],

  /* A task after Triage. */
  cancel: ['Cancel task', 'Annuler la tâche'],
  cancelWhy: ['Why it’s canceled', 'Pourquoi elle est annulée'],
  cancelExample: ['e.g. The client no longer wants it', 'ex. Le client n’en veut plus'],
  cancelTip: [
    'Shown on the task under its title, so whoever opens it knows why.',
    'Affiché sur la tâche sous son titre, pour que quiconque l’ouvre sache pourquoi.',
  ],
  cancelGo: ['Cancel it', 'L’annuler'],
  rejectedBecause: [(why: string) => `Rejected: ${why}`, (why: string) => `Rejetée : ${why}`],
  canceledBecause: [(why: string) => `Canceled: ${why}`, (why: string) => `Annulée : ${why}`],
  notMoved: ['Couldn’t move the task. Try again.', 'Impossible de déplacer la tâche. Réessayez.'],

  /* A task's issues (#183). */
  issues: ['Issues', 'Tickets'],
  issueTitle: ['Title of an issue', 'Titre d’un ticket'],
  issueExample: ['e.g. Send the contact form by email', 'ex. Envoyer le formulaire de contact par e-mail'],
  issueTip: [
    'One piece of the build. It is made on GitHub too when the project is linked to a repository.',
    'Un morceau du développement. Il est aussi créé sur GitHub quand le projet est lié à un dépôt.',
  ],
  issueAdd: ['Add issue', 'Ajouter un ticket'],
  issueGivenTo: ['Assignee of the issue', 'Personne assignée au ticket'],
  issueStage: ['Stage of the issue', 'Étape du ticket'],
  issueOnGithub: [(n: number) => `Issue #${n} on GitHub`, (n: number) => `Ticket nº ${n} sur GitHub`],
  issuesHint: [
    'Each piece of the build is an issue on GitHub. A branch or pull request that names one starts it; merged into the task’s branch, it is built.',
    'Chaque morceau du développement est un ticket sur GitHub. Une branche ou une pull request qui le nomme le démarre ; fusionné dans la branche de la tâche, il est construit.',
  ],
  notSaved: ['Couldn’t save the issue. Try again.', 'Impossible d’enregistrer le ticket. Réessayez.'],
  to_spec: ['To Spec', 'À spécifier'],
  to_build: ['To Build', 'À construire'],
  building: ['Building', 'En construction'],
  built: ['Built', 'Construit'],

  /* Internal Review, and the merge an approval waits for (#186). */
  toClientReview: ['Approve for Client Review', 'Approuver pour la revue client'],
  skipClientReview: ['Approve, skip Client Review', 'Approuver sans revue client'],
  sendBack: ['Send back', 'Renvoyer'],
  sendBackWhat: ['What needs fixing', 'Ce qu’il faut corriger'],
  sendBackTip: [
    'It becomes a new issue of this task, and the task goes back to Work Started.',
    'Cela devient un nouveau ticket de cette tâche, et la tâche revient à « Travail commencé ».',
  ],
  sendBackExample: ['e.g. The prices overflow on a phone', 'ex. Les prix débordent sur un téléphone'],
  sendBackGo: ['Send it back', 'La renvoyer'],
  reviewHint: [
    'Your review. Client Review needs a client review blocker on the task, added below.',
    'Votre revue. La revue client demande un blocage de revue client sur la tâche, à ajouter plus bas.',
  ],
  reviewTiny: [
    'A tiny task has no pull request: review the result linked in the comment that says what was done. For something that goes out to a client, that is the draft, sent once you approve.',
    'Une tâche minuscule n’a pas de pull request : revoyez le résultat lié dans le commentaire qui dit ce qui a été fait. Pour ce qui part chez un client, c’est le brouillon, envoyé une fois que vous l’approuvez.',
  ],
  mergeDue: [
    (to: string): string =>
      to === 'production'
        ? 'Approved. Done once its pull request is merged to Production.'
        : 'Approved. Its pull request merges to main next.',
    (to: string): string =>
      to === 'production'
        ? 'Approuvée. Terminée une fois sa pull request fusionnée en production.'
        : 'Approuvée. Sa pull request est ensuite fusionnée dans main.',
  ],
  notReviewed: ['Couldn’t save the review. Try again.', 'Impossible d’enregistrer la revue. Réessayez.'],

  /* A project's site, launched or not (#186). */
  launched: ['The site is launched', 'Le site est lancé'],
  notLaunched: ['Couldn’t save whether the site is launched. Try again.', 'Impossible d’enregistrer si le site est lancé. Réessayez.'],
  launchedTip: [
    'Launched, a task’s pull request stays open through Client Review, and the PM agent merges it to Production once it is approved. Not launched, it merges to main as soon as you approve it.',
    'Lancé, la pull request d’une tâche reste ouverte pendant la revue client, et l’agent PM la fusionne en production une fois approuvée. Non lancé, elle est fusionnée dans main dès votre approbation.',
  ],
})

/** An issue's stage as a person reads it. */
export const ISSUE_STAGE_SAID: Record<string, string> = {
  to_spec: WORK_MODEL.to_spec,
  to_build: WORK_MODEL.to_build,
  building: WORK_MODEL.building,
  built: WORK_MODEL.built,
}

/** A size as a person reads it. */
export const SIZE_SAID: Record<string, string> = {
  large: WORK_MODEL.large,
  medium: WORK_MODEL.medium,
  small: WORK_MODEL.small,
  tiny: WORK_MODEL.tiny,
}

/** Largest first, the order a size is picked from. */
export const SIZES = ['large', 'medium', 'small', 'tiny'] as const
