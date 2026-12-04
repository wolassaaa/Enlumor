import type { AiPrompt } from './ai';

/**
 * Translate or say-it-simply for a selection. Only the selected text is sent: no page, no paper, no history.
 * The renderer shows that text before the first send of each document (see SelectionAssistCard).
 */
export type SelectionAssistKind = 'translate' | 'plain';
export type SelectionAssistRequest = {
  requestId: string;
  profileId: string;
  kind: SelectionAssistKind;
  text: string;
  consent: true;
};

/** About two pages of text: enough for a paragraph or a figure caption, not a way to send the paper. */
export const SELECTION_MAX_CHARACTERS = 4000;

const cjk = /[㐀-鿿豈-﫿]/gu,
  latin = /[A-Za-z]/g;

/** Chinese text goes to English; everything else goes to Chinese. */
export function translationTarget(text: string): 'zh' | 'en' {
  const han = text.match(cjk)?.length ?? 0,
    letters = text.match(latin)?.length ?? 0;
  // A Chinese character carries about as much as a short word, so weigh it against letters by four.
  return han * 4 > letters ? 'en' : 'zh';
}

const systems = {
  zh: '你是学术论文的翻译。把用户给出的论文片段翻译成准确、通顺的简体中文。保留公式、符号、变量名和引用编号；专有名词第一次出现时在括号里保留英文。只输出译文，不加解释。',
  en: '你是学术论文的翻译。把用户给出的中文论文片段翻译成准确、自然的英文。保留公式、符号、变量名和引用编号。只输出英文译文，不加解释。',
  plain:
    '你帮刚入门的读者读论文。把用户给出的这段原文用简单的中文重新说一遍，让没学过这个领域的人也能看懂。保留关键术语，第一次出现时用半句话解释它是什么；不要加原文没有的结论或数字；篇幅不超过原文的两倍。只输出改写后的话。',
};

export function selectionPrompt(kind: SelectionAssistKind, text: string): AiPrompt {
  const system = kind === 'plain' ? systems.plain : systems[translationTarget(text)];
  return { system, user: `原文：\n<<<\n${text}\n>>>` };
}

export function validateSelectionRequest(value: unknown): SelectionAssistRequest {
  const v = value as Record<string, unknown> | null;
  const text = typeof v?.text === 'string' ? v.text.trim() : '';
  if (
    !v ||
    typeof v !== 'object' ||
    Object.keys(v).sort().join(',') !== 'consent,kind,profileId,requestId,text' ||
    v.consent !== true ||
    (v.kind !== 'translate' && v.kind !== 'plain') ||
    typeof v.requestId !== 'string' ||
    !/^[\w-]{1,100}$/.test(v.requestId) ||
    typeof v.profileId !== 'string' ||
    !v.profileId ||
    !text ||
    text.length > SELECTION_MAX_CHARACTERS
  )
    throw Error('SELECTION_INVALID_REQUEST');
  return { requestId: v.requestId, profileId: v.profileId, kind: v.kind, text, consent: true };
}
