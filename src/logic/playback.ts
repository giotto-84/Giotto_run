import { acceptFix, haversine, type TrackPoint } from './geo';

/** Orologio dell'allenamento. `offset` = secondi saltati in avanti con "salta al passo successivo". */
export interface Clock {
  startedAt: number;
  pausedTotal: number;
  pauseStart?: number;
  offset: number;
}

/** Secondi di allenamento secondo l'orologio (pause escluse, tratti saltati inclusi). */
export function clockElapsed(c: Clock, now: number): number {
  return ((c.pauseStart ?? now) - c.startedAt - c.pausedTotal) / 1000 + c.offset;
}

/**
 * Secondi di allenamento nell'allenamento audio: comanda la posizione della traccia.
 * In gara, se la traccia (lunga quanto il tempo stimato) finisce prima del traguardo, il tempo continua.
 */
export function audioElapsed(a: { position: number; ended: boolean }, total: number, race: boolean, c: Clock | null, now: number): number {
  if (race && a.ended && c) return Math.max(total, clockElapsed(c, now));
  return Math.min(a.position, total);
}

/** Tempo davvero corso: i tratti saltati non contano. */
export function ranSeconds(elapsed: number, c: Clock | null): number {
  return Math.max(0, elapsed - (c?.offset ?? 0));
}

/** Allenamento audio salvato, per riprenderlo se il telefono chiude l'app. */
export interface SavedAudio {
  clock: Clock;
  position: number;
  total: number;
  savedAt: number;
  testMark?: number;
}

const RESUME_WINDOW_MS = 3 * 3600 * 1000;

/** Legge il salvataggio; null se manca, è rovinato, è vecchio o i tempi della seduta sono cambiati. */
export function readSavedAudio(raw: string | null, total: number, now: number): SavedAudio | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as SavedAudio;
    if (!s.clock || !(s.position >= 5) || s.position >= total || Math.abs(s.total - total) > 0.5) return null;
    if (now - s.savedAt > RESUME_WINDOW_MS) return null;
    return s;
  } catch {
    return null;
  }
}

/** Punto GPS accettato: a che secondo dell'allenamento e quanti metri dal precedente. */
export interface Fix {
  point: TrackPoint;
  at: number;
  step: number;
}

/** Aggiunge un punto GPS. Dopo una pausa (`fresh`) si riparte da lì, senza contare lo spostamento fatto in pausa. */
export function addFix(fixes: Fix[], point: TrackPoint, accuracy: number, at: number, fresh: boolean): boolean {
  const prev = fresh ? undefined : fixes[fixes.length - 1]?.point;
  if (!acceptFix(prev, point, accuracy)) return false;
  fixes.push({ point, at, step: prev ? haversine(prev[0], prev[1], point[0], point[1]) : 0 });
  return true;
}

/** Metri percorsi, volendo solo tra due secondi dell'allenamento. */
export function fixDistance(fixes: Fix[], from = -Infinity, to = Infinity): number {
  return fixes.reduce((a, f) => (f.at > from && f.at <= to ? a + f.step : a), 0);
}
