import { Resource } from './resource';

describe('Resource', () => {
  it('a forced reload during a running load runs again afterwards (newest inputs win)', async () => {
    let source = 'A';
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let calls = 0;
    const res = new Resource(async () => { calls++; const seen = source; if (calls === 1) await gate; return seen; });
    const first = res.load();
    source = 'B';            // inputs change while the first load is still reading
    void res.load(true);     // e.g. a source was toggled
    release();
    await first;
    await vi.waitFor(() => expect(res.getSnapshot()).toMatchObject({ status: 'success', data: 'B' }));
    expect(calls).toBe(2);
  });

  it('does not reload when nothing forced it', async () => {
    let calls = 0;
    const res = new Resource(async () => ++calls);
    await res.load(); await res.load();
    expect(calls).toBe(1);
  });
});

describe('Resource.settled (start-up: never judge a read that is still pending)', () => {
  it('waits for a forced reload queued behind the first read (e.g. the logo directory or a start-up sync)', async () => {
    let n = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const r = new Resource(async () => { n++; if (n === 2) await gate; return `read ${n}`; });
    const first = r.load(true);
    void r.load(true); // a source / logo change during the first read queues another
    await first;
    // What the splash used to judge: not "success" (so not ok) and no error either → "stored data could not be read".
    expect(r.getSnapshot().status).toBe('loading');
    const done = r.settled();
    release();
    await done;
    expect(r.getSnapshot()).toMatchObject({ status: 'success', data: 'read 2' });
  });
});
