import { describe, expect, it } from 'vitest';
import type { PlanState, Profile, Run, Week } from '../src/types';
import { addDays, mondayOf, weekday } from '../src/logic/dates';
import { generateWeek, initialState, LADDER, LAST_RUNG, maxWeeklyMin, spreadRoles, startRung, totalSec } from '../src/logic/generator';
import { applyTest, moveSession, raceFeasibility, reviewWeek } from '../src/logic/progression';
import { formatDuration, formatPace, parseDuration, pace5kFromCooper, riegel } from '../src/logic/paces';
import { parseGpx } from '../src/logic/gpx';
import { acceptFix, haversine, trackDistance } from '../src/logic/geo';
import { buildReminderIcs } from '../src/logic/ics';
import { canTrain, fromGiottoPtBackup } from '../src/logic/parq';
import { cuesBetween, cueText, positionAt } from '../src/logic/timeline';
import { loadJump, weeklyKm } from '../src/logic/stats';

const base: Profile = {
  id: 'me',
  name: 'Test',
  age: 40,
  sex: 'M',
  heightCm: 178,
  weightKg: 80,
  parq: {},
  medicalClearance: false,
  injuries: [],
  level: 'sedentario',
  continuousMin: 0,
  weeklyKm: 0,
  goal: 'inizia',
  daysPerWeek: 3,
  trainingDays: [2, 4, 6],
  minutesPerSession: 45,
  surfaces: ['parco'],
  reminderTime: '18:30',
  createdAt: '2026-11-23T10:00:00Z',
};
const runner: Profile = { ...base, level: 'corre', continuousMin: 40, weeklyKm: 20, goal: '10k', recent5kSec: 27 * 60, daysPerWeek: 4, trainingDays: [1, 3, 5, 0], minutesPerSession: 75 };
const MON = '2026-11-23';

function complete(w: Week, rpe = 6, pain: 0 | 1 | 2 = 0): { week: Week; runs: Run[] } {
  const sessions = w.sessions.map((s) => ({ ...s, status: 'fatta' as const }));
  const runs: Run[] = sessions.map((s, i) => ({ id: i, date: s.date + 'T18:00:00', sessionId: s.id, durationSec: totalSec(s.steps), rpe, pain, source: 'timer' }));
  return { week: { ...w, sessions }, runs };
}

describe('date', () => {
  it('trova il lunedì e i giorni', () => {
    expect(mondayOf('2026-11-26')).toBe(MON);
    expect(mondayOf('2026-11-29')).toBe(MON); // domenica
    expect(weekday(MON)).toBe(1);
    expect(addDays(MON, 6)).toBe('2026-11-29');
  });
});

describe('ritmi', () => {
  it('Riegel e Cooper danno valori sensati', () => {
    expect(Math.round(riegel(25 * 60, 5, 10))).toBeGreaterThan(50 * 60);
    const p = pace5kFromCooper(2400); // 12 min per 2,4 km = 5:00/km
    expect(p).toBeGreaterThan(300);
    expect(p).toBeLessThan(330);
  });
  it('formatta e legge i tempi', () => {
    expect(formatPace(330)).toBe('5:30');
    expect(formatPace(359.7)).toBe('6:00');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(95)).toBe('1:35');
    expect(parseDuration('25:30')).toBe(1530);
    expect(parseDuration('1:02:10')).toBe(3730);
    expect(parseDuration('abc')).toBeUndefined();
  });
});

describe('punto di partenza', () => {
  it('sedentario parte dal primo gradino, chi cammina dal secondo', () => {
    expect(startRung({ level: 'sedentario', continuousMin: 0 })).toBe(0);
    expect(startRung({ level: 'cammina', continuousMin: 0 })).toBe(1);
    expect(startRung({ level: 'corre', continuousMin: 10 })).toBe(8);
  });
  it('chi corre già 30+ minuti va in fase sviluppo con un volume coerente', () => {
    const st = initialState(runner);
    expect(st.phase).toBe('sviluppo');
    expect(st.pace5kSec).toBe(324);
    expect(st.weeklyMin).toBeGreaterThanOrEqual(60);
    expect(st.weeklyMin).toBeLessThanOrEqual(maxWeeklyMin(runner));
  });
});

