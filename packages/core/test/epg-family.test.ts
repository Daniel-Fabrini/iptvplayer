import { describe, expect, it } from 'vitest';
import { dropCopiedGuides, matchEpgChannels, normalizeChannelName, type XmltvChannel } from '../src';

const ch = (id: string, ...names: string[]): XmltvChannel => ({ id, names } as XmltvChannel);

describe('numbered channel families (Cine SKY 10…14 bug)', () => {
  it('keeps numbers significant and ignores quality/superscript suffixes', () => {
    expect(normalizeChannelName('Cine SKY 10')).toBe('cinesky10');
    expect(normalizeChannelName('Cine SKY 1')).toBe('cinesky1');
    expect(normalizeChannelName('ESPN FHD²')).toBe('espn');
    expect(normalizeChannelName('ESPN 2 HD')).toBe('espn2');
  });

  it('does not show one shared provider id on every numbered sibling', () => {
    const guide = [ch('CineSky.br', 'Cine Sky')];
    const wanted = ['Cine SKY', 'Cine SKY 10', 'Cine SKY 11', 'Cine SKY 12', 'Cine SKY 13', 'Cine SKY 14']
      .map((name) => ({ name, epgId: 'CineSky.br' }));
    expect(matchEpgChannels(guide, wanted)).toEqual(['CineSky.br', '', '', '', '', '']);
  });

  it('also without guide declarations (raw provider id fallback)', () => {
    const wanted = ['Cine SKY 10', 'Cine SKY 11'].map((name) => ({ name, epgId: 'cinesky.br' }));
    expect(matchEpgChannels([], wanted, { fallbackToEpgId: true })).toEqual(['', '']);
    expect(matchEpgChannels([], [{ name: 'Cine SKY 10', epgId: 'cinesky.br' }], { fallbackToEpgId: true })).toEqual(['cinesky.br']);
  });

  it('uses per-number guide channels when the guide has them', () => {
    const guide = [ch('CineSky.br', 'Cine Sky'), ch('CineSky10.br', 'Cine Sky 10'), ch('CineSky11.br', 'Cine Sky 11')];
    const wanted = ['Cine SKY 10', 'Cine SKY 11', 'Cine SKY 12'].map((name) => ({ name, epgId: 'CineSky.br' }));
    expect(matchEpgChannels(guide, wanted)).toEqual(['CineSky10.br', 'CineSky11.br', '']);
  });

  it('trusts a shared mapping when the id encodes the number', () => {
    const guide = [ch('cine.sky.10', 'Telecine')];
    const wanted = [{ name: 'Cine SKY 10', epgId: 'cine.sky.10' }, { name: 'Cine SKY 10 HD', epgId: 'cine.sky.10' }, { name: 'Cine SKY 11', epgId: 'cine.sky.10' }];
    expect(matchEpgChannels(guide, wanted)).toEqual(['cine.sky.10', 'cine.sky.10', '']);
  });

  it('ESPN / ESPN 2 / ESPN FHD²: ESPN 2 maps only to ESPN 2', () => {
    const guide = [ch('ESPN.br', 'ESPN'), ch('ESPN2.br', 'ESPN 2')];
    expect(matchEpgChannels(guide, [{ name: 'ESPN' }, { name: 'ESPN 2' }, { name: 'ESPN FHD²' }])).toEqual(['ESPN.br', 'ESPN2.br', 'ESPN.br']);
    // Provider gave all three the same id: ESPN 2 still finds its own guide channel.
    expect(matchEpgChannels(guide, ['ESPN', 'ESPN 2', 'ESPN FHD²'].map((name) => ({ name, epgId: 'ESPN.br' })))).toEqual(['ESPN.br', 'ESPN2.br', 'ESPN.br']);
    // Guide has no ESPN 2: show no guide rather than ESPN's.
    expect(matchEpgChannels([ch('ESPN.br', 'ESPN')], ['ESPN', 'ESPN 2'].map((name) => ({ name, epgId: 'ESPN.br' })))).toEqual(['ESPN.br', '']);
  });

  it('leaves unrelated channels sharing an id alone', () => {
    const guide = [ch('Globo.br', 'Globo')];
    expect(matchEpgChannels(guide, ['Globo HD', 'Globo SD'].map((name) => ({ name, epgId: 'Globo.br' })))).toEqual(['Globo.br', 'Globo.br']);
  });
});

