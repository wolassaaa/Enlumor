/**
 * "问 AI" in the selection toolbar does not send anything by itself. It opens Surfing with the selected
 * text quoted in the question box, so the reader asks about it with the whole paper as context, through
 * Surfing's own send confirmation.
 */

/** Surfing's question box holds 2000 characters; leave room for the reader's own question. */
export const ASK_QUOTE_MAX_CHARACTERS = 1200;
export const ASK_DEFAULT_QUESTION = '这段是什么意思？';

export type SurfingDraft = {
  id: string;
  text: string;
  /** Where the default question starts, so the composer can select it and typing replaces it. */
  questionStart: number;
};

export function selectionDraft(quote: string, pageIndex: number, id: string = crypto.randomUUID()): SurfingDraft {
  const flat = quote.replace(/\s+/g, ' ').trim();
  const cut = flat.length > ASK_QUOTE_MAX_CHARACTERS ? flat.slice(0, ASK_QUOTE_MAX_CHARACTERS).trimEnd() + '……' : flat;
  const lead = `关于第 ${pageIndex + 1} 页的这段原文：\n「${cut}」\n`;
  return { id, text: lead + ASK_DEFAULT_QUESTION, questionStart: lead.length };
}