describe('generazione della settimana', () => {
  it('principiante: 3 sedute corsa/cammino nei giorni scelti, entro i minuti', () => {
    const w = generateWeek(base, initialState(base), 0, MON);
    expect(w.sessions).toHaveLength(3);
    expect(w.sessions.map((s) => weekday(s.date))).toEqual([2, 4, 6]);
    for (const s of w.sessions) {
      expect(s.type).toBe('corsacammino');
      expect(totalSec(s.steps)).toBeLessThanOrEqual(45 * 60);
      expect(s.extras).toContain('stretching');
    }
    expect(w.sessions.some((s) => s.extras.includes('rinforzo'))).toBe(true);
  });

  it('con 5 giorni il principiante corre al massimo 3 volte e fa rinforzo negli altri', () => {
    const p = { ...base, trainingDays: [1, 2, 3, 4, 5], daysPerWeek: 5 };
    const w = generateWeek(p, initialState(p), 0, MON);
    expect(w.sessions.filter((s) => s.type === 'corsacammino')).toHaveLength(3);
    expect(w.sessions.filter((s) => s.type === 'rinforzo')).toHaveLength(2);
  });

  it('riduce le ripetizioni se il tempo non basta', () => {
    const p = { ...base, minutesPerSession: 20 };
    const w = generateWeek(p, { ...initialState(p), ladder: 3 }, 0, MON);
    for (const s of w.sessions) expect(totalSec(s.steps)).toBeLessThanOrEqual(20 * 60 + 60);
  });

  it('non crea sedute prima della data di inizio', () => {
    const w = generateWeek(base, initialState(base), 0, MON, '2026-11-26');
    expect(w.sessions.map((s) => s.date)).toEqual(['2026-11-26', '2026-11-28']);
  });

  it('runner: facile, qualità, lungo; lungo nell\'ultimo giorno; niente giorni intensi consecutivi', () => {
    const st = { ...initialState(runner), quality: 4 };
    const w = generateWeek(runner, st, 0, MON);
    expect(w.sessions).toHaveLength(4);
    const last = w.sessions[w.sessions.length - 1];
    expect(last.type).toBe('lungo');
    const hard = w.sessions.filter((s) => s.hard).map((s) => s.date);
    for (let i = 1; i < hard.length; i++) expect(addDays(hard[i - 1], 1)).not.toBe(hard[i]);
    for (const s of w.sessions) expect(totalSec(s.steps)).toBeLessThanOrEqual(75 * 60);
    expect(w.sessions.some((s) => s.type === 'ripetute' || s.type === 'medio')).toBe(true);
    // i ritmi sono indicati
    expect(w.sessions.some((s) => s.steps.some((x) => x.pace))).toBe(true);
  });

  it('le prime settimane di sviluppo usano gli allunghi invece delle ripetute', () => {
    const w = generateWeek(runner, initialState(runner), 0, MON);
    expect(w.sessions.some((s) => s.type === 'allunghi')).toBe(true);
    expect(w.sessions.some((s) => s.type === 'ripetute')).toBe(false);
  });

  it('ogni 4ª settimana è di scarico con test', () => {
    const st = initialState(runner);
    const w0 = generateWeek(runner, st, 0, MON);
    const w3 = generateWeek(runner, st, 3, addDays(MON, 21));
    expect(w3.kind).toBe('scarico');
    expect(w3.sessions.some((s) => s.type === 'test')).toBe(true);
    const mins = (w: Week) => w.sessions.reduce((a, s) => a + totalSec(s.steps), 0);
    expect(mins(w3)).toBeLessThan(mins(w0));
    const b3 = generateWeek(base, initialState(base), 3, addDays(MON, 21));
    expect(b3.sessions.filter((s) => s.type === 'test')).toHaveLength(1);
  });

  it('settimana della gara: la gara nel giorno giusto, riposo il giorno prima, allunghi due giorni prima', () => {
    const p = { ...runner, raceDate: '2026-12-06' }; // domenica
    const w = generateWeek(p, initialState(p), 1, '2026-11-30');
    expect(w.kind).toBe('gara');
    const race = w.sessions.find((s) => s.type === 'gara')!;
    expect(race.date).toBe('2026-12-06');
    expect(race.steps.find((x) => x.kind === 'gara')!.meters).toBe(10000);
    expect(w.sessions.filter((s) => s.date === '2026-12-05')).toHaveLength(0);
    expect(w.sessions.find((s) => s.date === '2026-12-04')?.type).toBe('allunghi');
  });

  it('spreadRoles separa qualità e lungo', () => {
    const roles = spreadRoles([1, 2, 4, 6], ['facile', 'qualita', 'facile', 'lungo']);
    expect(roles[3]).toBe('lungo');
    expect(roles[1]).toBe('qualita');
    const r2 = spreadRoles([4, 5, 6, 0], ['facile', 'qualita', 'facile', 'lungo']);
    expect(r2.indexOf('qualita')).not.toBe(2); // sabato attaccato a domenica
  });
});