describe('a guide id naming another number of the channel family (device test: ESPN showed ESPN 2\'s programmes)', () => {
  const guide: XmltvChannel[] = [
    { id: 'ESPN.br', names: ['ESPN'] },
    { id: 'ESPN2.br', names: ['ESPN 2'] },
    { id: 'ESPN4.br', names: ['ESPN 4'] },
  ];
  it('"ESPN FHD²" given ESPN 2\'s id takes the ESPN guide; ESPN 2 keeps its own', () => {
    const wanted = [{ name: 'ESPN FHD²', epgId: 'ESPN2.br' }, { name: 'ESPN 2 FHD²', epgId: 'ESPN2.br' }];
    expect(matchEpgChannels(guide, wanted)).toEqual(['ESPN.br', 'ESPN2.br']);
  });
  it('without a guide channel of its own name, and ESPN 2 in the list: no guide rather than ESPN 2\'s', () => {
    const wanted = [{ name: 'ESPN FHD²', epgId: 'ESPN2.br' }, { name: 'ESPN 2 HD', epgId: 'ESPN2.br' }];
    expect(matchEpgChannels(guide.slice(1), wanted)).toEqual(['', 'ESPN2.br']);
  });
  it('a channel whose name matches its id is untouched', () => {
    expect(matchEpgChannels(guide, [{ name: 'ESPN 4 HD', epgId: 'ESPN4.br' }])).toEqual(['ESPN4.br']);
    expect(matchEpgChannels(guide, [{ name: 'ESPN', epgId: 'ESPN.br' }])).toEqual(['ESPN.br']);
  });
});

describe('guide ids naming the number with more after it (ESPN2Brasil.br)', () => {
  it('"ESPN FHD²" given "ESPN2Brasil.br" takes "ESPNBrasil.br" when the guide calls it "ESPN"', () => {
    const guide: XmltvChannel[] = [{ id: 'ESPNBrasil.br', names: ['ESPN'] }, { id: 'ESPN2Brasil.br', names: ['ESPN 2 Brasil'] }];
    const wanted = [{ name: 'ESPN FHD²', epgId: 'ESPN2Brasil.br' }, { name: 'ESPN 2 FHD²', epgId: 'ESPN2Brasil.br' }];
    expect(matchEpgChannels(guide, wanted)).toEqual(['ESPNBrasil.br', 'ESPN2Brasil.br']);
  });
  it('no guide channel of its own name: no guide rather than ESPN 2\'s', () => {
    const guide: XmltvChannel[] = [{ id: 'ESPN2Brasil.br', names: ['ESPN 2 Brasil'] }];
    const wanted = [{ name: 'ESPN FHD²', epgId: 'ESPN2Brasil.br' }, { name: 'ESPN 2 HD', epgId: 'ESPN2Brasil.br' }];
    expect(matchEpgChannels(guide, wanted)).toEqual(['', 'ESPN2Brasil.br']);
  });
});

describe('a guide that copies a sibling\'s schedule (device test: "ESPN" carried ESPN 2\'s programmes)', () => {
  const H = 3_600_000, now = Date.UTC(2026, 11, 30, 12);
  const sched = (id: string, titles: string[]) => titles.map((title, k) => ({ channelId: id, title, start: now + k * H, stop: now + (k + 1) * H }));
  const guide: XmltvChannel[] = [{ id: 'ESPN', names: ['ESPN FHD', 'Brasileirão'] }, { id: 'ESPN 2', names: ['ESPN 2 FHD'] }, { id: 'ESPN 4', names: ['ESPN 4'] }];
  const wanted = [{ name: 'ESPN FHD²' }, { name: 'ESPN 2 FHD²' }, { name: 'ESPN 4 FHD' }];
  it('the id naming its channel\'s number keeps the schedule; the copy gives no guide', () => {
    const progs = [...sched('ESPN', ['Bowl', 'Wrexham x Blackburn', 'SportsCenter']), ...sched('ESPN 2', ['Bowl', 'Wrexham x Blackburn', 'SportsCenter']), ...sched('ESPN 4', ['NBA', 'NASCAR', 'NFL'])];
    expect(dropCopiedGuides(['ESPN', 'ESPN 2', 'ESPN 4'], wanted, progs, guide, now)).toEqual(['', 'ESPN 2', 'ESPN 4']);
  });
  it('different schedules, or versions of one channel on two ids: nothing changes', () => {
    const progs = [...sched('ESPN', ['A', 'B', 'C']), ...sched('ESPN 2', ['Bowl', 'Wrexham x Blackburn', 'SportsCenter'])];
    expect(dropCopiedGuides(['ESPN', 'ESPN 2'], wanted.slice(0, 2), progs, guide, now)).toEqual(['ESPN', 'ESPN 2']);
    const same = [...sched('ESPN', ['A', 'B', 'C']), ...sched('ESPN.alt', ['A', 'B', 'C'])];
    expect(dropCopiedGuides(['ESPN', 'ESPN.alt'], [{ name: 'ESPN FHD' }, { name: 'ESPN HD' }], same, [...guide, { id: 'ESPN.alt', names: ['ESPN HD'] }], now)).toEqual(['ESPN', 'ESPN.alt']);
  });
});

