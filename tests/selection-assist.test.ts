import { describe, expect, it, vi } from 'vitest';
import {
  SELECTION_MAX_CHARACTERS,
  selectionPrompt,
  translationTarget,
  validateSelectionRequest,
} from '../src/shared/selection-assist';
import { SelectionAssist } from '../src/main/selection-assist';

const request = (extra: object = {}) => ({
  requestId: 'r1',
  profileId: 'p1',
  kind: 'translate',
  text: 'Attention is all you need.',
  consent: true,
  ...extra,
});

describe('translation direction', () => {
  it('translates English into Chinese and Chinese into English', () => {
    expect(translationTarget('The model attends to every token.')).toBe('zh');
    expect(translationTarget('模型会关注每一个词元。')).toBe('en');
  });
  it('treats mostly-English text with a few Chinese characters as English', () => {
    expect(translationTarget('We call this 注意力 because the weights sum to one across positions.')).toBe('zh');
  });
});

describe('prompts', () => {
  it('sends only the selected text, inside the user message', () => {
    const prompt = selectionPrompt('translate', 'Attention is all you need.');
    expect(prompt.user).toContain('Attention is all you need.');
    expect(prompt.system).toMatch(/中文/);
    expect(prompt.turns).toBeUndefined();
  });
  it('asks for plain Chinese when explaining simply', () => {
    const prompt = selectionPrompt('plain', 'The softmax normalises the scaled dot products.');
    expect(prompt.system).toMatch(/简单|通俗/);
    expect(prompt.user).toContain('The softmax normalises the scaled dot products.');
  });
  it('explains terms and role, and says when the selection alone cannot tell', () => {
    const prompt = selectionPrompt('explain', 'We scale the dot products by 1/sqrt(d_k).');
    expect(prompt.system).toMatch(/术语/);
    expect(prompt.system).toMatch(/只看这段看不出/);
    expect(prompt.system).toMatch(/背景：/);
    expect(prompt.user).toContain('We scale the dot products by 1/sqrt(d_k).');
    expect(prompt.turns).toBeUndefined();
  });
});

describe('request validation', () => {
  it('accepts a well-formed request and trims the text', () => {
    expect(validateSelectionRequest(request({ text: '  word  ' }))).toEqual(request({ text: 'word' }));
  });
  it('accepts all three kinds', () => {
    for (const kind of ['translate', 'plain', 'explain'])
      expect(validateSelectionRequest(request({ kind })).kind).toBe(kind);
  });
  it.each([
    ['no consent', { consent: false }],
    ['unknown kind', { kind: 'summarise' }],
    ['empty text', { text: '   ' }],
    ['too long', { text: 'x'.repeat(SELECTION_MAX_CHARACTERS + 1) }],
    ['bad id', { requestId: 'a b' }],
    ['extra field', { document: 'whole paper' }],
  ])('rejects %s', (_label, extra) => {
    expect(() => validateSelectionRequest(request(extra))).toThrow('SELECTION_INVALID_REQUEST');
  });
});

describe('SelectionAssist', () => {
  it('generates with the chosen profile and returns the text', async () => {
    const generate = vi.fn(async () => '注意力就是你所需要的一切。');
    const assist = new SelectionAssist((id) => ({ id }) as any, generate);
    await expect(assist.run(request())).resolves.toBe('注意力就是你所需要的一切。');
    expect(generate).toHaveBeenCalledWith(
      { id: 'p1' },
      expect.objectContaining({ user: expect.stringContaining('Attention is all you need.') }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
  it('cancel aborts the running request and a new request replaces the old one', async () => {
    const signals: AbortSignal[] = [];
    const generate = vi.fn(
      (_p: unknown, _q: unknown, o: { signal: AbortSignal }) =>
        new Promise<string>((_resolve, reject) => {
          signals.push(o.signal);
          o.signal.addEventListener('abort', () => reject(Error('AI_CANCELED')));
        }),
    );
    const assist = new SelectionAssist((id) => ({ id }) as any, generate as any);
    const first = assist.run(request());
    const second = assist.run(request({ requestId: 'r2' }));
    await expect(first).rejects.toThrow('AI_CANCELED');
    expect(signals[0].aborted).toBe(true);
    assist.cancel('r2');
    await expect(second).rejects.toThrow('AI_CANCELED');
  });
  it('returns an empty answer as an error', async () => {
    const assist = new SelectionAssist(
      (id) => ({ id }) as any,
      async () => '   ',
    );
    await expect(assist.run(request())).rejects.toThrow('SELECTION_EMPTY_ANSWER');
  });
});
