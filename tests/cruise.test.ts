import { it, expect } from 'vitest';
import { initialCruise, cruiseReducer, type CruiseState } from '../src/shared/cruise';
const block = (n: number) => ({
  id: 'b' + n,
  documentId: 'doc',
  fingerprint: 'f',
  pageIndex: 0,
  quote: 'source' + n,
  quads: [[1, 10, 20, 10, 1, 1, 20, 1]],
});
const ready = () =>
  cruiseReducer(cruiseReducer(initialCruise(), { type: 'load' }), {
    type: 'loaded',
    blocks: [block(1), block(2)],
    index: 0,
  });
it('starts idle, loads then locates ready without inventing explanations', () => {
  expect(initialCruise().status).toBe('idle');
  expect(ready()).toMatchObject({ status: 'ready', index: 0, text: '' });
});
it('ignores rapid duplicate explain and old request deltas', () => {
  let s = cruiseReducer(ready(), {
    type: 'explain',
    requestId: 'one',
    source: { profileId: 'p', model: 'm', name: 'local' },
  });
  expect(
    cruiseReducer(s, { type: 'explain', requestId: 'two', source: { profileId: 'p', model: 'm', name: 'local' } }),
  ).toEqual(s);
  expect(cruiseReducer(s, { type: 'text', event: { requestId: 'old', type: 'delta', text: 'wrong' } })).toEqual(s);
  s = cruiseReducer(s, { type: 'text', event: { requestId: 'one', type: 'delta', text: 'real' } });
  expect(s.text).toBe('real');
});
it('pause cancels identity, retains partial text, and rejects late success', () => {
  let s = cruiseReducer(ready(), {
    type: 'explain',
    requestId: 'one',
    source: { profileId: 'p', model: 'm', name: 'local' },
  });
  s = cruiseReducer(s, { type: 'text', event: { requestId: 'one', type: 'delta', text: 'partial' } });
  s = cruiseReducer(s, { type: 'pause', reason: '手动接管' });
  expect(s).toMatchObject({ status: 'paused', requestId: null, text: 'partial' });
  expect(cruiseReducer(s, { type: 'text', event: { requestId: 'one', type: 'done' } })).toEqual(s);
});
it('only completed results enter cache and keep their original model source', () => {
  let s = cruiseReducer(ready(), {
    type: 'explain',
    requestId: 'one',
    source: { profileId: 'p', model: 'm', name: 'local' },
  });
  s = cruiseReducer(s, { type: 'text', event: { requestId: 'one', type: 'delta', text: 'answer' } });
  s = cruiseReducer(s, { type: 'text', event: { requestId: 'one', type: 'done' } });
  expect(s.results.b1).toMatchObject({ text: 'answer', source: { model: 'm' } });
  s = cruiseReducer(s, { type: 'move', index: 1 });
  expect(s.text).toBe('');
  s = cruiseReducer(s, { type: 'move', index: 0 });
  expect(s.text).toBe('answer');
  expect(s.requestId).toBeNull();
});
it('error preserves block and retry; loading/paused old events never alter new blocks', () => {
  let s = cruiseReducer(ready(), {
    type: 'explain',
    requestId: 'one',
    source: { profileId: 'p', model: 'm', name: 'local' },
  });
  s = cruiseReducer(s, { type: 'text', event: { requestId: 'one', type: 'error', code: 'AI_TIMEOUT' } });
  expect(s).toMatchObject({ status: 'error', index: 0, error: 'AI_TIMEOUT' });
  s = cruiseReducer(s, { type: 'move', index: 1 });
  expect(cruiseReducer(s, { type: 'text', event: { requestId: 'one', type: 'delta', text: 'bad' } })).toEqual(s);
  expect(cruiseReducer(s, { type: 'finish' }).status).toBe('finished');
  expect(cruiseReducer(s, { type: 'stop' }).status).toBe('idle');
});
it('invalid moves are ignored; empty pages have no fabricated block', () => {
  const s = ready();
  expect(cruiseReducer(s, { type: 'move', index: -1 })).toEqual(s);
  expect(cruiseReducer(s, { type: 'move', index: 2 })).toEqual(s);
  expect(cruiseReducer(s, { type: 'loaded', blocks: [], index: 0 })).toMatchObject({
    status: 'ready',
    blocks: [],
    text: '',
  });
});

it('restores legacy auto finished as paused without explaining or replacing original model results', () => {
  const b = block(1),
    results = {
      b1: { text: 'Legacy explanation', source: { profileId: 'old', name: 'Old service', model: 'original-model' } },
    };
  const restored = cruiseReducer(initialCruise(), {
    type: 'restore',
    session: {
      documentId: 'doc',
      fingerprint: 'f',
      block: b,
      profileId: 'old',
      mode: 'auto',
      pace: 'fast',
      status: 'finished',
      results,
    },
    blocks: [b, block(2)],
  });
  expect(restored).toMatchObject({
    status: 'paused',
    index: 0,
    text: 'Legacy explanation',
    source: { model: 'original-model' },
    results,
    requestId: null,
  });
});
