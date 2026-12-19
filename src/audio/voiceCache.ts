import { voiceVocabulary } from '../logic/audioScript';
import { voiceUrl } from '../logic/voices';

/**
 * Scarica tutte le frasi di una voce: il service worker le salva (cache "voci"),
 * così l'allenamento audio funziona anche senza rete. `onProgress` riceve un valore da 0 a 1.
 */
export async function downloadVoice(baseUrl: string, voiceId: string, onProgress?: (f: number) => void): Promise<void> {
  const keys = Object.keys(voiceVocabulary());
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < keys.length) {
      const k = keys[next++];
      const res = await fetch(voiceUrl(baseUrl, voiceId, k));
      if (!res.ok) throw new Error(`Manca la registrazione «${k}».`);
      await res.arrayBuffer();
      onProgress?.(++done / keys.length);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}
