import { describe, expect, it } from 'vitest';
import { ASK_DEFAULT_QUESTION, ASK_QUOTE_MAX_CHARACTERS, selectionDraft } from '../src/renderer/ask-selection';

describe('asking Surfing about a selection', () => {
  it('quotes the selection with its page and selects the default question', () => {
    const draft = selectionDraft('Attention weights\n  sum to one.', 2, 'd1');
    expect(draft.id).toBe('d1');
    expect(draft.text).toBe('关于第 3 页的这段原文：\n「Attention weights sum to one.」\n' + ASK_DEFAULT_QUESTION);
    expect(draft.text.slice(draft.questionStart)).toBe(ASK_DEFAULT_QUESTION);
  });
  it('shortens a long selection so the question still fits the 2000-character box', () => {
    const draft = selectionDraft('word '.repeat(1000), 0, 'd2');
    expect(draft.text).toContain('……」');
    expect(draft.text.length).toBeLessThan(ASK_QUOTE_MAX_CHARACTERS + 60);
    expect(draft.text.length).toBeLessThanOrEqual(2000);
  });
});
