import { canSeeImages } from './ai-models';

/** At most this many page images go to the model for one answer. */
export const SURFING_MAX_PAGE_VIEWS = 3;

/** Whether Surfing may send page images to this model. The request code and every description use this one rule. */
export function surfingSeesPages(profile: { model: string; vision?: boolean; protocol: string }): boolean {
  return canSeeImages(profile) && profile.protocol !== 'dashscope' && profile.protocol !== 'spark';
}

/**
 * The one description of what Surfing sends to a model service, shown where the reader confirms sending.
 * Text is always sent in full; page images only to a model that can see them, and only the pages it asks for.
 */
export function surfingSendScope(
  profile: { model: string; vision?: boolean; protocol: string } | null | undefined,
): string {
  if (!profile) return '选好服务后，这里会写明发送哪些内容。';
  return surfingSeesPages(profile)
    ? `发送全文的提取文字。回答问题时，如果模型要看图表，还会发送它选的整页图片，每次回答最多 ${SURFING_MAX_PAGE_VIEWS} 页。不上传 PDF 文件本身。`
    : '只发送全文的提取文字，不发送任何图片，所以这个模型看不到图表和公式的画面。不上传 PDF 文件本身。';
}