describe('progressione', () => {
  it('settimana completata con sforzo ok: sale di un gradino', () => {
    const st = initialState(base);
    const { week, runs } = complete(generateWeek(base, st, 0, MON));
    const r = reviewWeek(st, week, runs, base);
    expect(r.review.action).toBe('avanza');
    expect(r.state.ladder).toBe(st.ladder + 1);
  });

  it('troppa fatica: ripete', () => {
    const st = initialState(base);
    const { week, runs } = complete(generateWeek(base, st, 0, MON), 9);
    const r = reviewWeek(st, week, runs, base);
    expect(r.review.action).toBe('ripeti');
    expect(r.state.ladder).toBe(st.ladder);
  });

  it('dolore vero: riduce e consiglia il medico', () => {
    const st = { ...initialState(base), ladder: 4 };
    const { week, runs } = complete(generateWeek(base, st, 0, MON), 5, 2);
    const r = reviewWeek(st, week, runs, base);
    expect(r.review.action).toBe('riduci');
    expect(r.state.ladder).toBe(3);
    expect(r.review.message).toMatch(/medico/);
  });

  it('due settimane vuote: riduce', () => {
    let st: PlanState = { ...initialState(base), ladder: 5 };
    const w = generateWeek(base, st, 0, MON);
    st = reviewWeek(st, w, [], base).state;
    expect(st.ladder).toBe(5);
    const r = reviewWeek(st, w, [], base);
    expect(r.review.action).toBe('riduci');
    expect(r.state.ladder).toBe(4);
  });

  it('metà settimana fatta: ripete', () => {
    const st = initialState(base);
    const w = generateWeek(base, st, 0, MON);
    const s0 = { ...w.sessions[0], status: 'fatta' as const };
    const week = { ...w, sessions: [s0, ...w.sessions.slice(1)] };
    const r = reviewWeek(st, week, [{ date: s0.date, sessionId: s0.id, durationSec: 1500, rpe: 5, pain: 0, source: 'timer' }], base);
    expect(r.review.action).toBe('ripeti');
  });

  it('ultimo gradino superato: passa alla fase sviluppo', () => {
    const st = { ...initialState(base), ladder: LAST_RUNG };
    const { week, runs } = complete(generateWeek(base, st, 0, MON));
    const r = reviewWeek(st, week, runs, base);
    expect(r.state.phase).toBe('sviluppo');
    expect(r.state.goalReached).toBe(true);
    expect(r.state.weeklyMin).toBeGreaterThanOrEqual(60);
  });

  it('runner: +10% senza superare il massimo; nessun aumento in scarico', () => {
    const st = initialState(runner);
    const { week, runs } = complete(generateWeek(runner, st, 0, MON));
    const r = reviewWeek(st, week, runs, runner);
    expect(r.state.weeklyMin).toBe(Math.min(maxWeeklyMin(runner), Math.round(st.weeklyMin * 1.1)));
    expect(r.state.quality).toBe(1);
    const s3 = complete(generateWeek(runner, st, 3, addDays(MON, 21)));
    expect(reviewWeek(st, s3.week, s3.runs, runner).state.weeklyMin).toBe(st.weeklyMin);
    const capped = reviewWeek({ ...st, weeklyMin: 5000 }, week, runs, runner);
    expect(capped.state.weeklyMin).toBe(maxWeeklyMin(runner));
  });

  it('test: Cooper aggiorna i ritmi, il test continuo fa saltare avanti', () => {
    const st = initialState(base);
    expect(applyTest(st, { date: MON, kind: 'cooper', value: 2400 }).state.pace5kSec).toBeGreaterThan(300);
    const j = applyTest({ ...st, ladder: 2 }, { date: MON, kind: 'continuo', value: 12 });
    expect(j.state.ladder).toBeGreaterThan(2);
    expect(LADDER[j.state.ladder].run).toBeLessThanOrEqual(12 * 60);
    expect(applyTest({ ...st, ladder: 9 }, { date: MON, kind: 'continuo', value: 3 }).state.ladder).toBe(9);
  });

  it('fattibilità della gara', () => {
    const p = { ...base, goal: '5k' as const, raceDate: '2026-12-20' };
    const f = raceFeasibility(p, initialState(p), '2026-11-26')!;
    expect(f.ok).toBe(false);
    expect(f.weeks).toBe(4);
    const p2 = { ...p, raceDate: '2027-05-30' };
    expect(raceFeasibility(p2, initialState(p2), '2026-11-26')!.ok).toBe(true);
  });

  it('spostare una seduta intensa vicino a un\'altra intensa la rende facile', () => {
    const st = { ...initialState(runner), quality: 4 };
    const w = generateWeek(runner, st, 0, MON); // lun, mer, ven, dom
    const q = w.sessions.find((s) => s.hard && s.type !== 'lungo')!;
    const res = moveSession(w, q.id, '2026-11-28', runner, st); // sabato, accanto al lungo di domenica
    expect('week' in res).toBe(true);
    if ('week' in res) {
      expect(res.warning).toBeDefined();
      expect(res.week.sessions.find((s) => s.id === q.id)!.hard).toBe(false);
    }
    const busy = moveSession(w, q.id, w.sessions[0].date, runner, st);
    expect('error' in busy).toBe(true);
    expect('error' in moveSession(w, q.id, '2026-12-10', runner, st)).toBe(true);
  });
});

