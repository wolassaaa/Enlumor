import type { AiProfileInput, AiPrompt } from '../shared/ai';
import { selectionPrompt, validateSelectionRequest } from '../shared/selection-assist';
import {
  parsePassageTranslation,
  passageTranslationPrompt,
  validatePassageTranslation,
  type PassageTranslation,
} from '../shared/passage-translation';

type Generate = (profile: AiProfileInput, prompt: AiPrompt, options: { signal: AbortSignal }) => Promise<string>;

/**
 * Short reading help that sends only what the reader pointed at: a selection (translate, say simply) or
 * one page's passages (paragraph-by-paragraph translation). One request at a time: a new one, or cancel,
 * aborts the one before.
 */
export class SelectionAssist {
  private running?: { id: string; controller: AbortController };
  constructor(
    private profile: (id: string) => AiProfileInput,
    private generate: Generate,
  ) {}

  async run(input: unknown): Promise<string> {
    const request = validateSelectionRequest(input);
    const text = (
      await this.ask(request.requestId, request.profileId, selectionPrompt(request.kind, request.text))
    ).trim();
    if (!text) throw Error('SELECTION_EMPTY_ANSWER');
    return text;
  }

  async translatePage(input: unknown): Promise<PassageTranslation[]> {
    const request = validatePassageTranslation(input);
    const answer = await this.ask(request.requestId, request.profileId, passageTranslationPrompt(request.passages));
    const translated = parsePassageTranslation(answer, request.passages);
    if (!translated.length) throw Error('PAGE_TRANSLATION_EMPTY');
    return translated;
  }

  cancel(id?: string) {
    if (!this.running || (id !== undefined && this.running.id !== id)) return;
    this.running.controller.abort();
    this.running = undefined;
  }

  private async ask(id: string, profileId: string, prompt: AiPrompt) {
    const profile = this.profile(profileId);
    this.running?.controller.abort();
    const controller = new AbortController();
    this.running = { id, controller };
    try {
      return await this.generate(profile, prompt, { signal: controller.signal });
    } finally {
      if (this.running?.controller === controller) this.running = undefined;
    }
  }
}
