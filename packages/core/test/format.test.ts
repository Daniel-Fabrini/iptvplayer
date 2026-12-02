import { formatClock, formatDuration } from '../src';

describe('format', () => {
  it('formats durations', () => {
    expect(formatDuration(2700)).toBe('45m');
    expect(formatDuration(5400)).toBe('1h 30m');
    expect(formatDuration(6000)).toBe('1h 40m');
  });
  it('formats player clocks', () => {
    expect(formatClock(75)).toBe('1:15');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(Number.NaN)).toBe('0:00');
  });
});