describe('GPS e GPX', () => {
  it('haversine: 1 grado di latitudine ≈ 111 km', () => {
    expect(Math.round(haversine(45, 9, 46, 9) / 1000)).toBe(111);
  });
  it('scarta i fix imprecisi o fermi', () => {
    expect(acceptFix(undefined, [45, 9, 0], 50)).toBe(false);
    expect(acceptFix(undefined, [45, 9, 0], 10)).toBe(true);
    expect(acceptFix([45, 9, 0], [45.00001, 9, 1000], 10)).toBe(false); // 1 m
    expect(acceptFix([45, 9, 0], [45.0001, 9, 5000], 10)).toBe(true); // 11 m
    expect(acceptFix([45, 9, 0], [45.01, 9, 1000], 5)).toBe(false); // salto
  });
  it('legge un GPX con orari e battito', () => {
    const pts = Array.from({ length: 11 }, (_, i) => {
      const t = new Date(Date.UTC(2026, 10, 20, 7, 0, i * 30)).toISOString();
      return `<trkpt lat="${45 + i * 0.0009}" lon="9.0"><ele>120</ele><time>${t}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${140 + i}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`;
    }).join('\n');
    const gpx = `<?xml version="1.0"?><gpx version="1.1" creator="test"><trk><name>Corsa al parco</name><trkseg>${pts}</trkseg></trk></gpx>`;
    const r = parseGpx(gpx);
    expect(r.durationSec).toBe(300);
    expect(r.distanceKm).toBeCloseTo(1.0, 1);
    expect(r.avgHr).toBe(145);
    expect(r.name).toBe('Corsa al parco');
  });
  it('errori chiari sui file sbagliati', () => {
    expect(() => parseGpx('ciao')).toThrow(/GPX/);
    expect(() => parseGpx('<gpx><trk><trkseg><trkpt lat="1" lon="2"></trkpt><trkpt lat="1" lon="2"></trkpt></trkseg></trk></gpx>')).toThrow(/orari/);
  });
  it('distanza della traccia ignora i salti', () => {
    expect(trackDistance([[45, 9, 0], [46, 9, 1000], [45.001, 9, 2000]])).toBeLessThan(200);
  });
});

