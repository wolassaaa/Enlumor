import { expect, it } from 'vitest';
import { projectEditingView } from '../src/renderer/editing-view';
import type { EditingView } from '../src/shared/editing-bridge';
it('projects independent origin, hidden, unretained, native vertices and separate placement without mutation', () => {
  const quad = [10, 50, 40, 60, 12, 40, 42, 50];
  const view: EditingView = {
    context: { documentId: 'd', fingerprint: 'a'.repeat(64), revision: 1 },
    marks: [
      {
        id: 'a',
        documentId: 'd',
        fingerprint: 'a'.repeat(64),
        pageIndex: 0,
        type: 'note',
        quote: 'source',
        quads: [quad],
        color: '#123456',
        note: 'n',
        origin: { kind: 'ai', id: 'bot', sessionId: 'ai' },
        retained: false,
        visible: false,
        version: 3,
        anchorId: 'source',
        placement: { dx: 10, dy: 20 },
      },
    ],
    legacy: [],
    diagnostics: [],
    history: { undoIds: [], redoIds: [] },
    hasEditingState: true,
  };
  const before = structuredClone(view);
  const [mark] = projectEditingView(view);
  expect(mark).toMatchObject({
    origin: { kind: 'ai' },
    visible: false,
    retained: false,
    editable: true,
    placement: { dx: 10, dy: 20 },
    quads: [quad],
  });
  expect(mark).not.toHaveProperty('author');
  expect(view).toEqual(before);
  mark.quads[0][0] = 999;
  expect(view).toEqual(before);
});
it('suppresses duplicate converted legacy ID and preserves failed legacy readonly', () => {
  const a: any = {
    id: 'old',
    documentId: 'd',
    fingerprint: 'a'.repeat(64),
    pageIndex: 0,
    type: 'highlight',
    quote: 'old',
    quads: [[0, 10, 10, 10, 0, 0, 10, 0]],
    color: '#123456',
    note: '',
    author: 'user',
  };
  const v: any = {
    context: { documentId: 'd' },
    marks: [
      {
        ...a,
        origin: { kind: 'user', id: 'u' },
        visible: true,
        retained: true,
        version: 1,
        anchorId: 'a',
        placement: { dx: 0, dy: 0 },
      },
    ],
    legacy: [
      { legacyId: 'old', annotation: a, inputDigest: 'd', status: 'readonly', reason: 'x' },
      {
        legacyId: 'bad',
        annotation: { ...a, id: 'bad' },
        inputDigest: 'e',
        status: 'readonly',
        reason: 'ANCHOR_NOT_FOUND',
      },
    ],
  };
  const marks = projectEditingView(v);
  expect(marks.map((m) => m.id)).toEqual(['old', 'bad']);
  expect(marks[1]).toMatchObject({ editable: false, reason: 'ANCHOR_NOT_FOUND', version: null, anchorId: null });
});
