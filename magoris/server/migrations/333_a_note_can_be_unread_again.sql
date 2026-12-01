/*
 * A note can be marked unread again — `docs/specs/inbox.md`, "Unread
 * again".
 *
 * Opening the panel reads everything in it, so a note put back to unread
 * by hand would be read again the next time the bell was pressed, and
 * the one thing somebody asked to keep would be gone the moment they
 * looked. `kept_unread` says it was put back: the panel's opening passes
 * over it, and only opening the note itself, or Mark all as read, reads
 * it. Nothing else changes about a note; the policies already let a
 * person update only their own.
 */
alter table notification add column kept_unread boolean not null default false;
