/**
 * Space and the arrow keys belong to a walk through an answer only while the reader is using it.
 * Once the reader takes the page back (scroll, click, select) or steps past either end, the keys go
 * back to the page, so Space scrolls and ← no longer pulls the page back to an earlier step.
 */
export type TourKeyAction =
  /** Not a tour key, or the tour does not hold the keys: leave the event alone. */
  | { kind: 'ignore' }
  /** Move to this step and keep the event from the page. */
  | { kind: 'step'; to: number }
  /** Past either end: the walk is over, give the keys and this event back to the page. */
  | { kind: 'release' };

export function tourKeyAction(key: string, tour: { step: number; count: number; holdsKeys: boolean }): TourKeyAction {
  if (!tour.holdsKeys) return { kind: 'ignore' };
  const to = key === ' ' || key === 'ArrowRight' ? tour.step + 1 : key === 'ArrowLeft' ? tour.step - 1 : null;
  if (to === null) return { kind: 'ignore' };
  if (to < 0 || to >= tour.count) return { kind: 'release' };
  return { kind: 'step', to };
}
