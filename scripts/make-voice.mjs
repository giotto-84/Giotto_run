// Genera le registrazioni della voce (public/voice/<chiave>.mp3) per l'allenamento audio.
// Uso: node scripts/make-voice.mjs [--piper /percorso/modello.onnx]
// Senza --piper usa espeak-ng (voce sintetica di riserva). Servono ffmpeg e il motore scelto.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const piperModel = args.includes('--piper') ? args[args.indexOf('--piper') + 1] : undefined;

// carica il vocabolario dal codice dell'app (TypeScript) tramite Vite
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { voiceVocabulary } = await server.ssrLoadModule('/src/logic/audioScript.ts');
await server.close();
const vocab = voiceVocabulary();

const OUT = 'public/voice';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const tmp = join(tmpdir(), 'giotto-voice');
mkdirSync(tmp, { recursive: true });

let i = 0;
for (const [key, text] of Object.entries(vocab)) {
  const wav = join(tmp, `${key}.wav`);
  if (piperModel) {
    execFileSync('piper', ['--model', piperModel, '--output_file', wav, '--length_scale', '0.95'], { input: text });
  } else {
    execFileSync('espeak-ng', ['-v', 'it', '-s', '165', '-w', wav, text]);
  }
  // taglia i silenzi iniziali/finali, normalizza il volume, mono 22050 Hz, MP3 piccolo
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', wav,
    '-af', 'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,loudnorm=I=-16:TP=-1.5',
    '-ac', '1', '-ar', '22050', '-b:a', '48k', join(OUT, `${key}.mp3`),
  ]);
  i++;
}
// accanto alle registrazioni: con che voce sono fatte e la sua licenza (MODEL_CARD della voce Piper)
let info = `Registrazioni generate con ${piperModel ? 'Piper (' + piperModel.split('/').pop() + ')' : 'espeak-ng'} da scripts/make-voice.mjs.\n`;
const card = piperModel && join(dirname(piperModel), 'MODEL_CARD');
if (card && existsSync(card)) info += `\nVoce: https://huggingface.co/rhasspy/piper-voices\n\n${readFileSync(card, 'utf8')}`;
writeFileSync(join(OUT, 'README.txt'), info);
console.log(`${i} registrazioni create in ${OUT}`);
