import { describe, expect, it } from 'vitest';
import { SURFING_MAX_PAGE_VIEWS, surfingSeesPages, surfingSendScope } from '../src/shared/surfing-scope';
import { SURFING_AGENT_MAX_VIEWS } from '../src/main/surfing-agent';

describe('what Surfing sends', () => {
  const vision = { model: 'gpt-4o', protocol: 'openai-chat' };
  const text = { model: 'gpt-4o', protocol: 'openai-chat', vision: false };
  it('sends page images only to a model that can see them, never through the native Spark or DashScope protocols', () => {
    expect(surfingSeesPages(vision)).toBe(true);
    expect(surfingSeesPages(text)).toBe(false);
    expect(surfingSeesPages({ ...vision, protocol: 'spark' })).toBe(false);
    expect(surfingSeesPages({ ...vision, protocol: 'dashscope' })).toBe(false);
  });
  it('says so in the one place the reader confirms', () => {
    expect(surfingSendScope(vision)).toContain('整页图片');
    expect(surfingSendScope(vision)).toContain(`最多 ${SURFING_MAX_PAGE_VIEWS} 页`);
    expect(surfingSendScope(text)).toContain('不发送任何图片');
    for (const p of [vision, text]) expect(surfingSendScope(p)).toContain('不上传 PDF 文件本身');
  });
  it('states the same page limit the request code enforces', () => {
    expect(SURFING_AGENT_MAX_VIEWS).toBe(SURFING_MAX_PAGE_VIEWS);
  });
});
