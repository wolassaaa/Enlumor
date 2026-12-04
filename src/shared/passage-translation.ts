import type { AiPrompt } from './ai';
import { translationTarget } from './selection-assist';

/**
 * Paragraph-by-paragraph translation of one page. Only that page's passages are sent, numbered so each
 * translation lands under its own original. The renderer shows what will be sent before the first page.
 */
export type PageTranslationRequest = {
  requestId: string;
  profileId: string;
  passages: { id: string; text: string }[];
  consent: true;
};
export type PassageTranslation = { id: string; text: string };

/** A dense page of a two-column paper is about 6,000 characters; leave room, but not for a whole paper. */
export const PAGE_TRANSLATION_MAX_CHARACTERS = 12000;
const MAX_PASSAGES = 80;

const systems = {
  zh: '你是学术论文的翻译。用户给出一页论文，按段编号，每段以 ⟦编号⟧ 开头。逐段翻译成准确、通顺的简体中文：每段译文也以同样的 ⟦编号⟧ 开头，顺序和数量与原文一致，不合并、不拆分、不省略。保留公式、符号、变量名和引用编号；专有名词第一次出现时在括号里保留英文。只输出译文。',
  en: '你是学术论文的翻译。用户给出一页中文论文，按段编号，每段以 ⟦编号⟧ 开头。逐段翻译成准确、自然的英文：每段译文也以同样的 ⟦编号⟧ 开头，顺序和数量与原文一致，不合并、不拆分、不省略。保留公式、符号、变量名和引用编号。只输出译文。',
};

export function passageTranslationPrompt(passages: { text: string }[]): AiPrompt {
  const target = translationTarget(passages.map((p) => p.text).join(' '));
  return { system: systems[target], user: passages.map((p, i) => `⟦${i + 1}⟧ ${p.text}`).join('\n\n') };
}

export function parsePassageTranslation(answer: string, passages: { id: string }[]): PassageTranslation[] {
  const found = new Map<number, string>();
  const pattern = /⟦(\d+)⟧([\s\S]*?)(?=⟦\d+⟧|$)/g;
  for (const match of answer.matchAll(pattern)) {
    const index = Number(match[1]) - 1,
      text = match[2].trim();
    if (index >= 0 && index < passages.length && text && !found.has(index)) found.set(index, text);
  }
  return [...found].sort(([a], [b]) => a - b).map(([index, text]) => ({ id: passages[index].id, text }));
}

export function validatePassageTranslation(value: unknown): PageTranslationRequest {
  const v = value as Record<string, unknown> | null;
  const list = Array.isArray(v?.passages) ? (v.passages as unknown[]) : [];
  const passages = list.map((p) => {
    const item = p as Record<string, unknown> | null;
    return {
      id: typeof item?.id === 'string' ? item.id : '',
      text: typeof item?.text === 'string' ? item.text.trim() : '',
    };
  });
  const total = passages.reduce((sum, p) => sum + p.text.length, 0);
  if (
    !v ||
    Object.keys(v).sort().join(',') !== 'consent,passages,profileId,requestId' ||
    v.consent !== true ||
    typeof v.requestId !== 'string' ||
    !/^[\w-]{1,100}$/.test(v.requestId) ||
    typeof v.profileId !== 'string' ||
    !v.profileId ||
    !passages.length ||
    passages.length > MAX_PASSAGES ||
    passages.some((p) => !p.id || p.id.length > 200 || !p.text) ||
    new Set(passages.map((p) => p.id)).size !== passages.length ||
    total > PAGE_TRANSLATION_MAX_CHARACTERS
  )
    throw Error('PAGE_TRANSLATION_INVALID');
  return { requestId: v.requestId, profileId: v.profileId, passages, consent: true };
}
