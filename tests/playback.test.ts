import { describe, expect, it } from 'vitest';
import { addFix, audioElapsed, clockElapsed, fixDistance, ranSeconds, readSavedAudio, type Clock, type Fix } from '../src/logic/playback';
import { backupDue, snoozeUntil } from '../src/logic/backupReminder';
import type { Run } from '../src/types';

const clock = (o: Partial<Clock> = {}): Clock => ({ startedAt: 0, pausedTotal: 0, offset: 0, ...o });

describe('orologio dell’allenamento', () => {
  it('le pause non contano, i tratti saltati fanno avanzare ma non sono tempo corso', () => {
    const c = clock({ pausedTotal: 10_000, offset: 200 });
    expect(clockElapsed(c, 70_000)).toBe(260);
    expect(ranSeconds(260, c)).toBe(60);
    expect(clockElapsed(clock({ pauseStart: 30_000 }), 99_000)).toBe(30);
  });
  it('audio: comanda la traccia, senza contare la frase finale', () => {
    expect(audioElapsed({ position: 120, ended: false }, 600, false, clock(), 999_000)).toBe(120);
    expect(audioElapsed({ position: 603, ended: true }, 600, false, clock(), 999_000)).toBe(600);
  });
  it('gara: se la traccia finisce prima del traguardo il tempo continua', () => {
    expect(audioElapsed({ position: 603, ended: true }, 600, true, clock(), 750_000)).toBe(750);
  });
  it('riprende solo un salvataggio valido, recente e con gli stessi tempi', () => {
    const s = { clock: clock(), position: 300, total: 1800, savedAt: 1000 };
    const raw = JSON.stringify(s);
    expect(readSavedAudio(raw, 1800, 2000)?.position).toBe(300);
    expect(readSavedAudio(raw, 1700, 2000)).toBeNull(); // tempi modificati
    expect(readSavedAudio(raw, 1800, 4 * 3600 * 1000)).toBeNull(); // troppo vecchio
    expect(readSavedAudio('{rotto', 1800, 2000)).toBeNull();
    expect(readSavedAudio(null, 1800, 2000)).toBeNull();
  });
  it('GPS: lo spostamento fatto in pausa non conta e si può misurare solo il test', () => {
    const f: Fix[] = [];
    // 0,0001° di latitudine ≈ 11 m
    addFix(f, [45, 9, 0], 5, 0, true);
    addFix(f, [45.0001, 9, 5000], 5, 5, false);
    addFix(f, [45.01, 9, 600_000], 5, 6, true); // ripartenza 1 km più in là
    addFix(f, [45.0101, 9, 605_000], 5, 11, false);
    expect(fixDistance(f)).toBeCloseTo(22.2, 0);
    expect(fixDistance(f, 6, 20)).toBeCloseTo(11.1, 0);
  });
});

describe('promemoria del backup', () => {
  const run = (date: string): Run => ({ date, durationSec: 1800, rpe: 5, pain: 0, source: 'manuale' });
  const now = new Date('2026-12-22T10:00:00Z');
  it('avvisa dopo 2 settimane solo se ci sono corse nuove', () => {
    expect(backupDue([], {}, now)).toBeNull();
    expect(backupDue([run('2026-12-15T10:00:00Z')], {}, now)).toBeNull();
    expect(backupDue([run('2026-12-01T10:00:00Z')], {}, now)).toEqual({ unsaved: 1 });
    const runs = [run('2026-11-20T10:00:00Z'), run('2026-12-10T10:00:00Z')];
    expect(backupDue(runs, { lastBackupAt: '2026-12-01T10:00:00Z' }, now)).toEqual({ unsaved: 1, days: 21 });
    expect(backupDue(runs, { lastBackupAt: '2026-12-11T10:00:00Z' }, now)).toBeNull();
  });
  it('"Più tardi" lo rimanda di una settimana', () => {
    const s = { backupSnoozedUntil: snoozeUntil(now) };
    const runs = [run('2026-12-01T10:00:00Z')];
    expect(backupDue(runs, s, new Date('2026-12-28T10:00:00Z'))).toBeNull();
    expect(backupDue(runs, s, new Date('2026-12-30T10:00:00Z'))).not.toBeNull();
  });
});