describe('promemoria, PAR-Q e altro', () => {
  it('crea un calendario valido con ricorrenza e gara', () => {
    const ics = buildReminderIcs([2, 4, 6], '18:30', { now: new Date(2026, 10, 26, 10), raceDate: '2027-03-14' });
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=TU,TH,SA;UNTIL=20270314T235959Z');
    expect(ics).toContain('DTSTART:20261126T183000');
    expect(ics).toContain('DTSTART;VALUE=DATE:20270314');
    expect(ics.split('BEGIN:VEVENT')).toHaveLength(3);
  });
  it('PAR-Q: blocca con un sì, sblocca col medico', () => {
    expect(canTrain({ parq: { cuore: false }, sex: 'M', medicalClearance: false })).toBe(true);
    expect(canTrain({ parq: { cuore: true }, sex: 'M', medicalClearance: false })).toBe(false);
    expect(canTrain({ parq: { cuore: true }, sex: 'M', medicalClearance: true })).toBe(true);
    expect(canTrain({ parq: { gravidanza: true }, sex: 'M', medicalClearance: false })).toBe(true);
  });
  it('importa i dati da un backup di Giotto PT', () => {
    const d = fromGiottoPtBackup({ format: 'giotto-pt-backup', data: { profile: [{ name: 'Gio', age: 41, sex: 'M', heightCm: 180, weightKg: 82, parq: { cuore: false }, injuries: ['ginocchia', 'spalle'], medicalClearance: false }] } });
    expect(d.name).toBe('Gio');
    expect(d.injuries).toEqual(['ginocchia']);
    expect(d.parq).toEqual({ cuore: false });
    expect(() => fromGiottoPtBackup({ format: 'altro' })).toThrow();
  });
  it('timeline: posizione e avvisi', () => {
    const steps = [
      { kind: 'riscaldamento' as const, sec: 300, label: '' },
      { kind: 'corsa' as const, sec: 60, label: '' },
    ];
    expect(positionAt(steps, 310)).toMatchObject({ index: 1, remaining: 50 });
    expect(positionAt(steps, 400).done).toBe(true);
    const cues = cuesBetween(steps, 299, 301).map((c) => c.type);
    expect(cues).toContain('start');
    expect(cuesBetween(steps, 0, 151).map((c) => c.type)).toContain('half');
    expect(cuesBetween(steps, 358.5, 360).map((c) => c.type)).toEqual(['count', 'end']);
    // avvisi a voce a 10 e 5 secondi dalla fine di ogni passo
    expect(cuesBetween(steps, 289, 291).map((c) => c.type)).toEqual(['last10']);
    expect(cuesBetween(steps, 294, 296).map((c) => c.type)).toEqual(['last5']);
    expect(cuesBetween(steps, 349, 351).map((c) => c.type)).toEqual(['last10']);
    expect(cuesBetween(steps, 354, 356).map((c) => c.type)).toEqual(['last5']);
    expect(cueText({ type: 'last10', index: 0 }, steps)).toBe('Dieci secondi');
    expect(cueText({ type: 'last5', index: 0 }, steps)).toBe('Cinque secondi');
  });
  it('km settimanali e salto di carico', () => {
    const runs: Run[] = [
      { date: '2026-11-24T18:00:00', durationSec: 1800, distanceKm: 5, rpe: 5, pain: 0, source: 'manuale' },
      { date: '2026-11-26T18:00:00', durationSec: 1800, distanceKm: 5.5, rpe: 5, pain: 0, source: 'manuale' },
      { date: '2026-11-17T18:00:00', durationSec: 1800, distanceKm: 4, rpe: 5, pain: 0, source: 'manuale' },
    ];
    const w = weeklyKm(runs, '2026-11-26', 4);
    expect(w.map((x) => x.km)).toEqual([0, 0, 4, 10.5]);
    expect(loadJump([{ start: '', km: 10, runs: 1 }, { start: '', km: 10, runs: 1 }, { start: '', km: 10, runs: 1 }, { start: '', km: 15, runs: 1 }])).toBeCloseTo(0.5);
  });
});

