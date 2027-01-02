import { byState, stateOf } from './SportsCalendar';

/** Device test: the calendar needs state filters (Encerrado, Reprise, Ao vivo…). */
describe('calendar state filter', () => {
  const H = 3_600_000, now = Date.UTC(2027, 0, 2, 15);
  const ev = (id: string, start: number, stop: number, extra: Record<string, unknown> = {}) => ({ id, start, stop, liveFlag: true, ...extra });
  const events = [
    ev('done', now - 3 * H, now - H),
    ev('live', now - H, now + H),
    ev('onair', now - H, now + H, { liveFlag: false }),
    ev('next', now + H, now + 3 * H),
    ev('replay', now + 2 * H, now + 4 * H, { replay: 'replay' }),
  ];
  it('groups "on air" with live, and filters each state', () => {
    expect(stateOf('onair')).toBe('live');
    expect(byState(events, 'all', now).map((e) => e.id)).toEqual(['done', 'live', 'onair', 'next', 'replay']);
    expect(byState(events, 'live', now).map((e) => e.id)).toEqual(['live', 'onair']);
    expect(byState(events, 'upcoming', now).map((e) => e.id)).toEqual(['next']);
    expect(byState(events, 'replay', now).map((e) => e.id)).toEqual(['replay']);
    expect(byState(events, 'finished', now).map((e) => e.id)).toEqual(['done']);
  });
});
