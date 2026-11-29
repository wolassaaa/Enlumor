import type { AiImage, AiProfileInput, AiPrompt, AiTurn, AiUsage } from '../shared/ai';
import { profileMaxOutput, withMaxOutput } from '../shared/ai-models';
import { surfingSeesPages } from '../shared/surfing-scope';
import {
  SURFING_AGENT_MAX_STEPS,
  SURFING_AGENT_MAX_VIEWS,
  parseSurfingAgentStep,
  runSurfingAgentActions,
  surfingAgentInstructions,
} from './surfing-agent';
import type { CommandContext } from '../shared/document-commands';
import { SURFING_MAX_PROMPT_CHARACTERS, type SurfingContext } from '../shared/surfing-context';
import {
  SURFING_DEPTH_GUIDE,
  SURFING_PROMPT_VERSION,
  SURFING_QUESTION_SYSTEM,
  SURFING_STOP_SYSTEM,
  surfingSystemHash,
} from './surfing-prompts';
import {
  classifySurfingFailure,
  loggableParameters,
  type SurfingRunRecord,
  type SurfingRunStep,
} from './surfing-run-log';
import {
  SURFING_READER_LANGUAGE,
  buildSurfingRoutePrompt,
  parseSurfingRoute,
  type SurfingRoute,
  type SurfingStop,
} from '../shared/surfing-route';
export type SurfingRouteRequest = { requestId: string; profileId: string; context: CommandContext; consent: true };
export type SurfingDepth = 'concise' | 'standard' | 'detailed';
export type SurfingExplainRequest = SurfingRouteRequest & { stopIndex: number; depth?: SurfingDepth };
// How long an explanation is, chosen by the reader independently of how fast guided reading moves.

export type SurfingAskRequest = SurfingRouteRequest & { question: string; pageIndex: number };
/** One step of the path to an answer: what this place in the paper shows, where it is, and whether to look closer. */
export type SurfingTourStep = { text: string; passageId: string; zoom?: 'width' | 'page' | 'in' };
/** steps appear only on answers to the reader's questions; explanations of route stops (which are saved) never carry them. */
export type SurfingExplanation = { text: string; passageIds: string[]; steps?: SurfingTourStep[] };
export type SurfingRouteEvent =
  | { requestId: string; type: 'answer'; question: string; explanation: SurfingExplanation }
  | { requestId: string; type: 'route'; route: SurfingRoute }
  | { requestId: string; type: 'explanation'; stopIndex: number; explanation: SurfingExplanation }
  | { requestId: string; type: 'error'; code: string }
  | { requestId: string; type: 'step'; note: string }
  | { requestId: string; type: 'thinking' };
