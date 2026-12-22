import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getSettings } from '../db/db';
import { findSession } from '../db/actions';
import { cuesBetween, cueText, positionAt, speechFor, stepStart, stepVerb } from '../logic/timeline';
import { formatDuration, formatPace, humanDuration, kmh } from '../logic/paces';
import { thinTrack, type TrackPoint } from '../logic/geo';
import { addFix, audioElapsed, clockElapsed, fixDistance, ranSeconds, readSavedAudio, type Clock, type Fix, type SavedAudio } from '../logic/playback';
import { totalSec } from '../logic/generator';
import { beep, canVibrate, keepAwake, releaseAwake, safeStorage, speak, unlockAudio, vibrate } from '../device';
import { Icon } from '../components/ui';
import { TrackOval } from '../components/TrackOval';
import { renderTrack } from '../audio/renderTrack';
import { voiceOf, voiceUrl } from '../logic/voices';
import type { Session, Settings, Step } from '../types';

export interface RunDraft {
  sessionId?: string;
  startedAt: string;
  durationSec: number;
  distanceKm?: number;
  track?: TrackPoint[];
  /** Risultato del test: minuti (continuo) o metri (cooper). */
  testValue?: number;
}

export const DRAFT_KEY = 'giotto-run-draft';

type Phase = 'pronto' | 'corsa' | 'pausa';

