import type { AiProfileInput, AiPrompt } from '../shared/ai';
import { selectionPrompt, validateSelectionRequest } from '../shared/selection-assist';

type Generate = (profile: AiProfileInput, prompt: AiPrompt, options: { signal: AbortSignal }) => Promise<string>;

/** One selection request at a time: a new one, or cancel, aborts the one before. */
export class SelectionAssist {
  private running?: { id: string; controller: AbortController };
  constructor(
    private profile: (id: string) => AiProfileInput,
    private generate: Generate,
  ) {}

  async run(input: unknown): Promise<string> {
    const request = validateSelectionRequest(input);
    const profile = this.profile(request.profileId);
    this.running?.controller.abort();
    const controller = new AbortController();
    this.running = { id: request.requestId, controller };
    try {
      const text = (
        await this.generate(profile, selectionPrompt(request.kind, request.text), { signal: controller.signal })
      ).trim();
      if (!text) throw Error('SELECTION_EMPTY_ANSWER');
      return text;
    } finally {
      if (this.running?.controller === controller) this.running = undefined;
    }
  }

  cancel(id?: string) {
    if (!this.running || (id !== undefined && this.running.id !== id)) return;
    this.running.controller.abort();
    this.running = undefined;
  }
}