export type SurfingRequestPorts = {
  getContext: () => CommandContext | null;
  /** Host loads trusted PDF text, never accepts renderer-supplied passages or paths. */
  load: (context: CommandContext, signal: AbortSignal) => Promise<SurfingContext>;
  profile: (id: string) => { profile: AiProfileInput; contextWindowTokens: number };
  /** Includes protocol message framing; null means tokenizer/capacity is not established. */
  measureInputTokens: (
    profile: AiProfileInput,
    prompt: AiPrompt,
    signal: AbortSignal,
  ) => number | null | Promise<number | null>;
  generate: (
    profile: AiProfileInput,
    prompt: AiPrompt,
    options: {
      signal: AbortSignal;
      onDelta: (text: string) => void;
      onThinking?: () => void;
      onUsage?: (usage: AiUsage) => void;
    },
  ) => Promise<string>;
  emit: (event: SurfingRouteEvent) => void;
  /** Receives one local diagnostics record per request (see surfing-run-log); absent in tests that do not care. */
  record?: (run: SurfingRunRecord) => void;
  /** Renders one page of the verified original for a model that can see images. */
  renderPage?: (context: CommandContext, pageIndex: number, signal: AbortSignal) => Promise<AiImage>;
};
/** The app's own validation reason, cut before anything quoted from the model's reply. */
const violationOf = (message: string) =>
  message
    .replace(/^SURFING_INVALID_ROUTE:? ?/, '')
    .split(/["{[]/)[0]
    .trim()
    .slice(0, 160) || 'SURFING_INVALID_ROUTE';
const same = (a: CommandContext | null, b: CommandContext) =>
  !!a && a.documentId === b.documentId && a.fingerprint === b.fingerprint && a.revision === b.revision;
const publicErrors = new Set([
  'SURFING_SOURCE_INVALID',
  'SURFING_INVALID_ROUTE',
  'SURFING_CAPACITY_UNKNOWN',
  'SURFING_CONTEXT_TOO_LARGE',
  'SURFING_NO_TEXT',
  'AI_TIMEOUT',
  'AI_AUTH',
  'AI_RATE_LIMIT',
  'AI_NETWORK',
  'AI_CANCELED',
  'AI_INCOMPLETE',
  'AI_RESPONSE_TOO_LARGE',
  'AI_HTTP_400',
  'AI_HTTP_401',
  'AI_HTTP_403',
  'AI_HTTP_404',
  'AI_HTTP_408',
  'AI_HTTP_413',
  'AI_HTTP_429',
  'AI_HTTP_402',
  'AI_HTTP_422',
  'AI_INSUFFICIENT_BALANCE',
  'AI_HTTP_500',
  'AI_HTTP_502',
  'AI_HTTP_503',
  'AI_HTTP_504',
  'AI_REQUEST_FAILED',
  'AI_CANCELLED',
  'AI_KEY_REQUIRED',
  'AI_INVALID_CONFIG',
  'AI_INVALID_PROMPT',
  'AI_INVALID_RESPONSE',
  'AI_PROTOCOL_NOT_READY',
  'AI_REMOTE_ERROR',
  'SURFING_UNSUPPORTED_GEOMETRY',
  'SOURCE_CHANGED',
  'SOURCE_MISSING',
  'PASSWORD_REQUIRED',
]);
/** A bounded route request, not a general-purpose prompt or model-action IPC. */
export class SurfingRequests {
  private conversation:
    | { context: CommandContext; profileId: string; turns: { question: string; answer: SurfingExplanation }[] }
    | undefined;
  private lastRoute?: { context: CommandContext; profileId: string; route: SurfingRoute };
  private active?: { id: string; controller: AbortController };
  constructor(private ports: SurfingRequestPorts) {}
  cancel(id?: string) {
    if (this.active && (!id || this.active.id === id)) {
      this.active.controller.abort();
      this.active = undefined;
    }
  }
  async start(value: SurfingRouteRequest): Promise<void> {
    return this.execute(value);
  }
  async explain(value: SurfingExplainRequest): Promise<void> {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      ![
        'consent,context,profileId,requestId,stopIndex',
        'consent,context,depth,profileId,requestId,stopIndex',
      ].includes(Object.keys(value).sort().join(',')) ||
      (value.depth !== undefined && !(value.depth in SURFING_DEPTH_GUIDE)) ||
      !Number.isInteger(value.stopIndex) ||
      value.stopIndex < 0 ||
      value.stopIndex > 4
    )
      throw Error('SURFING_INVALID_REQUEST');
    const saved = this.lastRoute;
    if (
      !saved ||
      !same(saved.context, value.context) ||
      saved.profileId !== value.profileId ||
      !saved.route.stops[value.stopIndex]
    )
      throw Error('SURFING_ROUTE_REQUIRED');
    const { stopIndex, depth, ...request } = value;
    return this.execute(request, {
      index: stopIndex,
      stop: structuredClone(saved.route.stops[stopIndex]),
      depth: depth ?? 'standard',
    });
  }
  async ask(value: SurfingAskRequest): Promise<void> {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== 'consent,context,pageIndex,profileId,question,requestId' ||
      typeof value.question !== 'string' ||
      !value.question.trim() ||
      value.question.length > 2000 ||
      !Number.isInteger(value.pageIndex) ||
      value.pageIndex < 0
    )
      throw Error('SURFING_INVALID_REQUEST');
    const { question, pageIndex, ...request } = value;
    return this.execute(request, undefined, { question: question.trim(), pageIndex });
  }
  restoreRoute(context: CommandContext, profileId: string, route: SurfingRoute, snapshot: SurfingContext) {
    if (!same(this.ports.getContext(), context) || !same(snapshot.context, context)) throw Error('SURFING_STALE');
    const validated = parseSurfingRoute(JSON.stringify(route), snapshot);
    this.cancel();
    this.lastRoute = { context: { ...context }, profileId, route: validated };
  }
  reset() {
    this.cancel();
    this.lastRoute = undefined;
    this.conversation = undefined;
  }
  private async execute(
    value: SurfingRouteRequest,
    selection?: { index: number; stop: SurfingStop; depth: SurfingDepth },
    question?: { question: string; pageIndex: number },
  ): Promise<void> {
    const c = value?.context;
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== 'consent,context,profileId,requestId' ||
      value.consent !== true ||
      typeof value.requestId !== 'string' ||
      !/^[\w-]{1,100}$/.test(value.requestId) ||
      typeof value.profileId !== 'string' ||
      !/^[\w-]{1,100}$/.test(value.profileId) ||
      !c ||
      typeof c !== 'object' ||
      Array.isArray(c) ||
      Object.keys(c).sort().join(',') !== 'documentId,fingerprint,revision' ||
      typeof c.documentId !== 'string' ||
      !c.documentId ||
      c.documentId.length > 100 ||
      typeof c.fingerprint !== 'string' ||
      !c.fingerprint ||
      c.fingerprint.length > 128 ||
      !Number.isSafeInteger(c.revision) ||
      c.revision < 0
    )
      throw Error('SURFING_INVALID_REQUEST');
    const input = structuredClone(value);
    if (!selection && !question) this.lastRoute = undefined;
    this.cancel();
    const job = (this.active = { id: input.requestId, controller: new AbortController() });
    // The local run record: filled in as the request goes, written once at the end whatever the outcome.
    const started = Date.now(),
      runSteps: SurfingRunStep[] = [];
    let run: Omit<SurfingRunRecord, 'outcome' | 'repaired' | 'durationMs' | 'steps' | 'at' | 'version'> | undefined,
      outcome: SurfingRunRecord['outcome'] = 'cancelled',
      failedCode: string | undefined,
      repaired = false;
    const current = () =>
      this.active === job && !job.controller.signal.aborted && same(this.ports.getContext(), input.context);
    try {
      if (!current()) return;
      const { profile: resolved, contextWindowTokens } = this.ports.profile(input.profileId);
      const profile = structuredClone(resolved);
      if (
        !Number.isSafeInteger(contextWindowTokens) ||
        contextWindowTokens <= 0 ||
        !Number.isSafeInteger(profile.maxOutputTokens) ||
        profile.maxOutputTokens <= 0
      )
        throw Error('SURFING_CAPACITY_UNKNOWN');
      const loaded = await this.ports.load({ ...input.context }, job.controller.signal);
      if (!current()) return;
      const snapshot = structuredClone(loaded);
      if (!same(snapshot.context, input.context)) throw Error('SURFING_SOURCE_INVALID');
      if (question && question.pageIndex >= snapshot.pageCount) throw Error('SURFING_SOURCE_INVALID');
      if (
        !this.conversation ||
        !same(this.conversation.context, input.context) ||
        this.conversation.profileId !== input.profileId
      )
        this.conversation = { context: { ...input.context }, profileId: input.profileId, turns: [] };
      const routePrompt = buildSurfingRoutePrompt(snapshot);
      // The same rule the consent box describes (shared/surfing-scope).
      const vision = !!this.ports.renderPage && surfingSeesPages(profile),
        steps = selection || question ? (profile.protocol === 'spark' ? 1 : SURFING_AGENT_MAX_STEPS) : 1;
      const agent = steps > 1 ? ' ' + surfingAgentInstructions(vision) + ' ' : ' ';
      const base = question
        ? {
            system: SURFING_QUESTION_SYSTEM + agent + SURFING_READER_LANGUAGE,
            user: JSON.stringify({
              ...JSON.parse(routePrompt.user),
              question: question.question,
              pageNumber: question.pageIndex + 1,
              conversation: this.conversation.turns,
            }),
          }
        : selection
          ? {
              system: SURFING_STOP_SYSTEM + SURFING_DEPTH_GUIDE[selection.depth] + agent + SURFING_READER_LANGUAGE,
              user: JSON.stringify({ ...JSON.parse(routePrompt.user), selectedStop: selection.stop }),
            }
          : routePrompt;
      run = {
        kind: question ? 'ask' : selection ? 'explain' : 'route',
        protocol: profile.protocol,
        model: profile.model,
        parameters: loggableParameters(profile.parameters),
        contextWindowTokens,
        vision,
        prompt: { version: SURFING_PROMPT_VERSION, system: surfingSystemHash(base.system) },
        document: {
          pages: snapshot.pageCount,
          passages: snapshot.passages.length,
          characters: snapshot.characterCount,
        },
      };
      if (base.system.length + base.user.length > SURFING_MAX_PROMPT_CHARACTERS)
        throw Error('SURFING_CONTEXT_TOO_LARGE');
      // Each step resends the paper (requests are stateless) plus what the companion looked at so far.
      // The model may use its whole output limit (thinking models reason inside it), within what the window leaves free.
      const limit = profileMaxOutput(profile),
        floor = Math.min(limit, 1024);
      let turns: AiTurn[] = [],
        views = 0,
        raw = '',
        explanation: SurfingExplanation | undefined,
        route: SurfingRoute | undefined,
        step = 0;
      while (true) {
        const prompt: AiPrompt = turns.length ? { ...base, turns } : base;
        const tokens = await this.ports.measureInputTokens(profile, prompt, job.controller.signal);
        if (!current()) return;
        if (tokens === null || !Number.isSafeInteger(tokens) || tokens < 0) throw Error('SURFING_CAPACITY_UNKNOWN');
        const maxOutput = Math.min(limit, contextWindowTokens - tokens);
        if (maxOutput < floor) throw Error('SURFING_CONTEXT_TOO_LARGE');
        if (!current()) return;
        let outputSize = 0,
          thinking = false;
        const record: SurfingRunStep = {
            ms: 0,
            measuredInputTokens: tokens,
            maxOutputTokens: maxOutput,
            outputCharacters: 0,
          },
          sent = Date.now();
        runSteps.push(record);
        try {
          // The panel says the model is thinking (once per request); what it thinks is never shown or kept.
          raw = await this.ports.generate(withMaxOutput(profile, maxOutput), prompt, {
            signal: job.controller.signal,
            onDelta: (text) => {
              if (!current()) return;
              outputSize += text.length;
              if (outputSize > 32768) throw Error('AI_RESPONSE_TOO_LARGE');
            },
            onThinking: () => {
              if (thinking || !current()) return;
              thinking = true;
              this.ports.emit({ requestId: job.id, type: 'thinking' });
            },
            onUsage: (usage) => {
              record.usage = usage;
            },
          });
        } finally {
          record.ms = Date.now() - sent;
          record.outputCharacters = Math.max(outputSize, raw.length);
        }
        if (!current()) return;
        let parsed: ReturnType<typeof parseSurfingAgentStep>;
        try {
          if (!selection && !question) {
            route = parseSurfingRoute(raw, snapshot);
            record.reply = 'route';
            break;
          }
          parsed = parseSurfingAgentStep(raw, snapshot, step < steps - 1, vision, !!question);
        } catch (error) {
          // One correction turn: the model sees exactly why its reply could not be used and answers again.
          const message = error instanceof Error ? error.message : '';
          if (message.startsWith('SURFING_INVALID_ROUTE')) {
            record.failure = classifySurfingFailure(raw);
            record.violation = violationOf(message);
          }
          if (
            repaired ||
            profile.protocol === 'spark' ||
            !message.startsWith('SURFING_INVALID_ROUTE') ||
            !raw.trim() ||
            raw.length > 32768
          ) {
            if (message.startsWith('SURFING_INVALID_ROUTE'))
              console.warn('Surfing reply rejected after correction: ' + message.slice(0, 300));
            throw error;
          }
          // The reason is logged for diagnosis (it names at most a passage id from the reply, never paper text or credentials).
          console.warn('Surfing reply rejected: ' + message.slice(0, 300));
          repaired = true;
          this.ports.emit({ requestId: job.id, type: 'step', note: '修正回答格式' });
          turns = [
            ...turns,
            { role: 'assistant', text: raw },
            {
              role: 'user',
              text:
                'The app could not use that reply: ' +
                (message.split(': ').slice(1).join(': ') || 'it did not match the required JSON') +
                '. Reply again with ONLY the JSON the instructions describe.',
            },
          ];
          continue;
        }
        record.reply = parsed.kind;
        if (parsed.kind === 'final') {
          explanation = parsed.explanation;
          break;
        }
        const result = await runSurfingAgentActions(
          parsed.actions,
          snapshot,
          vision ? (pageIndex) => this.ports.renderPage!(input.context, pageIndex, job.controller.signal) : undefined,
          SURFING_AGENT_MAX_VIEWS - views,
        );
        record.actions = result.records;
        if (!current()) return;
        views += result.views;
        for (const note of result.notes) this.ports.emit({ requestId: job.id, type: 'step', note });
        step++;
        const lastNext = step === steps - 1;
        turns = [
          ...turns,
          { role: 'assistant', text: raw },
          {
            ...result.turn,
            text:
              result.turn.text + (lastNext ? '\nThis is your last step: reply with the final JSON answer now.' : ''),
          },
        ];
      }
      if (selection || question) {
        if (!explanation) throw Error('SURFING_INVALID_ROUTE');
        if (question) {
          const turns = this.conversation!.turns;
          turns.push({ question: question.question, answer: structuredClone(explanation) });
          while (turns.length > 6 || JSON.stringify(turns).length > 18000) turns.shift();
          this.ports.emit({ requestId: job.id, type: 'answer', question: question.question, explanation });
        } else this.ports.emit({ requestId: job.id, type: 'explanation', stopIndex: selection!.index, explanation });
      } else {
        this.lastRoute = { context: { ...input.context }, profileId: input.profileId, route: structuredClone(route!) };
        this.ports.emit({ requestId: job.id, type: 'route', route: route! });
      }
      outcome = 'answered';
    } catch (error) {
      if (current()) {
        const prefix = error instanceof Error ? error.message.split(':', 1)[0] : '';
        const code = publicErrors.has(prefix) || /^AI_CONTEXT_OVERFLOW(_\d{4,8})?$/.test(prefix) ? prefix : 'AI_FAILED';
        this.ports.emit({ requestId: job.id, type: 'error', code });
        outcome = 'failed';
        // The specific code is kept locally even when the reader is shown the generic AI_FAILED.
        failedCode = /^[A-Z][A-Z0-9_]{2,60}$/.test(prefix) ? prefix : code;
      }
    } finally {
      if (this.active === job) this.active = undefined;
      if (run && this.ports.record)
        try {
          this.ports.record({
            version: 1,
            at: new Date(started).toISOString(),
            ...run,
            outcome,
            ...(failedCode ? { code: failedCode } : {}),
            repaired,
            durationMs: Date.now() - started,
            steps: runSteps,
          });
        } catch {
          /* diagnostics never break a request */
        }
    }
  }
}