export function Player() {
  const { id = 'libera' } = useParams();
  const nav = useNavigate();
  const free = id === 'libera';
  const found = useLiveQuery(() => (free ? Promise.resolve(null) : findSession(id)), [id]);
  const profile = useLiveQuery(() => db.profile.get('me'), []);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [phase, setPhase] = useState<Phase>('pronto');
  const [useGps, setUseGps] = useState(false);
  // allenamento audio: traccia unica con voce e bip, suona anche a schermo spento
  const [audioPref, setAudioMode] = useState(false);
  const audioMode = audioPref && !free; // la corsa libera non ha una traccia
  const [saved, setSaved] = useState<SavedAudio | null>(null);
  const [audioProgress, setAudioProgress] = useState<number | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioEl = useRef<HTMLAudioElement | null>(null);
  const audioUrl = useRef<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'off' | 'cerco' | 'ok' | 'errore'>('off');
  const [awake, setAwake] = useState<boolean | null>(null);
  const [, force] = useState(0);
  const clock = useRef<Clock | null>(null);
  const lastElapsed = useRef(0);
  const fixes = useRef<Fix[]>([]);
  /** Il prossimo punto GPS riparte da zero (dopo una pausa). */
  const freshFix = useRef(true);
  /** Allenamento ripreso dopo la chiusura dell'app: il GPS ha perso la prima parte. */
  const gpsPartial = useRef(false);
  /** Tempo corso al traguardo, quando si tocca "Ho tagliato il traguardo!". */
  const raceDone = useRef<number | undefined>(undefined);
  const finished = useRef(false);
  const savedAtRef = useRef(0);
  const watchId = useRef<number | null>(null);
  const testMark = useRef<number | undefined>(undefined);

  useEffect(() => {
    getSettings().then((s) => {
      setSettings(s);
      setUseGps(s.gpsDefault);
      setAudioMode(s.audioMode ?? true);
    });
  }, []);

  const session: Session | undefined = found ? found.session : undefined;
  const steps: Step[] = session?.steps ?? [];
  const total = totalSec(steps);
  const isRace = steps[steps.length - 1]?.kind === 'gara';
  const audioKey = `giotto-run-audio-${id}`;

  const elapsedNow = useCallback((): number => {
    const a = audioEl.current;
    const c = clock.current;
    if (a && audioMode) return audioElapsed({ position: a.currentTime, ended: a.ended }, total, isRace, c, Date.now());
    return c ? clockElapsed(c, Date.now()) : 0;
  }, [audioMode, total, isRace]);

  /** Salva a che punto è l'allenamento audio (al massimo ogni 2 secondi), per riprenderlo se l'app viene chiusa. */
  const persistAudio = (force = false) => {
    const a = audioEl.current;
    if (!a || !clock.current || finished.current) return;
    const now = Date.now();
    if (!force && now - savedAtRef.current < 2000) return;
    savedAtRef.current = now;
    const s: SavedAudio = { clock: clock.current, position: a.currentTime, total, savedAt: now, testMark: testMark.current };
    safeStorage().set(audioKey, JSON.stringify(s));
  };

  useEffect(() => {
    if (audioMode && total) setSaved(readSavedAudio(safeStorage().get(audioKey), total, Date.now()));
  }, [audioMode, total, audioKey]);

  // prepara la traccia appena si sceglie l'allenamento audio
  useEffect(() => {
    if (!audioMode || free || !steps.length || audioEl.current || !settings) return;
    let cancelled = false;
    setAudioError(null);
    setAudioProgress(0);
    renderTrack(steps, import.meta.env.BASE_URL, (f) => !cancelled && setAudioProgress(f), { voice: settings.voice, beeps: settings.beeps, voiceId: settings.voiceId })
      .then((blob) => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        audioUrl.current = url;
        const a = new Audio(url);
        a.preload = 'auto';
        // valgono anche per i comandi della schermata di blocco e per le interruzioni (es. una telefonata)
        a.addEventListener('pause', () => {
          if (a.ended) return;
          if (clock.current && clock.current.pauseStart === undefined) clock.current.pauseStart = Date.now();
          persistAudio(true);
          setPhase((p) => (p === 'corsa' ? 'pausa' : p));
        });
        a.addEventListener('play', () => {
          const c = clock.current;
          if (c?.pauseStart !== undefined) {
            c.pausedTotal += Date.now() - c.pauseStart;
            c.pauseStart = undefined;
          }
          freshFix.current = true;
          setPhase((p) => (p === 'pausa' ? 'corsa' : p));
        });
        a.addEventListener('timeupdate', () => persistAudio());
        audioEl.current = a;
        setAudioProgress(1);
      })
      .catch((e: Error) => {
        if (cancelled) return;
        setAudioError(e.message || 'Non sono riuscito a preparare l’audio.');
        setAudioProgress(null);
        setAudioMode(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioMode, free, session?.id, settings]);

  useEffect(
    () => () => {
      audioEl.current?.pause();
      if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    },
    [],
  );

  const notify = useCallback(
    (text: string | null, kind: 'start' | 'tick' | 'end' | 'info') => {
      if (!settings) return;
      if (settings.beeps) {
        if (kind === 'tick') beep(660, 120);
        else if (kind === 'start') beep(990, 280);
        else if (kind === 'end') {
          beep(990, 200);
          setTimeout(() => beep(1320, 400), 250);
        }
      }
      if (settings.vibration && canVibrate) vibrate(kind === 'tick' ? 80 : kind === 'start' ? [200, 100, 200] : kind === 'end' ? [400, 150, 400] : 0);
      if (settings.voice && text) speak(text);
    },
    [settings],
  );

  // ciclo del timer
  useEffect(() => {
    if (phase !== 'corsa') return;
    const timer = setInterval(() => {
      const e = elapsedNow();
      if (audioMode) {
        // gli avvisi sono già dentro la traccia audio
      } else if (!free) {
        for (const c of cuesBetween(steps, lastElapsed.current, e)) {
          const kind = c.type === 'count' ? 'tick' : c.type === 'start' ? 'start' : c.type === 'end' ? 'end' : 'info';
          notify(cueText(c, steps), kind);
        }
      } else {
        // corsa libera: un avviso ogni 5 minuti
        const a = Math.floor(lastElapsed.current / 300);
        const b = Math.floor(e / 300);
        if (b > a) notify(`${b * 5} minuti`, 'info');
      }
      lastElapsed.current = e;
      persist();
      force((x) => x + 1);
    }, 250);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, steps, free, notify, elapsedNow]);

  // schermo acceso: va richiesto di nuovo quando l'app torna in primo piano
  useEffect(() => {
    if (phase === 'pronto') return;
    const onVis = () => {
      if (document.visibilityState === 'visible') keepAwake().then(setAwake);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [phase]);

  useEffect(
    () => () => {
      if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current);
      void releaseAwake();
    },
    [],
  );

  const persist = () => {
    if (audioMode) return; // ci pensa persistAudio
    if (clock.current) safeStorage().set(`giotto-run-clock-${id}`, JSON.stringify(clock.current));
  };

  const startGps = () => {
    if (!navigator.geolocation) {
      setGpsStatus('errore');
      return;
    }
    setGpsStatus('cerco');
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsStatus('ok');
        if (clock.current?.pauseStart !== undefined) return;
        const p: TrackPoint = [pos.coords.latitude, pos.coords.longitude, pos.timestamp];
        if (addFix(fixes.current, p, pos.coords.accuracy, elapsedNow(), freshFix.current)) freshFix.current = false;
      },
      () => setGpsStatus('errore'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  };

  const start = async (from?: SavedAudio) => {
    if (audioMode && audioEl.current) {
      const a = audioEl.current;
      // in ripresa il tempo passato dalla chiusura dell'app vale come pausa
      clock.current = from ? { ...from.clock, pauseStart: from.clock.pauseStart ?? from.savedAt } : { startedAt: Date.now(), pausedTotal: 0, offset: 0 };
      testMark.current = from?.testMark;
      gpsPartial.current = !!from;
      try {
        if (from) a.currentTime = from.position;
        await a.play();
        // alcuni browser ignorano la posizione impostata prima di partire
        if (from && Math.abs(a.currentTime - from.position) > 2) a.currentTime = from.position;
      } catch {
        clock.current = null;
        setAudioError('Il telefono non ha fatto partire l’audio: riprova.');
        return;
      }
      setupMediaSession(a, session?.title ?? 'Allenamento');
      setPhase('corsa');
      setAwake(await keepAwake());
      if (useGps) startGps();
      return;
    }
    unlockAudio();
    const raw = safeStorage().get(`giotto-run-clock-${id}`);
    let resumed = false;
    if (raw) {
      const c = JSON.parse(raw) as Clock;
      // riprende solo se l'allenamento era iniziato da meno di 3 ore
      if (Date.now() - c.startedAt < 3 * 3600 * 1000 && confirm('Hai un allenamento in corso. Vuoi riprenderlo da dove eri?')) {
        clock.current = { ...c, pauseStart: undefined, pausedTotal: c.pausedTotal + (c.pauseStart ? Date.now() - c.pauseStart : 0) };
        resumed = true;
        gpsPartial.current = true;
      }
    }
    if (!clock.current) clock.current = { startedAt: Date.now(), pausedTotal: 0, offset: 0 };
    lastElapsed.current = elapsedNow();
    setPhase('corsa');
    setAwake(await keepAwake());
    if (useGps) startGps();
    if (settings?.voice) speak(resumed ? 'Si riparte!' : free ? 'Via! Buona corsa.' : `Si parte! ${speechFor(steps[0])}`);
    if (settings?.beeps) beep(990, 280);
  };

  const pause = () => {
    if (audioMode && audioEl.current) {
      audioEl.current.pause(); // il resto lo fa l'evento 'pause'
      setPhase('pausa');
      return;
    }
    if (!clock.current) return;
    clock.current.pauseStart = Date.now();
    persist();
    setPhase('pausa');
    if (settings?.voice) speak('Pausa');
  };
  const resume = () => {
    if (audioMode && audioEl.current) {
      void audioEl.current.play();
      setPhase('corsa');
      return;
    }
    unlockAudio();
    const c = clock.current;
    if (!c?.pauseStart) return;
    c.pausedTotal += Date.now() - c.pauseStart;
    c.pauseStart = undefined;
    freshFix.current = true;
    lastElapsed.current = elapsedNow();
    setPhase('corsa');
    if (settings?.voice) speak('Si riparte');
  };

  /** Salta alla fine dello step corrente. */
  const skip = () => {
    if (audioMode && audioEl.current && !free) {
      const now = elapsedNow();
      const pos = positionAt(steps, now);
      const kind = steps[pos.index]?.kind;
      if (kind === 'test') testMark.current = pos.stepElapsed;
      if (kind === 'gara') raceDone.current = ranSeconds(now, clock.current);
      const target = stepStart(steps, pos.index + 1) + 0.01;
      if (clock.current) clock.current.offset += target - now;
      audioEl.current.currentTime = target;
      persistAudio(true);
      force((x) => x + 1);
      return;
    }
    const c = clock.current;
    if (!c || free) return;
    const e = elapsedNow();
    const pos = positionAt(steps, e);
    if (steps[pos.index]?.kind === 'test') testMark.current = pos.stepElapsed;
    if (steps[pos.index]?.kind === 'gara') raceDone.current = ranSeconds(e, c);
    c.offset += pos.remaining + 0.01;
    lastElapsed.current = elapsedNow() - 0.02; // fa scattare l'avviso del nuovo step
    force((x) => x + 1);
  };

  const finish = async () => {
    const e = elapsedNow();
    const c = clock.current;
    const realSec = raceDone.current ?? ranSeconds(e, c);
    finished.current = true;
    audioEl.current?.pause();
    if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current);
    await releaseAwake();
    safeStorage().remove(`giotto-run-clock-${id}`);
    safeStorage().remove(audioKey);
    // dopo una ripresa il GPS ha solo una parte della corsa: meglio nessuna distanza che una sbagliata
    const gpsOk = fixes.current.length > 1 && !gpsPartial.current;
    const dist = gpsOk ? fixDistance(fixes.current) / 1000 : undefined;
    let testValue: number | undefined;
    const testIdx = steps.findIndex((s) => s.kind === 'test');
    if (testIdx >= 0) {
      const tStep = steps[testIdx];
      const ts = stepStart(steps, testIdx);
      const ran = testMark.current ?? Math.min(tStep.sec, Math.max(0, e - ts));
      if (tStep.sec >= 1500) testValue = Math.round(ran / 60); // test continuo: minuti
      else if (gpsOk && ran >= tStep.sec - 1) {
        // Cooper: metri percorsi nei 12 minuti (solo se il test è stato completato)
        const m = Math.round(fixDistance(fixes.current, ts, ts + tStep.sec) / 10) * 10;
        if (m > 0) testValue = m;
      }
    }
    const draft: RunDraft = {
      sessionId: session?.id,
      startedAt: new Date(c?.startedAt ?? Date.now()).toISOString(),
      durationSec: Math.round(realSec),
      distanceKm: dist ? Math.round(dist * 100) / 100 : undefined,
      track: gpsOk ? thinTrack(fixes.current.map((f) => f.point)) : undefined,
      testValue,
    };
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* ignora */
    }
    nav(`/registra?bozza=1${session ? `&seduta=${session.id}` : ''}`, { replace: true });
  };

  if (!free && found === undefined) return null;
  if (!free && !session) return <p>Seduta non trovata.</p>;
  if (!settings || !profile) return null;

  const treadmill = profile.surfaces.includes('tapis');

  if (phase === 'pronto') {
    return (
      <div className="player">
        <header className="topbar">
          <button className="back" onClick={() => nav(-1)} aria-label="Indietro">
            <Icon name="back" />
          </button>
          <h1 style={{ fontSize: 32 }}>{free ? 'Corsa libera' : session!.title}</h1>
        </header>
        {!free && <p style={{ fontWeight: 600, margin: 0 }}>{session!.summary}</p>}
        <div className="card stack tight">
          <label className="row spread" style={{ minHeight: 44 }}>
            <span>
              <strong>Usa il GPS</strong>
              <span className="small muted" style={{ display: 'block' }}>
                Per distanza e passo. Funziona solo con lo schermo acceso e l’app aperta.
              </span>
            </span>
            <input type="checkbox" checked={useGps} onChange={(e) => setUseGps(e.target.checked)} style={{ width: 28, height: 28 }} />
          </label>
          {useGps && (
            <div className="card warn small">
              Se blocchi il telefono o cambi app, il GPS si ferma (il tempo invece resta giusto). Per registrare a schermo spento usa un’app come Open GPX Tracker e poi importa il file GPX.
            </div>
          )}
          {!free && (
            <>
              <hr />
              <label className="row spread" style={{ minHeight: 44 }}>
                <span>
                  <strong>Allenamento audio</strong>
                  <span className="small muted" style={{ display: 'block' }}>
                    Voce e bip anche a schermo spento: puoi bloccare il telefono e metterlo in tasca.
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={audioMode}
                  onChange={(e) => {
                    setAudioMode(e.target.checked);
                    if (settings) void db.settings.put({ ...settings, audioMode: e.target.checked });
                  }}
                  style={{ width: 28, height: 28 }}
                />
              </label>
              {audioMode && audioProgress !== null && audioProgress < 1 && (
                <div className="small" role="status">
                  Preparo l’audio… {Math.round(audioProgress * 100)}%
                  <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-2)', marginTop: 4 }}>
                    <div style={{ width: `${Math.round(audioProgress * 100)}%`, height: '100%', borderRadius: 3, background: 'var(--track)' }} />
                  </div>
                </div>
              )}
              {audioMode && audioProgress === 1 && (
                <div className="card ok small">
                  Audio pronto. Alza il volume: funziona anche con il silenzioso.
                </div>
              )}
              {audioError && <div className="card danger small">{audioError}</div>}
            </>
          )}
          <hr />
          <div className="row spread">
            <span className="small">
              Avvisi: {[settings.voice && 'voce', settings.beeps && 'bip', settings.vibration && canVibrate && 'vibrazione'].filter(Boolean).join(', ') || 'nessuno'}
            </span>
            <button
              className="btn secondary small"
              onClick={() => {
                if (audioMode && !free) {
                  void new Audio(voiceUrl(import.meta.env.BASE_URL, voiceOf(settings.voiceId).id, 'si_parte')).play();
                  return;
                }
                unlockAudio();
                speak('Prova audio. Mi senti?');
                beep();
                vibrate(200);
              }}
            >
              <Icon name="sound" /> Prova
            </button>
          </div>
          {!canVibrate && <span className="tiny muted">Su iPhone la vibrazione non è disponibile per le web app: useremo voce e bip. Alza il volume e disattiva il silenzioso.</span>}
        </div>
        <div className="card flat small">
          <strong>Consiglio:</strong> scaldati con gli esercizi di riscaldamento prima di premere Via. {treadmill ? 'Sul tapis roulant imposta la pendenza all’1%.' : ''}
        </div>
        {saved && (
          <div className="card info small">
            <strong>Hai un allenamento in corso:</strong> si è interrotto a {formatDuration(saved.position)}. Puoi riprenderlo da lì.
          </div>
        )}
        <div className="controls" style={{ gridTemplateColumns: '1fr' }}>
          {saved && (
            <button className="btn secondary block" onClick={() => start()} disabled={audioProgress !== 1}>
              Ricomincia da capo
            </button>
          )}
          <button className="btn block" style={{ minHeight: 72, fontSize: 30 }} onClick={() => start(saved ?? undefined)} disabled={audioMode && audioProgress !== 1}>
            {audioMode && !free && audioProgress !== 1 ? (
              <>Preparo l’audio… {Math.round((audioProgress ?? 0) * 100)}%</>
            ) : (
              <>
                <Icon name="play" size={28} /> {saved ? 'Riprendi' : 'Via!'}
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  const e = elapsedNow();
  const pos = free ? null : positionAt(steps, Math.min(e, total));
  const step = pos ? steps[pos.index] : undefined;
  const next = pos ? steps[pos.index + 1] : undefined;
  const ended = pos?.done ?? false;
  const dist = fixDistance(fixes.current) / 1000;
  const recent = fixes.current.filter((f) => f.at >= e - 30);
  const recentM = fixDistance(recent.slice(1));
  const livePace = recent.length > 2 && recentM > 0 ? (recent[recent.length - 1].at - recent[0].at) / (recentM / 1000) : undefined;
  const phaseCls = !step ? 'run' : ['corsa', 'andature'].includes(step.kind) ? 'run' : ['veloce', 'allunghi', 'test', 'gara'].includes(step.kind) ? 'fast' : '';
  const openEnded = step?.kind === 'test' || step?.kind === 'gara';

  return (
    <div className="player" aria-live="off">
      <div className={`phase ${ended ? 'run' : phaseCls}`}>
        <div className="row spread tiny" style={{ fontWeight: 700, opacity: 0.9, textTransform: 'uppercase', letterSpacing: '.08em' }}>
          <span>{free ? 'Corsa libera' : ended ? 'Finito' : `Passo ${pos!.index + 1} di ${steps.length}`}</span>
          <span>{phase === 'pausa' ? 'In pausa' : ''}</span>
        </div>
        <div className="what">{free ? 'Corri' : ended ? (isRace && raceDone.current === undefined ? 'Forza!' : 'Completato!') : stepVerb(step!)}</div>
        <div style={{ fontWeight: 600 }}>{free ? 'Al tuo ritmo' : ended ? (isRace && raceDone.current === undefined ? 'Tempo stimato raggiunto: il cronometro continua. Salva al traguardo.' : 'Ottimo lavoro. Salva la corsa.') : step!.label}</div>
        {step?.pace && !ended && (
          <div className="small" style={{ fontWeight: 600 }}>
            {formatPace(step.pace[0])}–{formatPace(step.pace[1])} /km{treadmill ? ` · ${kmh(step.pace[1])}–${kmh(step.pace[0])} km/h` : ''}
          </div>
        )}
      </div>

      <div className="big" aria-label={free ? `Tempo ${formatDuration(e)}` : `Mancano ${formatDuration(pos!.remaining)}`}>
        {free ? formatDuration(e) : formatDuration(Math.ceil(pos!.remaining))}
      </div>

      {!free && (
        <>
          <TrackOval fraction={total ? Math.min(1, e / total) : 0} label={`Allenamento completato al ${Math.round((Math.min(1, e / total) || 0) * 100)}%`} />
          {next && !ended && (
            <div className="card flat small row spread">
              <span>
                Dopo: <strong>{stepVerb(next)}</strong>
              </span>
              <span className="num" style={{ fontSize: 18 }}>
                {humanDuration(next.sec)}
              </span>
            </div>
          )}
        </>
      )}

      <div className="metrics">
        <div className="metric">
          <b>{formatDuration(e)}</b>
          <span>tempo</span>
        </div>
        <div className="metric">
          <b>{useGps ? dist.toFixed(2).replace('.', ',') : '–'}</b>
          <span>km</span>
        </div>
        <div className="metric">
          <b>{useGps && livePace && livePace < 1200 ? formatPace(livePace) : '–'}</b>
          <span>passo</span>
        </div>
      </div>
      {useGps && (
        <div className="tiny muted center">
          GPS: {gpsStatus === 'ok' ? 'attivo' : gpsStatus === 'cerco' ? 'cerco il segnale…' : gpsStatus === 'errore' ? 'non disponibile (controlla i permessi di posizione)' : 'spento'}
          {awake === false && ' · tieni lo schermo acceso tu'}
        </div>
      )}

      {openEnded && !ended && (
        <button className="btn secondary block" onClick={skip}>
          {step!.kind === 'gara' ? 'Ho tagliato il traguardo!' : step!.sec >= 1500 ? 'Mi sono fermato qui' : 'Test finito'}
        </button>
      )}

      <div className="controls">
        <button className="btn secondary" onClick={finish} aria-label="Termina e salva">
          <Icon name="stop" />
        </button>
        {ended ? (
          <button className="btn green" onClick={finish}>
            <Icon name="check" /> Salva
          </button>
        ) : phase === 'corsa' ? (
          <button className="btn" onClick={pause}>
            <Icon name="pause" /> Pausa
          </button>
        ) : (
          <button className="btn green" onClick={resume}>
            <Icon name="play" /> Riprendi
          </button>
        )}
        <button className="btn secondary" onClick={skip} disabled={free || ended} aria-label="Salta al passo successivo">
          <Icon name="next" />
        </button>
      </div>
    </div>
  );
}

/** Titolo e comandi nella schermata di blocco (play/pausa) per l'allenamento audio. */
function setupMediaSession(a: HTMLAudioElement, title: string) {
  const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
  if (!ms || typeof MediaMetadata === 'undefined') return;
  try {
    ms.metadata = new MediaMetadata({
      title,
      artist: 'Giotto Run',
      album: 'Allenamento audio',
      artwork: [{ src: `${import.meta.env.BASE_URL}icon-512.png`, sizes: '512x512', type: 'image/png' }],
    });
    ms.setActionHandler('play', () => void a.play());
    ms.setActionHandler('pause', () => a.pause());
  } catch {
    /* non supportato */
  }
}
