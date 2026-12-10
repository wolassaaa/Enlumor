import type { EditMark } from './editing-commands';
import type { EditingView } from './editing-bridge';

/**
 * After an edit the renderer asks for the view again. On a page with a thousand ink strokes the full view is
 * megabytes of points, and copying it across IPC blocks the page. The renderer sends the versions it already
 * holds; marks still at that version come back as stubs and are filled from the renderer's previous view.
 */
export type ReusedMark = { id: string; reuse: true };
export type EditingViewDelta = Omit<EditingView, 'marks'> & { marks: (EditMark | ReusedMark)[] };
export type KnownVersions = Record<string, number>;

export const MAX_KNOWN_MARKS = 100_000;

export function isReused(mark: EditMark | ReusedMark): mark is ReusedMark {
  return (mark as ReusedMark).reuse === true;
}

/** Main side: replace marks the renderer already has, at the same version, with stubs. Order is kept. */
export function omitKnownMarks(view: EditingView, known: KnownVersions): EditingViewDelta {
  return {
    ...view,
    marks: view.marks.map((m) =>
      Object.hasOwn(known, m.id) && known[m.id] === m.version ? { id: m.id, reuse: true as const } : m,
    ),
  };
}

/** Renderer side: rebuild the full view. Null when a stub has nothing to fill it, so the caller fetches in full. */
export function expandEditingView(delta: EditingViewDelta, previous: EditingView): EditingView | null {
  const prior = new Map(previous.marks.map((m) => [m.id, m]));
  const marks: EditMark[] = [];
  for (const m of delta.marks) {
    if (!isReused(m)) {
      marks.push(m);
      continue;
    }
    const old = prior.get(m.id);
    if (!old) return null;
    marks.push(old);
  }
  return { ...delta, marks };
}

export function knownVersions(view: EditingView): KnownVersions {
  return Object.fromEntries(view.marks.map((m) => [m.id, m.version]));
}