it('a copy of the next three programmes is enough, even when later ones differ', () => {
  const H = 3_600_000, now = Date.UTC(2026, 11, 30, 12);
  const sched = (id: string, titles: string[]) => titles.map((title, k) => ({ channelId: id, title, start: now + k * H, stop: now + (k + 1) * H }));
  const guide: XmltvChannel[] = [{ id: 'ESPN', names: ['ESPN FHD'] }, { id: 'ESPN 2', names: ['ESPN 2 FHD'] }];
  const progs = [...sched('ESPN', ['Bowl', 'Wrexham x Blackburn', 'SportsCenter', 'NBA']), ...sched('ESPN 2', ['Bowl', 'Wrexham  x Blackburn', 'SportsCenter', 'NFL'])];
  expect(dropCopiedGuides(['ESPN', 'ESPN 2'], [{ name: 'ESPN FHD²' }, { name: 'ESPN 2 FHD²' }], progs, guide, now)).toEqual(['', 'ESPN 2']);
});

it('a stray stream of the owner\'s number on the copied id keeps the schedule; the others lose it', () => {
  const H = 3_600_000, now = Date.UTC(2026, 11, 30, 12);
  const sched = (id: string, titles: string[]) => titles.map((title, k) => ({ channelId: id, title, start: now + k * H, stop: now + (k + 1) * H }));
  const guide: XmltvChannel[] = [{ id: 'ESPN', names: ['ESPN FHD', 'ESPN 2 SD', 'Brasileirão'] }, { id: 'ESPN 2', names: ['ESPN 2 FHD'] }];
  const progs = [...sched('ESPN', ['Bowl', 'Wrexham x Blackburn', 'SportsCenter']), ...sched('ESPN 2', ['Bowl', 'Wrexham x Blackburn', 'SportsCenter'])];
  const wanted = [{ name: 'ESPN FHD²' }, { name: 'ESPN 2 SD' }, { name: 'ESPN 2 FHD²' }, { name: 'Brasileirão' }];
  expect(dropCopiedGuides(['ESPN', 'ESPN', 'ESPN 2', 'ESPN'], wanted, progs, guide, now)).toEqual(['', 'ESPN', 'ESPN 2', 'ESPN']);
});

it('programmes listed once per stream sharing the id still count as one schedule', () => {
  const H = 3_600_000, now = Date.UTC(2026, 11, 30, 12);
  const sched = (id: string, titles: string[]) => titles.map((title, k) => ({ channelId: id, title, start: now + k * H, stop: now + (k + 1) * H }));
  const guide: XmltvChannel[] = [{ id: 'ESPN', names: ['ESPN FHD'] }, { id: 'ESPN 2', names: ['ESPN 2 FHD'] }];
  const espn = sched('ESPN', ['Bowl', 'Wrexham x Blackburn', 'SportsCenter']);
  const progs = [...espn, ...espn, ...espn, ...sched('ESPN 2', ['Bowl', 'Wrexham x Blackburn', 'SportsCenter'])];
  expect(dropCopiedGuides(['ESPN', 'ESPN 2'], [{ name: 'ESPN FHD²' }, { name: 'ESPN 2 FHD²' }], progs, guide, now)).toEqual(['', 'ESPN 2']);
});
