import { one, say } from '../data/words.js'

/** The windows a task, a project and an announcement are made in — `ui/New.tsx`. */
export const NEW = say({
  projectName: ['Project name', 'Nom du projet'],
  waitingForUpload: ['Waiting for the upload to finish…', 'En attente de la fin de l’import…'],
  toCreate: ['⌘↵ to create', '⌘↵ pour créer'],
  /** What the pickers call the task: "Assignee of the new task". */
  theNewTask: ['the new task', 'la nouvelle tâche'],
  taskTitle: ['Task title', 'Titre de la tâche'],
  /* The head of the window when the task is made to block another. */
  newBlockerFor: [(handle: string) => `New blocker for ${handle}`, (handle: string) => `Nouvelle tâche bloquante pour ${handle}`],
  noList: ['No list', 'Sans liste'],
  /* Its status in a project working by stages, which is not picked. */
  arrivesInTriage: ['Every new task arrives here', 'Chaque nouvelle tâche arrive ici'],
  noOne: ['No one', 'Personne'],
  labels: [(n: number) => (n === 1 ? `${n} label` : `${n} labels`), (n: number) => (one(n) ? `${n} étiquette` : `${n} étiquettes`)],
  dueOfNewTask: ['Due date of the new task', 'Échéance de la nouvelle tâche'],
  /* The tasks the new one waits on, picked as it is made. */
  blockedBy: ['Blocked by', 'Bloquée par'],
  blockersOf: [(said: string) => `Tasks ${said} waits on`, (said: string) => `Tâches attendues par ${said}`],
  blockers: [
    (n: number) => (n === 1 ? `${n} blocker` : `${n} blockers`),
    (n: number) => (one(n) ? `${n} tâche bloquante` : `${n} tâches bloquantes`),
  ],
  findBlockerExample: ['e.g. Logo files', 'ex. Fichiers du logo'],
  postTitle: ['Announcement title', 'Titre de l’annonce'],
  writePost: ['Write your announcement…', 'Rédigez votre annonce…'],
  /* The switch beside Create that keeps the window open for the next
     task — Linear's words for it. */
  createMore: ['Create more', 'Créer d’autres'],
  taskCreated: ['Task created', 'Tâche créée'],
  /* Create pressed and no answer came: the window keeps what was written. */
  couldNotCreate: ['Couldn’t create it. Try again.', 'Impossible de créer. Réessayez.'],
  openIt: ['Open', 'Ouvrir'],
})
