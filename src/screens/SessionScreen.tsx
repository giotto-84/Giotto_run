import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { deleteRun, findSession, moveSessionTo, shiftSessionsTo, skipSession, today } from '../db/actions';
import { MAX_SPILL_DAYS, weekEnd } from '../logic/progression';
import { addDays, parseIso, WEEKDAYS_LONG, WEEKDAYS_SHORT } from '../logic/dates';
import { sessionMinutes } from '../logic/generator';
import { formatDuration, formatPace } from '../logic/paces';
import { runPace } from '../logic/stats';
import { DRILLS, getExercise, STRETCH, strengthCircuit, WARMUP } from '../data/exercises';
import { Chips, Icon, Sheet, Thumb, TopBar, formatDate, fmt, useToast } from '../components/ui';
import { SegBar, SegLegend, StepList, typeTag } from '../components/SessionBits';
import { EditTimes } from '../components/EditTimes';
import { WORKOUT_FOR_TYPE } from '../data/workouts';

const WHY: Record<string, string> = {
  corsacammino: 'Alternare corsa e cammino abitua cuore, muscoli e tendini un passo alla volta. Corri piano: devi poter parlare.',
  facile: 'La corsa facile costruisce la resistenza. Deve sembrarti “troppo facile”: è giusto così.',
  lungo: 'Il lungo insegna al corpo a durare. Ritmo tranquillo, puoi anche fare brevi pause per bere.',
  ripetute: 'Tratti veloci con recupero: migliorano la velocità. Veloce ma controllato, non uno scatto.',
  fartlek: '“Gioco di velocità” in svedese: cambi di ritmo liberi e divertenti dentro una corsa facile.',
  medio: 'Un ritmo impegnativo ma costante, da tenere a lungo: alza la soglia della fatica.',
  allunghi: 'Una corsa facile con qualche breve accelerazione per abituare le gambe a girare più veloci.',
  test: 'Il test misura i progressi e aggiorna il piano. Fallo riposato, dopo un buon riscaldamento.',
  gara: 'È il tuo giorno! Parti più piano di quanto vorresti, aumenta solo nell’ultimo terzo.',
  rinforzo: 'Oggi niente corsa: cammino veloce e un circuito di rinforzo per glutei, polpacci e busto.',
};

