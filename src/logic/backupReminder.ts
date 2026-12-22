import type { Run } from '../types';

export const BACKUP_DAYS = 14;
export const SNOOZE_DAYS = 7;
const DAY = 86_400_000;

/**
 * Serve ricordare il backup? Sì se ci sono corse non ancora salvate e la più vecchia di queste
 * (o l'ultimo backup) risale a più di 2 settimane fa. "Più tardi" lo rimanda di una settimana.
 */
export function backupDue(runs: Run[], s: { lastBackupAt?: string; backupSnoozedUntil?: string }, now: Date): { unsaved: number; days?: number } | null {
  if (s.backupSnoozedUntil && now < new Date(s.backupSnoozedUntil)) return null;
  const last = s.lastBackupAt ? new Date(s.lastBackupAt).getTime() : undefined;
  const unsaved = runs.map((r) => new Date(r.date).getTime()).filter((d) => last === undefined || d > last);
  if (!unsaved.length) return null;
  const since = last ?? Math.min(...unsaved);
  const days = Math.floor((now.getTime() - since) / DAY);
  if (days < BACKUP_DAYS) return null;
  return { unsaved: unsaved.length, ...(last !== undefined ? { days } : {}) };
}

export function snoozeUntil(now: Date): string {
  return new Date(now.getTime() + SNOOZE_DAYS * DAY).toISOString();
}