import { changeRepetitions, describeSteps, groupSteps, repetitions, runningSec, setGroupDuration } from '../src/logic/editSteps';

describe('modifica dei tempi', () => {
  const st0 = { ...initialState(base), ladder: 1 }; // 8 × (1 min corsa + 2 min cammino)
  const steps = generateWeek(base, st0, 0, MON).sessions[0].steps;

  it('raggruppa i passi uguali', () => {
    const g = groupSteps(steps);
    expect(g.find((x) => x.kind === 'corsa')!.count).toBe(8);
    expect(g.find((x) => x.kind === 'cammino')!.count).toBe(7);
    expect(g).toHaveLength(4);
  });

  it('cambia la durata di tutte le ripetizioni insieme', () => {
    const g = groupSteps(steps).find((x) => x.kind === 'corsa')!;
    const out = setGroupDuration(steps, g.key, 90);
    expect(out.filter((s) => s.kind === 'corsa').every((s) => s.sec === 90)).toBe(true);
    expect(runningSec(out)).toBe(8 * 90);
    expect(setGroupDuration(steps, g.key, 1).find((s) => s.kind === 'corsa')!.sec).toBe(10);
  });

  it('aggiunge e toglie ripetizioni con il recupero e rinumera', () => {
    expect(repetitions(steps)).toBe(8);
    const more = changeRepetitions(steps, 1);
    expect(repetitions(more)).toBe(9);
    expect(more.filter((s) => s.kind === 'cammino')).toHaveLength(8);
    expect(more.filter((s) => s.kind === 'corsa').map((s) => s.label).at(-1)).toMatch(/9 di 9/);
    const less = changeRepetitions(steps, -1);
    expect(repetitions(less)).toBe(7);
    expect(less.filter((s) => s.kind === 'cammino')).toHaveLength(6);
    expect(less[less.length - 1].kind).toBe('defaticamento');
    expect(describeSteps(less)).toBe('7 × (1 min di corsa + 2 min di cammino)');
  });

  it('una corsa continua non ha ripetizioni', () => {
    const cont = generateWeek(base, { ...st0, ladder: 10 }, 0, MON).sessions[0].steps;
    expect(repetitions(cont)).toBe(0);
    expect(changeRepetitions(cont, 1)).toBe(cont);
    expect(describeSteps(cont)).toBe('20 min di corsa');
  });
});

import { shiftSessions, weekEnd } from '../src/logic/progression';

