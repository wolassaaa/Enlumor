import { describe, expect, it } from 'vitest';
import { arrivalNotice, takeoverEffect } from '../src/renderer/surfing-takeover';

describe('reader input while Surfing works', () => {
  it('keeps an in-flight request and only stops what moves the page', () => {
    expect(takeoverEffect({ preparing: false, requestInFlight: true })).toBe('stop-motion');
    expect(takeoverEffect({ preparing: true, requestInFlight: true })).toBe('stop-motion');
  });
  it('lets local text preparation finish', () => {
    expect(takeoverEffect({ preparing: true, requestInFlight: false })).toBe('none');
  });
  it('pauses guided reading when nothing is in flight', () => {
    expect(takeoverEffect({ preparing: false, requestInFlight: false })).toBe('pause');
  });
  it('tells the reader where a late reply went', () => {
    expect(arrivalNotice('answer', true)).toContain('带我走一遍');
    expect(arrivalNotice('answer', false)).toContain('对话');
    expect(arrivalNotice('route', false)).toContain('切入点');
    expect(arrivalNotice('explanation', false)).toBe('这一处的讲解已到。');
  });
});
