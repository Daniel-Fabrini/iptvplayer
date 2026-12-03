/** football-data.org v4 shaped fixtures for tests (real response shape, invented ids). */
export const fdMatch = (id: number, utcDate: string, status: string, extra: Record<string, unknown> = {}) => ({
  id, utcDate, status,
  competition: { id: 2017, name: 'Primeira Liga', code: 'PPL' },
  area: { name: 'Portugal', code: 'POR' },
  homeTeam: { id: 498, name: 'Sporting Clube de Portugal', shortName: 'Sporting CP', tla: 'SPO', crest: 'https://crests.example/498.png' },
  awayTeam: { id: 1903, name: 'Sport Lisboa e Benfica', shortName: 'Benfica', tla: 'BEN' },
  score: { fullTime: { home: status === 'TIMED' ? null : 1, away: status === 'TIMED' ? null : 0 }, halfTime: { home: null, away: null } },
  ...extra,
});

export const jsonResponse = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init });
