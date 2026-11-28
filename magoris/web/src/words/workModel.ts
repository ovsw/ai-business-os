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
  large: ['Large', 'Grande'],
  medium: ['Medium', 'Moyenne'],
  small: ['Small', 'Petite'],
  tiny: ['Tiny', 'Minuscule'],

  /* A request in Triage. */
  triageHead: ['A request in Triage', 'Une demande au triage'],
  triageWaits: [
    'Accept it with a size, split it into several tasks, or reject it.',
    'Acceptez-la avec une taille, découpez-la en plusieurs tâches ou rejetez-la.',
  ],
  accept: ['Accept', 'Accepter'],
  acceptAs: [(size: string) => `Accept as ${size}`, (size: string) => `Accepter comme ${size}`],
  reject: ['Reject', 'Rejeter'],
  rejectWhy: ['Why it’s rejected', 'Pourquoi elle est rejetée'],
  split: ['Split', 'Découper'],
  splitHint: [
    'This request becomes one task in Planning, with the tasks below beside it.',
    'Cette demande devient une tâche en planification, avec les tâches ci-dessous à côté.',
  ],
  splitTitle: ['Title of a task', 'Titre d’une tâche'],
  splitAdd: ['Add a task', 'Ajouter une tâche'],
  splitGo: ['Split into tasks', 'Découper en tâches'],
  pickSize: ['Pick a size first.', 'Choisissez d’abord une taille.'],

  /* A task after Triage. */
  cancel: ['Cancel task', 'Annuler la tâche'],
  cancelWhy: ['Why it’s canceled', 'Pourquoi elle est annulée'],
  cancelGo: ['Cancel it', 'L’annuler'],
  rejectedBecause: [(why: string) => `Rejected: ${why}`, (why: string) => `Rejetée : ${why}`],
  canceledBecause: [(why: string) => `Canceled: ${why}`, (why: string) => `Annulée : ${why}`],
  notMoved: ['Couldn’t move the task. Try again.', 'Impossible de déplacer la tâche. Réessayez.'],
})

/** A size as a person reads it. */
export const SIZE_SAID: Record<string, string> = {
  large: WORK_MODEL.large,
  medium: WORK_MODEL.medium,
  small: WORK_MODEL.small,
  tiny: WORK_MODEL.tiny,
}

/** Largest first, the order a size is picked from. */
export const SIZES = ['large', 'medium', 'small', 'tiny'] as const
