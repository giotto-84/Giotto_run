import type { Step } from '../types';
import { cueSchedule } from './timeline';

/*
 * "Allenamento audio": l'intero allenamento diventa una traccia unica con voce e bip
 * già ai secondi giusti, che il telefono riproduce come musica anche a schermo spento.
 * Qui c'è solo la parte "di testo": quali frasi dire e quando. Le frasi sono composte
 * da piccoli file audio registrati in anticipo (public/voice/<voce>/<chiave>.mp3).
 */

const UNITS = ['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci', 'undici', 'dodici', 'tredici', 'quattordici', 'quindici', 'sedici', 'diciassette', 'diciotto', 'diciannove'];
const TENS = ['', '', 'venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta'];

/** Numeri in lettere da 0 a 199 ("ventuno", "trentotto", "centoventi"). */
export function numberIt(n: number): string {
  if (n < 20) return UNITS[n];
  if (n < 100) {
    const d = Math.floor(n / 10);
    const u = n % 10;
    let tens = TENS[d];
    if (u === 1 || u === 8) tens = tens.slice(0, -1); // ventuno, ventotto
    return u ? tens + UNITS[u] : tens;
  }
  if (n < 200) return 'cento' + (n > 100 ? numberIt(n - 100) : '');
  return String(n);
}

export const MAX_MINUTES = 180;
export const SECOND_STEPS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

/** Testo di ogni file audio (chiave → frase). Serve allo script che genera le registrazioni. */
export function voiceVocabulary(): Record<string, string> {
  const v: Record<string, string> = {
    si_parte: 'Si parte!',
    riscaldamento: 'Riscaldamento',
    cammina: 'Cammina',
    corri_piano: 'Corri piano',
    vai_veloce: 'Vai veloce',
    recupera: 'Recupera',
    andature: 'Andature',
    allungo: 'Allungo',
    defaticamento: 'Defaticamento',
    inizia_test: 'Inizia il test',
    via_gara: 'Via! È la tua gara',
    per: 'per',
    e: 'e',
    meta: 'Sei a metà',
    ancora_30: 'Ancora trenta secondi',
    dieci: 'Dieci secondi',
    cinque: 'Cinque secondi',
    fine: 'Allenamento completato. Bravissimo!',
  };
  for (let m = 1; m <= MAX_MINUTES; m++) v[`min_${m}`] = m === 1 ? 'un minuto' : `${numberIt(m)} minuti`;
  for (const s of SECOND_STEPS) v[`sec_${s}`] = `${numberIt(s)} secondi`;
  return v;
}

const VERB_CLIP: Record<Step['kind'], string> = {
  riscaldamento: 'riscaldamento',
  cammino: 'cammina',
  corsa: 'corri_piano',
  veloce: 'vai_veloce',
  recupero: 'recupera',
  andature: 'andature',
  allunghi: 'allungo',
  defaticamento: 'defaticamento',
  test: 'inizia_test',
  gara: 'via_gara',
};

/** "tre minuti e trenta secondi" → ['min_3', 'e', 'sec_30'] (secondi arrotondati a 5). */
export function durationClips(sec: number): string[] {
  let m = Math.floor(sec / 60);
  let s = Math.round((sec - m * 60) / 5) * 5;
  if (s === 60) {
    m += 1;
    s = 0;
  }
  m = Math.min(m, MAX_MINUTES);
  if (m && s) return [`min_${m}`, 'e', `sec_${s}`];
  if (m) return [`min_${m}`];
  return [`sec_${Math.max(5, s)}`];
}

/** Frase all'inizio di uno step, es. ['corri_piano', 'per', 'min_3']. */
export function stepClips(st: Step): string[] {
  if (st.kind === 'gara' || st.kind === 'test') return [VERB_CLIP[st.kind]];
  return [VERB_CLIP[st.kind], 'per', ...durationClips(st.sec)];
}

export type Beep = 'tick' | 'start' | 'end';

export interface AudioEvent {
  t: number; // secondi dall'inizio
  /** Frase da dire (sequenza di file) oppure bip. */
  clips?: string[];
  beep?: Beep;
  /** Le frasi meno importanti si possono saltare se si sovrappongono ad altre. */
  optional?: boolean;
}

/** Tutto quello che si sente nella traccia, in ordine di tempo. Stesse regole dell'allenamento guidato. */
export function audioEvents(steps: Step[], opts: { voice?: boolean; beeps?: boolean } = {}): AudioEvent[] {
  if (!steps.length) return [];
  const voice = opts.voice ?? true;
  const beeps = opts.beeps ?? true;
  const ev: AudioEvent[] = [
    { t: 0, beep: 'start' },
    { t: 0.4, clips: ['si_parte', ...stepClips(steps[0])] },
  ];
  for (const { t, cue } of cueSchedule(steps)) {
    switch (cue.type) {
      case 'start':
        ev.push({ t, beep: 'start' }, { t: t + 0.4, clips: stepClips(steps[cue.index]) });
        break;
      case 'half':
        ev.push({ t, clips: ['meta'], optional: true });
        break;
      case 'last30':
        ev.push({ t, clips: ['ancora_30'], optional: true });
        break;
      case 'last10':
        ev.push({ t, clips: ['dieci'], optional: true });
        break;
      case 'last5':
        ev.push({ t, clips: ['cinque'], optional: true });
        break;
      case 'count':
        ev.push({ t, beep: 'tick' });
        break;
      case 'end':
        ev.push({ t, beep: 'end' }, { t: t + 0.8, clips: ['fine'] });
        break;
    }
  }
  return ev.filter((e) => (e.beep ? beeps : voice)).sort((a, b) => a.t - b.t);
}

/** Tutti i file audio che servono per una seduta (da scaricare prima di preparare la traccia). */
export function clipsNeeded(steps: Step[], opts: { voice?: boolean; beeps?: boolean } = {}): string[] {
  return [...new Set(audioEvents(steps, opts).flatMap((e) => e.clips ?? []))];
}
