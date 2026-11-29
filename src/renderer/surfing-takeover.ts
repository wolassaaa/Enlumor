/**
 * What the reader's own input does to Surfing: scrolling, clicking, turning a page, selecting
 * text, using the toolbar, or leaving the window.
 *
 * Surfing is "ask, then wait". Readers keep reading during the 8 to 15 seconds a model takes,
 * so their input must not throw the question away. It only stops what moves the page by itself
 * (guided reading and the tour), and the answer is kept for when they look back.
 */
export type TakeoverEffect =
  /** Nothing is running that the input could disturb, e.g. local text preparation. */
  | 'none'
  /** A model request is in flight: keep it, stop anything that moves the page. */
  | 'stop-motion'
  /** No request in flight: pause guided reading as before. */
  | 'pause';

export function takeoverEffect(state: { preparing: boolean; requestInFlight: boolean }): TakeoverEffect {
  if (state.requestInFlight) return 'stop-motion';
  if (state.preparing) return 'none';
  return 'pause';
}

export type ArrivalKind = 'answer' | 'route' | 'explanation';

/** The light notice shown when a reply arrives after the reader took over the page. */
export function arrivalNotice(kind: ArrivalKind, hasTour: boolean): string {
  if (kind === 'route') return '探索路线已生成，在下方切入点里。';
  if (kind === 'explanation') return '这一处的讲解已到。';
  return hasTour
    ? '回答已到。你在读别处，所以没有自动跳转；点「带我走一遍」回到原文。'
    : '回答已到，在下方对话里。';
}
