/*
 * Le voci dell'allenamento audio. Ogni voce è una cartella public/voice/<id>/ con un file per frase
 * (elenco in voiceVocabulary()), generata con scripts/make-voice.mjs a partire da una voce Piper.
 * La prima è quella predefinita: viene salvata nel telefono insieme all'app, le altre quando si scelgono.
 */

export interface VoiceInfo {
  id: string;
  name: string;
  /** Descrizione breve mostrata nel Profilo. */
  desc: string;
  /** Riconoscimento richiesto dalla licenza della voce. */
  credit: string;
  /** Note di licenza da tenere accanto alle registrazioni (le scrive scripts/make-voice.mjs nel README.txt). */
  notice?: string;
}

export const VOICES: VoiceInfo[] = [
  {
    id: 'paola',
    name: 'Paola',
    desc: 'Femminile, calma',
    credit: 'Voce Piper “paola” (dati CC0).',
  },
  {
    id: 'serena',
    name: 'Serena',
    desc: 'Femminile, alta qualità',
    credit: 'Voce Piper “serena”, dati “serena-synthetic-it-27h” di Committa (CC BY 4.0).',
    notice:
      'Dati di addestramento: https://huggingface.co/datasets/committa/serena-synthetic-it-27h (CC BY 4.0, di Committa; ' +
      'registrazioni sintetiche generate con Qwen3-TTS, frasi in gran parte da Tatoeba, CC BY 2.0 FR).',
  },
  {
    id: 'riccardo',
    name: 'Riccardo',
    desc: 'Maschile, qualità più bassa',
    credit: 'Voce Piper “riccardo”, dati M-AILABS Speech Dataset © 2017-2019 M-AILABS, © 2020 I. Celeste Aurora Solak.',
    notice: [
      'Dati di addestramento: The M-AILABS Speech Dataset (registrazioni LibriVox, pubblico dominio).',
      '',
      'Copyright (c) 2017-2019 by the original creators @ M-AILABS',
      'Copyright (c) 2020 I. Celeste Aurora Solak (github.com/i-celeste-aurora)',
      'Redistribution and use in any form, including any commercial use, with or without modification are permitted provided that the following conditions are met:',
      '- Redistributions of source data must retain the above copyright notice, this list of conditions and the following disclaimer.',
      '- Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this downloaded data, source-code or binary-code without specific prior written permission.',
      'THIS DATA IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES ARE DISCLAIMED.',
    ].join('\n'),
  },
];

export const DEFAULT_VOICE = VOICES[0].id;

/** La voce scelta, o quella predefinita se manca o non esiste più. */
export function voiceOf(id: string | undefined): VoiceInfo {
  return VOICES.find((v) => v.id === id) ?? VOICES[0];
}

/** Indirizzo del file di una frase per una voce. */
export function voiceUrl(baseUrl: string, voiceId: string, key: string): string {
  return `${baseUrl}voice/${voiceId}/${key}.mp3`;
}
