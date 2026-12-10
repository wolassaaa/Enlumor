import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { aiErrorKind, aiErrorMessage } from '../src/shared/ai-error-messages';
it('probe: the Surfing panel and the settings page both use aiErrorMessage; the old ladder is gone', () => {
  for (const f of ['src/renderer/SurfingPanel.tsx', 'src/renderer/model-settings.tsx']) expect(readFileSync(f, 'utf8')).toMatch(/aiErrorMessage\(/);
  expect(readFileSync('src/renderer/model-settings.tsx', 'utf8')).not.toContain('密钥未填写或未通过认证');
});
it('stress: messages are Chinese, keep the exact code, and differ by kind', () => {
  const seen = new Set<string>();
  for (const code of ['AI_HTTP_401', 'AI_HTTP_402', 'AI_HTTP_429', 'AI_REQUEST_FAILED', 'AI_TIMEOUT', 'AI_HTTP_404', 'AI_HTTP_502']) {
    const m = aiErrorMessage(`Error invoking remote method 'x': Error: ${code}`);
    expect(m).toMatch(/[\u4e00-\u9fff]/);
    expect(m.endsWith(`（${code}）`)).toBe(true);
    seen.add(m.replace(/（.*）$/, ''));
  }
  expect(seen.size).toBe(7);
  expect(aiErrorKind('no code here')).toBeNull();
  expect(aiErrorMessage('')).toBe('');
});
