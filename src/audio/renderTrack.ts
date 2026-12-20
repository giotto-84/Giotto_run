import { Mp3Encoder } from '@breezystack/lamejs';
import type { Step } from '../types';
import { audioEvents, clipsNeeded, type Beep } from '../logic/audioScript';
import { DEFAULT_VOICE, voiceOf, voiceUrl } from '../logic/voices';

/** Frequenza della traccia: bassa per tenere il file piccolo, più che sufficiente per voce e bip. */
export const SR = 22050;
const KBPS = 32;
const GAP = 0.05; // pausa tra i pezzi di una frase (secondi)

type Clips = Map<string, Float32Array>;

/** Scarica un file della voce; se manca (per esempio offline e voce non ancora salvata) usa la voce predefinita. */
async function fetchClip(key: string, baseUrl: string, voiceId: string): Promise<ArrayBuffer> {
  const tryFetch = async (id: string) => {
    try {
      const res = await fetch(voiceUrl(baseUrl, id, key));
      return res.ok ? await res.arrayBuffer() : null;
    } catch {
      return null;
    }
  };
  const buf = (await tryFetch(voiceId)) ?? (voiceId !== DEFAULT_VOICE ? await tryFetch(DEFAULT_VOICE) : null);
  if (!buf) throw new Error(`Manca la registrazione «${key}».`);
  return buf;
}

/** Scarica e decodifica i file della voce (già alla frequenza della traccia). */
export async function loadClips(keys: string[], baseUrl: string, voiceId: string = DEFAULT_VOICE): Promise<Clips> {
  const out: Clips = new Map();
  await Promise.all(
    keys.map(async (k) => {
      const buf = await fetchClip(k, baseUrl, voiceId);
      const ctx = new OfflineAudioContext(1, SR, SR);
      const audio = await ctx.decodeAudioData(buf);
      out.set(k, audio.getChannelData(0).slice());
    }),
  );
  return out;
}

function tone(freq: number, sec: number, vol = 0.35): Float32Array {
  const n = Math.round(sec * SR);
  const a = new Float32Array(n);
  const attack = Math.round(0.005 * SR);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / attack) * Math.exp((-3 * i) / n);
    a[i] = Math.sin((2 * Math.PI * freq * i) / SR) * vol * env;
  }
  return a;
}

function beepSamples(b: Beep): { at: number; data: Float32Array }[] {
  if (b === 'tick') return [{ at: 0, data: tone(660, 0.12) }];
  if (b === 'start') return [{ at: 0, data: tone(990, 0.28) }];
  return [
    { at: 0, data: tone(990, 0.2) },
    { at: 0.25, data: tone(1320, 0.4) },
  ];
}

interface Source {
  start: number; // campione di inizio
  data: Float32Array;
}

/**
 * Dispone voce e bip nel tempo. Se due frasi si sovrappongono la seconda aspetta la fine della prima;
 * gli avvisi secondari ("sei a metà", "dieci secondi"…) si saltano se arriverebbero troppo in ritardo.
 */
export interface TrackOptions {
  voice?: boolean;
  beeps?: boolean;
  /** Quale voce usare (id in src/logic/voices.ts). */
  voiceId?: string;
}

export function layout(steps: Step[], clips: Clips, opts: TrackOptions = {}): { sources: Source[]; totalSamples: number } {
  const sources: Source[] = [];
  let speechEnd = 0; // secondi
  for (const ev of audioEvents(steps, opts)) {
    if (ev.beep) {
      for (const b of beepSamples(ev.beep)) sources.push({ start: Math.round((ev.t + b.at) * SR), data: b.data });
      continue;
    }
    const parts = (ev.clips ?? []).map((k) => clips.get(k)).filter((x): x is Float32Array => !!x);
    if (!parts.length) continue;
    const len = parts.reduce((a, p) => a + p.length / SR + GAP, 0);
    let at = ev.t;
    if (at < speechEnd) {
      if (ev.optional && speechEnd - at > 1.5) continue;
      at = speechEnd + GAP;
    }
    let cursor = at;
    for (const p of parts) {
      sources.push({ start: Math.round(cursor * SR), data: p });
      cursor += p.length / SR + GAP;
    }
    speechEnd = at + len;
  }
  const total = steps.reduce((a, s) => a + s.sec, 0);
  const lastEnd = sources.reduce((m, s) => Math.max(m, s.start + s.data.length), 0);
  return { sources: sources.sort((a, b) => a.start - b.start), totalSamples: Math.max(lastEnd, Math.round(total * SR)) + SR };
}

/** Crea la traccia MP3 completa. `onProgress` riceve un valore da 0 a 1. */
export async function renderTrack(steps: Step[], baseUrl: string, onProgress?: (f: number) => void, opts: TrackOptions = {}): Promise<Blob> {
  const clips = await loadClips(clipsNeeded(steps, opts), baseUrl, voiceOf(opts.voiceId).id);
  const { sources, totalSamples } = layout(steps, clips, opts);
  const enc = new Mp3Encoder(1, SR, KBPS);
  const parts: BlobPart[] = [];
  const CHUNK = 1152 * 40;
  const mix = new Float32Array(CHUNK);
  const pcm = new Int16Array(CHUNK);
  let first = 0; // prima sorgente ancora attiva
  for (let pos = 0; pos < totalSamples; pos += CHUNK) {
    const n = Math.min(CHUNK, totalSamples - pos);
    mix.fill(0);
    while (first < sources.length && sources[first].start + sources[first].data.length <= pos) first++;
    for (let i = first; i < sources.length && sources[i].start < pos + n; i++) {
      const s = sources[i];
      const from = Math.max(0, pos - s.start);
      const to = Math.min(s.data.length, pos + n - s.start);
      for (let k = from; k < to; k++) mix[s.start + k - pos] += s.data[k];
    }
    for (let k = 0; k < n; k++) {
      const v = Math.max(-1, Math.min(1, mix[k]));
      pcm[k] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    const out = enc.encodeBuffer(n === CHUNK ? pcm : pcm.subarray(0, n));
    if (out.length) parts.push(new Uint8Array(out.buffer, out.byteOffset, out.length).slice());
    if ((pos / CHUNK) % 20 === 0) {
      onProgress?.(pos / totalSamples);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const tail = enc.flush();
  if (tail.length) parts.push(new Uint8Array(tail.buffer, tail.byteOffset, tail.length).slice());
  onProgress?.(1);
  return new Blob(parts, { type: 'audio/mpeg' });
}
