import { xtreamDetails, xtreamSeriesToMedia, xtreamVodToMedia } from '../src';

/** Device test (1.5.0): a panel sent "16" as a film's rating and the hero showed "★ 16.0". Scores are out of 10 only. */
describe('Xtream ratings', () => {
  const creds = { server: 'http://provider.test:8080', username: 'u', password: 'p' };
  const vod = (rating: string | number | undefined) =>
    xtreamVodToMedia(creds, [{ stream_id: 1, name: 'Film', rating, category_id: '1' }], [{ category_id: '1', category_name: 'Films', parent_id: 0 }])[0]!.rating;

  it('keeps a score out of 10 (number or text, comma or point)', () => {
    expect(vod('7.4')).toBe('★ 7.4');
    expect(vod(8)).toBe('★ 8.0');
    expect(vod('6,5')).toBe('★ 6.5');
    expect(vod('9.9')).toBe('★ 9.9');
  });

  it('leaves out anything that is not a score out of 10: age ratings, 0–100 values, zero, empty or text', () => {
    for (const r of ['16', 16, '72', '0', 0, '', '  ', 'N/A', '-1', undefined]) expect(vod(r)).toBeUndefined();
    // A perfect 10 is what panels give unrated new releases (device test: a row of 2026 films at "10.0").
    for (const r of ['10', 10, '10.0', '9.97']) expect(vod(r)).toBeUndefined();
  });

  it('series and details pages follow the same rule', () => {
    expect(xtreamSeriesToMedia([{ series_id: 1, name: 'Show', rating: '18', category_id: '1' }], [])[0]!.rating).toBeUndefined();
    expect(xtreamSeriesToMedia([{ series_id: 1, name: 'Show', rating: '8.1', category_id: '1' }], [])[0]!.rating).toBe('★ 8.1');
    expect(xtreamDetails({ rating: '16' }).rating).toBeUndefined();
    expect(xtreamDetails({ rating: '6.9' }).rating).toBe('★ 6.9');
  });
});
