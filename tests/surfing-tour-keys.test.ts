import { describe, expect, it } from 'vitest';
import { tourKeyAction } from '../src/renderer/surfing-tour-keys';

describe('tour keys', () => {
  const held = { step: 1, count: 3, holdsKeys: true };
  it('steps with Space, → and ← while the tour holds the keys', () => {
    expect(tourKeyAction(' ', held)).toEqual({ kind: 'step', to: 2 });
    expect(tourKeyAction('ArrowRight', held)).toEqual({ kind: 'step', to: 2 });
    expect(tourKeyAction('ArrowLeft', held)).toEqual({ kind: 'step', to: 0 });
  });
  it('leaves other keys to the page', () => {
    expect(tourKeyAction('ArrowDown', held)).toEqual({ kind: 'ignore' });
    expect(tourKeyAction('PageDown', held)).toEqual({ kind: 'ignore' });
  });
  it('gives the keys back past either end', () => {
    expect(tourKeyAction(' ', { step: 2, count: 3, holdsKeys: true })).toEqual({ kind: 'release' });
    expect(tourKeyAction('ArrowLeft', { step: 0, count: 3, holdsKeys: true })).toEqual({ kind: 'release' });
  });
  it('does nothing once the reader has taken the page back', () => {
    expect(tourKeyAction('ArrowLeft', { ...held, holdsKeys: false })).toEqual({ kind: 'ignore' });
    expect(tourKeyAction(' ', { ...held, holdsKeys: false })).toEqual({ kind: 'ignore' });
  });
});
