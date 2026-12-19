import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db/db';
import { ensureCurrentWeek, moveSessionTo, saveRun, startPlan } from '../src/db/actions';
import { exportBackup, importBackup, validateBackup } from '../src/db/backup';
import { totalSec } from '../src/logic/generator';
import type { Profile } from '../src/types';

const profile: Profile = {
  id: 'me', name: 'Test', age: 40, sex: 'M', heightCm: 178, parq: {}, medicalClearance: false, injuries: [],
  level: 'sedentario', continuousMin: 0, weeklyKm: 0, goal: 'inizia', daysPerWeek: 3, trainingDays: [2, 4, 6],
  minutesPerSession: 45, surfaces: ['parco'], reminderTime: '18:30', createdAt: '2026-11-23T10:00:00Z',
};

afterEach(() => vi.useRealTimers());

describe('flusso del piano nel database', () => {
  it('crea il piano, registra le corse e a fine settimana avanza', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 23, 9)); // lunedì
    await startPlan(profile);
    let w = (await db.weeks.toArray())[0];
    expect(w.sessions).toHaveLength(3);
    for (const s of w.sessions) {
      await saveRun({ date: s.date + 'T18:00:00', sessionId: s.id, durationSec: totalSec(s.steps), rpe: 5, pain: 0, source: 'timer' });
    }
    expect((await db.weeks.get(0))!.sessions.every((s) => s.status === 'fatta')).toBe(true);
    vi.setSystemTime(new Date(2026, 10, 30, 9)); // lunedì dopo
    const r = await ensureCurrentWeek();
    expect(r?.action).toBe('avanza');
    expect((await db.state.get('me'))!.ladder).toBe(1);
    w = (await db.weeks.get(1))!;
    expect(w.start).toBe('2026-11-30');
  });

  it('dopo settimane di assenza riparte dalla settimana corrente e alleggerisce', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 28, 9)); // 4 settimane dopo
    const before = (await db.state.get('me'))!.ladder;
    await ensureCurrentWeek();
    const last = await db.weeks.orderBy('index').last();
    expect(last!.start).toBe('2026-12-28');
    expect((await db.state.get('me'))!.ladder).toBeLessThan(before);
  });

  it('sposta una seduta e fa backup/ripristino', async () => {
    const w = (await db.weeks.orderBy('index').last())!;
    const free = ['2026-12-28', '2026-12-30', '2027-01-01'].find((d) => !w.sessions.some((s) => s.date === d))!;
    const res = await moveSessionTo(w.sessions[0].id, free);
    expect(res.error).toBeUndefined();
    const backup = await exportBackup();
    expect(validateBackup(JSON.parse(JSON.stringify(backup))).format).toBe('giotto-run-backup');
    await db.runs.clear();
    await importBackup(JSON.parse(JSON.stringify(backup)));
    expect(await db.runs.count()).toBe(3);
    expect(() => validateBackup({ format: 'giotto-pt-backup', data: {} })).toThrow(/Giotto PT/);
  });
});

import { shiftSessionsTo } from '../src/db/actions';

describe('settimana slittata', () => {
  it('la settimana dopo non ripete i giorni già usati e il bilancio arriva dopo lo slittamento', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await db.delete();
    await db.open();
    vi.setSystemTime(new Date(2027, 1, 1, 9)); // lunedì 1 febbraio
    await startPlan(profile); // mar 2, gio 4, sab 6
    const w0 = (await db.weeks.get(0))!;
    vi.setSystemTime(new Date(2027, 1, 3, 9)); // mercoledì: ieri saltato
    const r = await shiftSessionsTo(w0.sessions[0].id, '2027-02-03');
    expect(r.error).toBeUndefined();
    const shifted = (await db.weeks.get(0))!;
    expect(shifted.sessions.map((s) => s.date)).toEqual(['2027-02-03', '2027-02-05', '2027-02-07']);
    for (const s of shifted.sessions) await saveRun({ date: s.date + 'T18:00:00', sessionId: s.id, durationSec: totalSec(s.steps), rpe: 5, pain: 0, source: 'timer' });
    vi.setSystemTime(new Date(2027, 1, 8, 9)); // lunedì
    expect((await ensureCurrentWeek())?.action).toBe('avanza');
    const w1 = (await db.weeks.get(1))!;
    expect(w1.start).toBe('2027-02-08');
    expect(w1.sessions.map((s) => s.date)).toEqual(['2027-02-09', '2027-02-11', '2027-02-13']);

    // slittamento oltre la domenica: il bilancio aspetta lunedì
    vi.setSystemTime(new Date(2027, 1, 10, 9)); // mercoledì
    await shiftSessionsTo(w1.sessions[0].id, '2027-02-12'); // +3 → ven 12, dom 14, mar 16
    expect((await db.weeks.get(1))!.sessions.map((s) => s.date)).toEqual(['2027-02-12', '2027-02-14', '2027-02-16']);
    vi.setSystemTime(new Date(2027, 1, 15, 9)); // lunedì: la settimana 1 non è ancora finita
    await ensureCurrentWeek();
    expect(await db.weeks.get(2)).toBeUndefined();
    vi.setSystemTime(new Date(2027, 1, 17, 9)); // mercoledì
    await ensureCurrentWeek();
    const w2 = (await db.weeks.get(2))!;
    expect(w2.start).toBe('2027-02-15');
    expect(w2.sessions.every((s) => s.date >= '2027-02-17')).toBe(true);
    expect(w2.sessions.length).toBeGreaterThan(0);
  });
});