describe('scala tutto', () => {
  // principiante: mar 24, gio 26, sab 28
  const st0 = initialState(base);
  const w = generateWeek(base, st0, 0, MON);

  it('salto martedì e lo faccio mercoledì: tutte le successive slittano di un giorno', () => {
    const res = shiftSessions(w, w.sessions[0].id, '2026-11-25', base, st0);
    expect('week' in res).toBe(true);
    if (!('week' in res)) return;
    expect(res.delta).toBe(1);
    expect(res.week.sessions.map((s) => s.date)).toEqual(['2026-11-25', '2026-11-27', '2026-11-29']);
    expect(weekEnd(res.week)).toBe('2026-11-29');
  });

  it('se si sfora la domenica la settimana si allunga', () => {
    const res = shiftSessions(w, w.sessions[0].id, '2026-11-26', base, st0);
    if (!('week' in res)) throw new Error(res.error);
    expect(res.week.sessions.map((s) => s.date)).toEqual(['2026-11-26', '2026-11-28', '2026-11-30']);
    expect(weekEnd(res.week)).toBe('2026-11-30');
    expect(res.warnings[0]).toMatch(/si allunga/);
  });

  it('le sedute già fatte restano ferme e si salta il giorno occupato', () => {
    const done = { ...w, sessions: w.sessions.map((s, i) => (i === 1 ? { ...s, status: 'fatta' as const } : s)) };
    const res = shiftSessions(done, done.sessions[0].id, '2026-11-26', base, st0);
    if (!('week' in res)) throw new Error(res.error);
    const byId = Object.fromEntries(res.week.sessions.map((s) => [s.id, s.date]));
    expect(byId[w.sessions[1].id]).toBe('2026-11-26'); // fatta, ferma
    expect(byId[w.sessions[0].id]).toBe('2026-11-27'); // giorno occupato → successivo
    expect(byId[w.sessions[2].id]).toBe('2026-11-30');
  });

  it('niente due giorni intensi di fila: la seduta intensa che si avvicina diventa facile', () => {
    const st = { ...initialState(runner), quality: 4 };
    const rw = generateWeek(runner, st, 0, MON); // lun facile, mer qualità, ven facile, dom lungo
    const q = rw.sessions.find((s) => s.hard && s.type !== 'lungo')!;
    // sposto la qualità di 3 giorni (mer → sab): facile ven → lun, lungo dom → mar
    const res = shiftSessions(rw, q.id, '2026-11-28', runner, st);
    if (!('week' in res)) throw new Error(res.error);
    const hard = res.week.sessions.filter((s) => s.hard && s.status !== 'saltata').map((s) => s.date).sort();
    for (let i = 1; i < hard.length; i++) expect(addDays(hard[i - 1], 1)).not.toBe(hard[i]);
  });

  it('la gara non si sposta e non si scala oltre il giorno prima della gara', () => {
    const p = { ...runner, raceDate: '2026-12-06' };
    const st = initialState(p);
    const gw = generateWeek(p, st, 1, '2026-11-30');
    const race = gw.sessions.find((s) => s.type === 'gara')!;
    expect('error' in shiftSessions(gw, race.id, '2026-12-07', p, st)).toBe(true);
    const firstRun = gw.sessions[0];
    const res = shiftSessions(gw, firstRun.id, addDays(firstRun.date, 4), p, st);
    if (!('week' in res)) throw new Error(res.error);
    expect(res.week.sessions.find((s) => s.type === 'gara')!.date).toBe('2026-12-06');
    for (const s of res.week.sessions.filter((x) => x.status === 'da_fare' && x.type !== 'gara')) expect(s.date < '2026-12-05').toBe(true);
  });

  it('errori: indietro o troppo avanti', () => {
    expect('error' in shiftSessions(w, w.sessions[1].id, '2026-11-24', base, st0)).toBe(true);
    expect('error' in shiftSessions(w, w.sessions[0].id, '2026-12-10', base, st0)).toBe(true);
  });
});

