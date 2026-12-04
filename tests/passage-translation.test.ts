import { describe, expect, it, vi } from 'vitest';
import {
  PAGE_TRANSLATION_MAX_CHARACTERS,
  parsePassageTranslation,
  passageTranslationPrompt,
  validatePassageTranslation,
} from '../src/shared/passage-translation';
import { SelectionAssist } from '../src/main/selection-assist';

const passages = [
  { id: 'b1', text: 'Attention weights sum to one.' },
  { id: 'b2', text: 'Each head attends to a different subspace.' },
];
const request = (extra: object = {}) => ({ requestId: 'r1', profileId: 'p1', passages, consent: true, ...extra });

describe('page translation prompt', () => {
  it('numbers each passage so the answer can be matched back', () => {
    const prompt = passageTranslationPrompt(passages);
    expect(prompt.user).toBe('⟦1⟧ Attention weights sum to one.\n\n⟦2⟧ Each head attends to a different subspace.');
    expect(prompt.system).toMatch(/⟦编号⟧/);
    expect(prompt.system).toMatch(/简体中文/);
  });
  it('translates a Chinese page into English', () => {
    expect(passageTranslationPrompt([{ text: '注意力权重之和为一。' }]).system).toMatch(/英文/);
  });
});

describe('parsing the answer', () => {
  it('maps numbered segments back to passage ids', () => {
    expect(parsePassageTranslation('⟦1⟧ 注意力权重之和为一。\n\n⟦2⟧ 每个头关注不同的子空间。', passages)).toEqual([
      { id: 'b1', text: '注意力权重之和为一。' },
      { id: 'b2', text: '每个头关注不同的子空间。' },
    ]);
  });
  it('ignores text before the first marker, unknown numbers and empty segments', () => {
    expect(parsePassageTranslation('好的：\n⟦2⟧ 第二段\n⟦7⟧ 多出来的\n⟦1⟧   ', passages)).toEqual([
      { id: 'b2', text: '第二段' },
    ]);
  });
  it('keeps the first answer when a number repeats', () => {
    expect(parsePassageTranslation('⟦1⟧ 甲\n⟦1⟧ 乙', passages)).toEqual([{ id: 'b1', text: '甲' }]);
  });
});

describe('validation', () => {
  it('accepts a page and trims passage text', () => {
    expect(validatePassageTranslation(request({ passages: [{ id: 'b1', text: ' a ' }] })).passages).toEqual([
      { id: 'b1', text: 'a' },
    ]);
  });
  it.each([
    ['no consent', { consent: false }],
    ['no passages', { passages: [] }],
    ['too much text', { passages: [{ id: 'b1', text: 'x'.repeat(PAGE_TRANSLATION_MAX_CHARACTERS + 1) }] }],
    ['duplicate ids', { passages: [passages[0], passages[0]] }],
    ['an extra field', { document: 'all' }],
  ])('rejects %s', (_label, extra) => {
    expect(() => validatePassageTranslation(request(extra))).toThrow('PAGE_TRANSLATION_INVALID');
  });
});

describe('SelectionAssist.translatePage', () => {
  it('sends the numbered page and returns what it could match', async () => {
    const generate = vi.fn(async (..._args: unknown[]) => '⟦1⟧ 注意力权重之和为一。\n⟦2⟧ 每个头关注不同的子空间。');
    const assist = new SelectionAssist((id) => ({ id }) as any, generate);
    await expect(assist.translatePage(request())).resolves.toEqual([
      { id: 'b1', text: '注意力权重之和为一。' },
      { id: 'b2', text: '每个头关注不同的子空间。' },
    ]);
    expect(generate.mock.calls[0][1]).toMatchObject({ user: expect.stringContaining('⟦2⟧ Each head') });
  });
  it('fails when nothing in the answer matches', async () => {
    const assist = new SelectionAssist(
      (id) => ({ id }) as any,
      async () => 'Sorry.',
    );
    await expect(assist.translatePage(request())).rejects.toThrow('PAGE_TRANSLATION_EMPTY');
  });
});
