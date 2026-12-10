import { expect, it } from 'vitest';
import { expandEditingView, knownVersions, omitKnownMarks } from '../src/shared/editing-view-delta';
import type { EditingView } from '../src/shared/editing-bridge';

const mark = (id: string, version: number) => ({ id, version, points: [1, 2, 3, 4] }) as any;
const view = (marks: any[]): EditingView =>
  ({
    context: { documentId: 'd' },
    marks,
    legacy: [],
    diagnostics: [],
    history: { undoIds: [], redoIds: [] },
    hasEditingState: true,
  }) as any;

it('omits marks held at the same version, keeps order, and expands back to the same view', () => {
  const before = view([mark('a', 1), mark('b', 1), mark('c', 1)]);
  const after = view([mark('a', 1), mark('c', 2), mark('d', 1)]);
  const delta = omitKnownMarks(after, knownVersions(before));
  expect(delta.marks).toEqual([{ id: 'a', reuse: true }, mark('c', 2), mark('d', 1)]);
  const expanded = expandEditingView(delta, before)!;
  expect(expanded).toEqual(after);
  expect(expanded.marks[0]).toBe(before.marks[0]);
});

it('returns null when a stub has nothing to fill it, and ignores inherited keys', () => {
  expect(expandEditingView({ ...view([]), marks: [{ id: 'x', reuse: true }] }, view([]))).toBeNull();
  const tricky = view([mark('toString', 0), mark('__proto__', 0)]);
  expect(omitKnownMarks(tricky, {}).marks).toEqual(tricky.marks);
});
