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