import { audioEvents, clipsNeeded, durationClips, numberIt, stepClips, voiceVocabulary } from '../src/logic/audioScript';

describe('allenamento audio', () => {
  it('numeri in lettere', () => {
    expect([1, 8, 13, 21, 28, 30, 45, 99, 100, 120].map(numberIt)).toEqual([
      'uno', 'otto', 'tredici', 'ventuno', 'ventotto', 'trenta', 'quarantacinque', 'novantanove', 'cento', 'centoventi',
    ]);
  });
  it('durate a voce', () => {
    expect(durationClips(30)).toEqual(['sec_30']);
    expect(durationClips(60)).toEqual(['min_1']);
    expect(durationClips(105)).toEqual(['min_1', 'e', 'sec_45']);
    expect(durationClips(178)).toEqual(['min_3']);
    expect(stepClips({ kind: 'corsa', sec: 180, label: '' })).toEqual(['corri_piano', 'per', 'min_3']);
    expect(stepClips({ kind: 'gara', sec: 1800, label: '' })).toEqual(['via_gara']);
  });
  it('ogni seduta del piano usa solo frasi che esistono', () => {
    const vocab = voiceVocabulary();
    expect(vocab.min_1).toBe('un minuto');
    expect(vocab.min_21).toBe('ventuno minuti');
    const weeks = [generateWeek(base, initialState(base), 0, MON), generateWeek(runner, { ...initialState(runner), quality: 6 }, 0, MON)];
    for (const w of weeks) for (const s of w.sessions) for (const k of clipsNeeded(s.steps)) expect(vocab[k], k).toBeDefined();
  });
  it('gli eventi seguono la timeline: avvio, cambio, 10 e 5 secondi, bip e fine', () => {
    const steps = [
      { kind: 'riscaldamento' as const, sec: 300, label: '' },
      { kind: 'corsa' as const, sec: 60, label: '' },
    ];
    const ev = audioEvents(steps);
    expect(ev[0]).toMatchObject({ t: 0, beep: 'start' });
    expect(ev.find((e) => e.clips?.[0] === 'si_parte')!.clips).toEqual(['si_parte', 'riscaldamento', 'per', 'min_5']);
    expect(ev.find((e) => e.clips?.[0] === 'corri_piano')!.t).toBeCloseTo(300.4);
    expect(ev.filter((e) => e.clips?.[0] === 'dieci').map((e) => e.t)).toEqual([290, 350]);
    expect(ev.filter((e) => e.beep === 'tick')).toHaveLength(6);
    expect(ev[ev.length - 1].clips).toEqual(['fine']);
  });
  it('rispetta le impostazioni: senza voce solo bip, senza bip solo voce', () => {
    const steps = [{ kind: 'corsa' as const, sec: 120, label: '' }];
    expect(audioEvents(steps, { voice: false }).every((e) => e.beep)).toBe(true);
    expect(audioEvents(steps, { beeps: false }).every((e) => e.clips)).toBe(true);
    expect(clipsNeeded(steps, { voice: false })).toEqual([]);
  });
});

import { existsSync } from 'node:fs';
import { DEFAULT_VOICE, VOICES, voiceOf, voiceUrl } from '../src/logic/voices';

describe('voci', () => {
  it('ogni voce ha la registrazione di ogni frase', () => {
    const keys = Object.keys(voiceVocabulary());
    for (const v of VOICES) for (const k of keys) expect(existsSync(`public/voice/${v.id}/${k}.mp3`), `${v.id}/${k}`).toBe(true);
  });
  it('voce predefinita e indirizzi', () => {
    expect(voiceOf(undefined).id).toBe(DEFAULT_VOICE);
    expect(voiceOf('non-esiste').id).toBe(DEFAULT_VOICE);
    expect(voiceOf('riccardo').name).toBe('Riccardo');
    expect(voiceUrl('/Giotto_run/', 'serena', 'fine')).toBe('/Giotto_run/voice/serena/fine.mp3');
  });
});
