import { describe, expect, it } from 'vitest';
import { aiErrorKind, aiErrorMessage } from '../src/shared/ai-error-messages';

describe('error messages a new reader sees', () => {
  it('sorts the four common failures', () => {
    for (const code of ['AI_HTTP_401', 'AI_HTTP_403', 'AI_KEY_REQUIRED']) expect(aiErrorKind(code)).toBe('credential');
    for (const code of ['AI_HTTP_400', 'AI_HTTP_404', 'AI_INVALID_CONFIG']) expect(aiErrorKind(code)).toBe('settings');
    for (const code of ['AI_HTTP_402', 'AI_INSUFFICIENT_BALANCE']) expect(aiErrorKind(code)).toBe('balance');
    expect(aiErrorKind('AI_HTTP_429')).toBe('rate-limit');
    expect(aiErrorKind('AI_REQUEST_FAILED')).toBe('network');
    expect(aiErrorKind('AI_TIMEOUT')).toBe('timeout');
    expect(aiErrorKind('AI_HTTP_503')).toBe('service');
  });
  it('keeps the code for diagnosis and finds it inside an IPC error', () => {
    const message = aiErrorMessage("Error invoking remote method 'surfing:ask': Error: AI_HTTP_402");
    expect(message).toContain('余额不足');
    expect(message).toContain('（AI_HTTP_402）');
  });
  it('leaves other messages alone unless the caller gives a fallback', () => {
    expect(aiErrorMessage('SURFING_PROFILE_CHANGED')).toBe('SURFING_PROFILE_CHANGED');
    expect(aiErrorMessage('AI_INVALID_RESPONSE')).toBe('AI_INVALID_RESPONSE');
    expect(aiErrorMessage('AI_INVALID_RESPONSE', '操作失败')).toBe('操作失败（AI_INVALID_RESPONSE）');
  });
  it('does not mistake a longer code for a known one', () => {
    expect(aiErrorKind('AI_HTTP_4010')).toBeNull();
    expect(aiErrorKind('AI_CONTEXT_OVERFLOW_128000')).toBeNull();
  });
});