export function SessionScreen() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const [moveOpen, setMoveOpen] = useState(false);
  const [scaleAll, setScaleAll] = useState(true);
  const [editOpen, setEditOpen] = useState(false);
  const [toast, showToast] = useToast();
  const found = useLiveQuery(() => findSession(id), [id]);
  const profile = useLiveQuery(() => db.profile.get('me'), []);
  const st = useLiveQuery(() => db.state.get('me'), []);
  const run = useLiveQuery(async () => {
    const f = await findSession(id);
    return f?.session.runId ? db.runs.get(f.session.runId) : undefined;
  }, [id]);
  if (found === undefined || !profile) return null;
  if (!found) {
    return (
      <div className="stack">
        <TopBar title="Seduta" />
        <p>Questa seduta non esiste più (il piano è stato aggiornato).</p>
        <Link className="btn" to="/piano">Vai al piano</Link>
      </div>
    );
  }
  const { session: s, week } = found;
  const t = today();
  const treadmill = profile.surfaces.includes('tapis');
  const drills = s.extras.includes('andature') || s.steps.some((x) => x.kind === 'andature');
  const advanced = (st?.phase === 'sviluppo') || (st?.ladder ?? 0) >= 6;
  const isCurrentWeek = t >= week.start && t <= weekEnd(week);
  const later = week.sessions.some((x) => x.id !== s.id && x.status === 'da_fare' && x.date > s.date && x.type !== 'gara');
  // "scala tutto": dal giorno dopo (o da oggi, se è già passata) fino a una settimana avanti
  const firstShift = s.date >= t ? addDays(s.date, 1) : t;
  const shiftLimit = addDays(week.start, 6 + MAX_SPILL_DAYS);
  const shiftDays = s.type === 'gara' ? [] : Array.from({ length: 7 }, (_, i) => addDays(firstShift, i)).filter((d) => d <= shiftLimit);
  const scaling = scaleAll && later && shiftDays.length > 0;
  const dayChoices = scaling ? shiftDays : [];

  const freeDays = Array.from({ length: 7 }, (_, i) => addDays(week.start, i)).filter(
    (date) => date >= t && date !== s.date && !week.sessions.some((x) => x.date === date && x.status !== 'saltata'),
  );

  return (
    <div className="stack">
      <TopBar title={s.title} />
      <div className="row wrap">
        <span className={`tag ${typeTag(s.type)}`}>{formatDate(s.date, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        {s.type !== 'rinforzo' && <span className="tag">{sessionMinutes(s)} min</span>}
        {s.hard && <span className="tag track">impegnativa</span>}
        {s.status === 'fatta' && <span className="tag green">fatta ✓</span>}
        {s.status === 'saltata' && <span className="tag">saltata</span>}
      </div>
      <p style={{ fontWeight: 600, fontSize: 19, margin: 0 }}>{s.summary}</p>
      <p className="small muted" style={{ margin: 0 }}>{WHY[s.type]}</p>
      <Link className="small" to={`/guida?tab=allenamenti#${WORKOUT_FOR_TYPE[s.type]}`}>
        Cos’è questo allenamento? Leggi la spiegazione →
      </Link>
      {s.originalSteps && <span className="tag yellow" style={{ alignSelf: 'flex-start' }}>Tempi modificati da te</span>}

      {s.status === 'fatta' && run && (
        <div className="card ok">
          <strong>Com’è andata</strong>
          <div className="small">
            {formatDuration(run.durationSec)}
            {run.distanceKm ? ` · ${fmt(run.distanceKm, 2)} km · ${formatPace(runPace(run) ?? 0)}/km` : ''} · sforzo {run.rpe}/10
            {run.pain ? ` · ${run.pain === 2 ? 'dolore' : 'fastidio'}` : ''}
          </div>
          <div className="row wrap" style={{ gap: 16 }}>
            <Link className="linkbtn small" to={`/registra?corsa=${run.id}`}>
              Correggi
            </Link>
            <button
              className="linkbtn small"
              onClick={async () => {
                if (confirm('Cancellare la corsa registrata? La seduta tornerà da fare.')) await deleteRun(run.id!);
              }}
            >
              Cancella la registrazione
            </button>
          </div>
        </div>
      )}

      {s.type !== 'rinforzo' && (
        <section className="card">
          <h3>Programma</h3>
          <SegBar steps={s.steps} />
          <div style={{ margin: '6px 0 4px' }}>
            <SegLegend />
          </div>
          <StepList steps={s.steps} treadmill={treadmill} />
          {s.status !== 'fatta' && (
            <button className="btn secondary block small" style={{ marginTop: 10 }} onClick={() => setEditOpen(true)}>
              Modifica i tempi
            </button>
          )}
        </section>
      )}

      {s.status !== 'fatta' && (
        <div className="stack tight">
          {s.type !== 'rinforzo' && (
            <Link className="btn block" to={`/corsa/${s.id}`}>
              <Icon name="play" /> Inizia allenamento guidato
            </Link>
          )}
          <Link className="btn secondary block" to={`/registra?seduta=${s.id}`}>
            {s.type === 'rinforzo' ? 'Segna come fatto' : 'L’ho fatto: registralo a mano'}
          </Link>
          {isCurrentWeek && (
            <div className="row">
              <button className="btn ghost small grow" onClick={() => setMoveOpen(true)} disabled={!freeDays.length && !shiftDays.length}>
                Sposta
              </button>
              {s.status === 'saltata' ? (
                <button className="btn ghost small grow" onClick={() => skipSession(s.id, true)}>
                  Rimetti in programma
                </button>
              ) : (
                <button
                  className="btn ghost small grow"
                  onClick={async () => {
                    await skipSession(s.id);
                    nav(-1);
                  }}
                >
                  Salta
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <section className="card">
        <h3>Prima di correre: riscaldamento</h3>
        <p className="small muted">5 minuti di cammino veloce (sono già nel programma), poi questi esercizi.</p>
        <ExList ids={WARMUP} />
      </section>

      {drills && (
        <section className="card">
          <h3>Andature</h3>
          <p className="small muted">Dopo il riscaldamento, su un tratto piano: ogni esercizio 2 volte per 20 metri, ritorno camminando.</p>
          <ExList ids={DRILLS} />
        </section>
      )}

      {s.extras.includes('rinforzo') && (
        <section className="card">
          <h3>Rinforzo · 15 minuti</h3>
          <p className="small muted">Dopo la corsa (o a casa in serata). Fai 2 giri del circuito, 1 minuto di pausa tra un giro e l’altro.</p>
          <ExList ids={strengthCircuit(advanced)} />
        </section>
      )}

      {s.extras.includes('stretching') && (
        <section className="card">
          <h3>Alla fine: stretching</h3>
          <ExList ids={STRETCH} />
        </section>
      )}

      <EditTimes session={s} open={editOpen} onClose={() => setEditOpen(false)} onSaved={showToast} />
      <Sheet open={moveOpen} onClose={() => setMoveOpen(false)} label="Sposta a…">
        {later && shiftDays.length > 0 && (
          <div className="stack tight" style={{ marginBottom: 12 }}>
            <Chips
              label="Come spostare"
              options={[
                { value: 'tutto', label: 'Scala anche le successive' },
                { value: 'solo', label: 'Sposta solo questa' },
              ]}
              value={[scaleAll ? 'tutto' : 'solo']}
              onChange={([v]) => setScaleAll(v === 'tutto')}
            />
            <p className="small muted" style={{ margin: 0 }}>
              {scaleAll
                ? 'Questa seduta va nel giorno che scegli e tutte le successive slittano degli stessi giorni, nello stesso ordine. Se si arriva oltre domenica, la settimana si allunga un po’.'
                : 'Sposti solo questa seduta in un giorno libero di questa settimana; le altre restano dove sono.'}
            </p>
          </div>
        )}
        {!scaling && <p className="small muted">Scegli un giorno libero di questa settimana.</p>}
        <div className="stack tight">
          {(scaling ? dayChoices : freeDays).map((date) => (
            <button
              key={date}
              className="btn secondary block"
              onClick={async () => {
                setMoveOpen(false);
                if (scaling) {
                  const r = await shiftSessionsTo(s.id, date);
                  showToast(r.error ?? [`Fatto: tutto slitta di ${r.delta === 1 ? '1 giorno' : `${r.delta} giorni`}.`, ...(r.warnings ?? [])].join(' '));
                } else {
                  const r = await moveSessionTo(s.id, date);
                  showToast(r.error ?? r.warning ?? `Spostata a ${WEEKDAYS_LONG[parseIso(date).getDay()]}.`);
                }
              }}
            >
              {WEEKDAYS_SHORT[parseIso(date).getDay()]} {parseIso(date).getDate()}
              {date === t ? ' · oggi' : ''}
            </button>
          ))}
          {!scaling && !freeDays.length && <p className="small">Non ci sono giorni liberi in questa settimana: prova «Scala anche le successive».</p>}
        </div>
      </Sheet>
      {toast}
    </div>
  );
}

function ExList({ ids }: { ids: string[] }) {
  return (
    <div>
      {ids.map((id) => {
        const ex = getExercise(id);
        return (
          <Link key={id} to={`/guida/${id}`} className="exrow">
            <Thumb ex={ex} />
            <div className="grow">
              <strong style={{ display: 'block' }}>{ex.name}</strong>
              <span className="small muted">{ex.dose}</span>
            </div>
            <Icon name="info" />
          </Link>
        );
      })}
    </div>
  );
}
