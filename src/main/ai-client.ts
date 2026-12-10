import { generateSpark } from './spark-client';
import { validateAiProfile } from './ai-config';
export { validateAiProfile } from './ai-config';
import {
  AI_MAX_IMAGE_BASE64,
  AI_MAX_IMAGES,
  AI_MAX_PROMPT_CHARACTERS,
  AI_MAX_TURNS,
  type AiImage,
  type AiProfileInput,
  type AiPrompt,
  type AiTurn,
  type AiUsage,
} from '../shared/ai';
import { profileMaxOutput, type AiModelInfo } from '../shared/ai-models';

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024,
  MAX_EVENT_BYTES = 512 * 1024;
/** A streaming reply may run long (thinking models reason before answering) as long as data keeps arriving;
 * timeoutMs bounds silence, this bounds the whole request. */
const MAX_REQUEST_MS = 15 * 60_000;
const invalid = () => new Error('AI_INVALID_CONFIG');
const failure = (code: string) => new Error(code);

// Output limits services stated in a 400 reply, per service and model, so later requests start within them.
const learnedOutputLimits = new Map<string, number>();
const limitKey = (profile: AiProfileInput) => [profile.protocol, profile.endpoint, profile.model].join('|');
/** The max output tokens a request asks for: the profile's limit, lowered to what the service said it allows. */
export function requestMaxOutput(profile: AiProfileInput): number {
  return Math.min(profileMaxOutput(profile), learnedOutputLimits.get(limitKey(profile)) ?? Infinity);
}
export function forgetLearnedOutputLimits() {
  learnedOutputLimits.clear();
  noStreamUsage.clear();
}
// OpenAI-compatible services that rejected stream_options; they are asked again without it, and not asked for it later.
const noStreamUsage = new Set<string>();

const tokenCount = (value: unknown) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined;
/** Usage in the words of each protocol. Anthropic counts cached input apart from input_tokens; the others include it. */
export function reportedUsage(profile: AiProfileInput, value: any): AiUsage {
  switch (profile.protocol) {
    case 'openai-chat': {
      const u = value?.usage;
      return {
        inputTokens: tokenCount(u?.prompt_tokens),
        outputTokens: tokenCount(u?.completion_tokens),
        cachedInputTokens: tokenCount(u?.prompt_cache_hit_tokens ?? u?.prompt_tokens_details?.cached_tokens),
      };
    }
    case 'openai-responses': {
      const u = value?.response?.usage ?? value?.usage;
      return {
        inputTokens: tokenCount(u?.input_tokens),
        outputTokens: tokenCount(u?.output_tokens),
        cachedInputTokens: tokenCount(u?.input_tokens_details?.cached_tokens),
      };
    }
    case 'anthropic-messages': {
      const u = value?.message?.usage ?? value?.usage,
        input = tokenCount(u?.input_tokens),
        cached = tokenCount(u?.cache_read_input_tokens);
      return {
        inputTokens:
          input === undefined ? undefined : input + (cached || 0) + (tokenCount(u?.cache_creation_input_tokens) || 0),
        outputTokens: tokenCount(u?.output_tokens),
        cachedInputTokens: cached,
      };
    }
    case 'gemini': {
      const u = value?.usageMetadata;
      return {
        inputTokens: tokenCount(u?.promptTokenCount),
        outputTokens: tokenCount(u?.candidatesTokenCount),
        cachedInputTokens: tokenCount(u?.cachedContentTokenCount),
      };
    }
    case 'dashscope': {
      const u = value?.usage;
      return { inputTokens: tokenCount(u?.input_tokens), outputTokens: tokenCount(u?.output_tokens) };
    }
    default:
      return {};
  }
}

const promptCharacters = (p: AiPrompt) =>
  p.system.length +
  p.user.length +
  (Array.isArray(p.turns) ? p.turns.reduce((n, t) => n + (typeof t?.text === 'string' ? t.text.length : 0), 0) : 0);
/** Turns are data the app assembled; still bounded and shape-checked before anything is sent. */
function validTurns(value: unknown): AiTurn[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > AI_MAX_TURNS) throw failure('AI_INVALID_PROMPT');
  let images = 0;
  for (const t of value) {
    if (
      !t ||
      typeof t !== 'object' ||
      !['assistant', 'user'].includes(t.role) ||
      typeof t.text !== 'string' ||
      !t.text.trim()
    )
      throw failure('AI_INVALID_PROMPT');
    if (t.images !== undefined) {
      if (!Array.isArray(t.images) || t.role !== 'user') throw failure('AI_INVALID_PROMPT');
      for (const i of t.images) {
        images++;
        if (
          !i ||
          !['image/jpeg', 'image/png'].includes(i.mediaType) ||
          typeof i.data !== 'string' ||
          !i.data ||
          i.data.length > AI_MAX_IMAGE_BASE64 ||
          !/^[A-Za-z0-9+/]+=*$/.test(i.data)
        )
          throw failure('AI_INVALID_PROMPT');
      }
    }
  }
  if (images > AI_MAX_IMAGES) throw failure('AI_INVALID_PROMPT');
  return value as AiTurn[];
}
export function buildAiRequest(
  profile: AiProfileInput,
  prompt: AiPrompt,
  stream = true,
): { url: string; headers: Record<string, string>; body: any } {
  const url = validateAiProfile(profile);
  if (
    !prompt ||
    typeof prompt.system !== 'string' ||
    typeof prompt.user !== 'string' ||
    !prompt.user.trim() ||
    promptCharacters(prompt) > AI_MAX_PROMPT_CHARACTERS
  )
    throw failure('AI_INVALID_PROMPT');
  const turns = validTurns(prompt.turns),
    images = turns.some((t) => t.images?.length),
    maxOutput = requestMaxOutput(profile);
  if (images && (profile.protocol === 'dashscope' || profile.protocol === 'spark'))
    throw failure('AI_IMAGES_UNSUPPORTED');
  const dataUrl = (i: AiImage) => `data:${i.mediaType};base64,${i.data}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream' : 'application/json',
  };
  const key = profile.credential?.kind === 'api-key' ? profile.credential.apiKey : '';
  if (!key && url.protocol === 'https:') throw failure('AI_KEY_REQUIRED');
  let body: any;
  const addPath = (suffix: string, root: string) => {
    let base = url.pathname.replace(/\/+$/, '');
    if (!base) base = root;
    if (!base.endsWith(suffix)) base += suffix;
    url.pathname = base;
  };
  switch (profile.protocol) {
    case 'openai-chat':
      addPath('/chat/completions', '/v1');
      if (key) headers.Authorization = 'Bearer ' + key;
      body = {
        model: profile.model,
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
          ...turns.map((t) => ({
            role: t.role,
            content: t.images?.length
              ? [
                  { type: 'text', text: t.text },
                  ...t.images.map((i) => ({ type: 'image_url', image_url: { url: dataUrl(i) } })),
                ]
              : t.text,
          })),
        ],
        // OpenAI itself deprecated max_tokens for max_completion_tokens, and its reasoning models (o-series, gpt-5)
        // reject max_tokens. Compatible services (DeepSeek and others) only document max_tokens.
        ...(url.hostname === 'api.openai.com' ? { max_completion_tokens: maxOutput } : { max_tokens: maxOutput }),
        stream,
        // Ask for the usage block a stream otherwise leaves out; the reader's own parameters still win.
        ...(stream && !noStreamUsage.has(limitKey(profile)) ? { stream_options: { include_usage: true } } : {}),
        ...profile.parameters,
      };
      break;
    case 'openai-responses':
      addPath('/responses', '/v1');
      if (key) headers.Authorization = 'Bearer ' + key;
      body = {
        model: profile.model,
        instructions: prompt.system,
        input: turns.length
          ? [
              { role: 'user', content: [{ type: 'input_text', text: prompt.user }] },
              ...turns.map((t) =>
                t.role === 'assistant'
                  ? { role: 'assistant', content: [{ type: 'output_text', text: t.text }] }
                  : {
                      role: 'user',
                      content: [
                        { type: 'input_text', text: t.text },
                        ...(t.images || []).map((i) => ({ type: 'input_image', image_url: dataUrl(i) })),
                      ],
                    },
              ),
            ]
          : prompt.user,
        max_output_tokens: maxOutput,
        stream,
        store: false,
        ...profile.parameters,
      };
      break;
    case 'anthropic-messages':
      addPath('/messages', '/v1');
      if (key) headers['x-api-key'] = key;
      headers['anthropic-version'] = '2023-06-01';
      body = {
        model: profile.model,
        system: prompt.system,
        messages: [
          { role: 'user', content: prompt.user },
          ...turns.map((t) => ({
            role: t.role,
            content: t.images?.length
              ? [
                  { type: 'text', text: t.text },
                  ...t.images.map((i) => ({
                    type: 'image',
                    source: { type: 'base64', media_type: i.mediaType, data: i.data },
                  })),
                ]
              : t.text,
          })),
        ],
        max_tokens: maxOutput,
        stream,
        ...profile.parameters,
      };
      break;
    case 'dashscope': {
      const full = '/api/v1/services/aigc/text-generation/generation',
        base = url.pathname.replace(/\/+$/, '');
      if (!base) url.pathname = full;
      else if (base.endsWith('/api/v1')) url.pathname = base + '/services/aigc/text-generation/generation';
      else if (!base.endsWith(full)) throw invalid();
      if (key) headers.Authorization = 'Bearer ' + key;
      if (stream) headers['X-DashScope-SSE'] = 'enable';
      body = {
        model: profile.model,
        input: {
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
            ...turns.map((t) => ({ role: t.role, content: t.text })),
          ],
        },
        parameters: {
          max_tokens: maxOutput,
          result_format: 'message',
          incremental_output: stream,
          ...profile.parameters,
        },
      };
      break;
    }
    case 'gemini': {
      let base = url.pathname.replace(/\/+$/, '') || '/v1beta';
      if (/:(?:streamGenerateContent|generateContent)$/.test(base))
        base = base.replace(
          /:(?:streamGenerateContent|generateContent)$/,
          stream ? ':streamGenerateContent' : ':generateContent',
        );
      else
        base +=
          '/models/' + encodeURIComponent(profile.model) + (stream ? ':streamGenerateContent' : ':generateContent');
      url.pathname = base;
      if (stream) url.searchParams.set('alt', 'sse');
      if (key) headers['x-goog-api-key'] = key;
      body = {
        systemInstruction: { parts: [{ text: prompt.system }] },
        contents: [
          { role: 'user', parts: [{ text: prompt.user }] },
          ...turns.map((t) => ({
            role: t.role === 'assistant' ? 'model' : 'user',
            parts: [
              { text: t.text },
              ...(t.images || []).map((i) => ({ inline_data: { mime_type: i.mediaType, data: i.data } })),
            ],
          })),
        ],
        generationConfig: { maxOutputTokens: maxOutput, ...profile.parameters },
      };
      break;
    }
    default:
      throw failure('AI_PROTOCOL_NOT_READY');
  }
  return { url: url.toString(), headers, body };
}

/** One response object or stream event: its answer text, whether the reply is complete, and whether the model is thinking
 * (reasoning the services stream separately from the answer; it is never shown or kept, only noticed). */
function decodeObject(
  profile: AiProfileInput,
  value: any,
  stream: boolean,
): { text: string; done: boolean; thinking: boolean } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw failure('AI_INVALID_RESPONSE');
  if (value.error || value.type === 'error' || value.type === 'response.failed') throw failure('AI_REMOTE_ERROR');
  let text = '',
    done = false,
    thinking = false;
  switch (profile.protocol) {
    case 'openai-chat': {
      const choices = value.choices;
      if (!Array.isArray(choices)) throw failure('AI_INVALID_RESPONSE');
      const c = choices[0];
      if (!c) return { text: '', done: false, thinking: false };
      const finish = c.finish_reason;
      if (finish === 'length' || finish === 'content_filter') throw failure('AI_INCOMPLETE');
      const part = stream ? c.delta : c.message;
      thinking = !!(part?.reasoning_content || part?.reasoning);
      const content = part?.content;
      if (typeof content === 'string') text = content;
      else if (Array.isArray(content))
        text = content
          .filter((p) => p.type === 'text' && typeof p.text === 'string')
          .map((p) => p.text)
          .join('');
      else if (content !== undefined && content !== null) throw failure('AI_INVALID_RESPONSE');
      done = !!finish || !stream;
      break;
    }
    case 'openai-responses':
      if (!stream) {
        if (value.status && value.status !== 'completed') throw failure('AI_INCOMPLETE');
        if (!Array.isArray(value.output)) throw failure('AI_INVALID_RESPONSE');
        text = value.output
          .flatMap((v: any) => (v.type === 'message' && Array.isArray(v.content) ? v.content : []))
          .filter((v: any) => v.type === 'output_text' && typeof v.text === 'string')
          .map((v: any) => v.text)
          .join('');
        done = true;
      } else if (value.type === 'response.output_text.delta') {
        if (typeof value.delta !== 'string') throw failure('AI_INVALID_RESPONSE');
        text = value.delta;
      } else if (typeof value.type === 'string' && value.type.startsWith('response.reasoning')) thinking = true;
      else if (value.type === 'response.completed') {
        if (value.response?.status && value.response.status !== 'completed') throw failure('AI_INCOMPLETE');
        done = true;
      } else if (value.type === 'response.incomplete') throw failure('AI_INCOMPLETE');
      break;
    case 'anthropic-messages':
      if (!stream) {
        if (value.stop_reason === 'max_tokens') throw failure('AI_INCOMPLETE');
        if (!Array.isArray(value.content)) throw failure('AI_INVALID_RESPONSE');
        text = value.content
          .filter((v: any) => v.type === 'text' && typeof v.text === 'string')
          .map((v: any) => v.text)
          .join('');
        done = true;
      } else if (value.type === 'content_block_start' && value.content_block?.type === 'text') {
        if (typeof value.content_block.text !== 'string') throw failure('AI_INVALID_RESPONSE');
        text = value.content_block.text;
      } else if (value.type === 'content_block_delta' && value.delta?.type === 'text_delta') {
        if (typeof value.delta.text !== 'string') throw failure('AI_INVALID_RESPONSE');
        text = value.delta.text;
      } else if (value.type === 'content_block_delta' && value.delta?.type === 'thinking_delta') thinking = true;
      else if (value.type === 'message_delta' && value.delta?.stop_reason === 'max_tokens')
        throw failure('AI_INCOMPLETE');
      else if (value.type === 'message_stop') done = true;
      break;
    case 'dashscope': {
      if (value.code || (typeof value.status_code === 'number' && value.status_code >= 400))
        throw failure('AI_REMOTE_ERROR');
      const output = value.output,
        c = output?.choices?.[0],
        content = c?.message?.content ?? output?.text,
        finish = c?.finish_reason ?? output?.finish_reason;
      if (typeof content !== 'string') throw failure('AI_INVALID_RESPONSE');
      thinking = !!c?.message?.reasoning_content;
      if (finish && finish !== 'stop' && finish !== 'null') throw failure('AI_INCOMPLETE');
      text = content;
      done = finish === 'stop';
      if (!stream && !done) throw failure('AI_INCOMPLETE');
      break;
    }
    case 'gemini': {
      const c = value.candidates?.[0];
      if (!c) {
        if (value.promptFeedback?.blockReason) throw failure('AI_REMOTE_ERROR');
        if (!Array.isArray(value.candidates)) throw failure('AI_INVALID_RESPONSE');
        return { text: '', done: false, thinking: false };
      }
      if (c.finishReason && c.finishReason !== 'STOP') throw failure('AI_INCOMPLETE');
      if (c.content?.parts && !Array.isArray(c.content.parts)) throw failure('AI_INVALID_RESPONSE');
      text = (c.content?.parts || [])
        .filter((p: any) => typeof p.text === 'string' && !p.thought)
        .map((p: any) => p.text)
        .join('');
      thinking = (c.content?.parts || []).some((p: any) => p?.thought);
      done = c.finishReason === 'STOP' || !stream;
      break;
    }
    default:
      throw failure('AI_PROTOCOL_NOT_READY');
  }
  return { text, done, thinking };
}

// Services name the context window differently (OpenRouter/Together context_length, Groq context_window, Mistral max_context_length,
// vLLM max_model_len, Gemini inputTokenLimit); whatever is present and plausible is kept.
const windowFields = [
  'context_length',
  'context_window',
  'max_context_length',
  'max_model_len',
  'max_input_tokens',
  'inputTokenLimit',
];
function reportedWindow(item: any): number | undefined {
  for (const value of [...windowFields.map((f) => item?.[f]), item?.top_provider?.context_length]) {
    const n = typeof value === 'string' ? Number(value) : value;
    if (Number.isSafeInteger(n) && n >= 1024 && n <= 10_000_000) return n;
  }
  return undefined;
}
export async function listAiModels(
  profile: AiProfileInput,
  options: { signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<string[]> {
  return (await listAiModelInfo(profile, options)).map((m) => m.id);
}
export async function listAiModelInfo(
  profile: AiProfileInput,
  options: { signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<AiModelInfo[]> {
  if (profile.protocol === 'dashscope' || profile.protocol === 'spark') throw failure('AI_MODEL_DISCOVERY_UNSUPPORTED');
  const request = buildAiRequest(profile, { system: '', user: 'Model discovery' }, false),
    url = new URL(request.url);
  if (profile.protocol === 'gemini') url.pathname = url.pathname.replace(/\/models\/[^/]+:generateContent$/, '/models');
  else url.pathname = url.pathname.replace(/\/(chat\/completions|responses|messages)$/, '/models');
  url.search = '';
  const timer = new AbortController(),
    timeout = setTimeout(() => timer.abort(), profile.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timer.signal]) : timer.signal;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await (options.fetch || fetch)(url, {
      method: 'GET',
      headers: { ...request.headers, Accept: 'application/json' },
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw failure('AI_HTTP_' + response.status);
    }
    if (!response.body) throw failure('AI_INVALID_RESPONSE');
    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw failure('AI_RESPONSE_TOO_LARGE');
      chunks.push(chunk.value);
    }
    let value;
    try {
      value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw failure('AI_INVALID_RESPONSE');
    }
    const list = profile.protocol === 'gemini' ? value.models : value.data;
    if (!Array.isArray(list)) throw failure('AI_INVALID_RESPONSE');
    const seen = new Set<string>(),
      models: AiModelInfo[] = [];
    for (const v of list) {
      const id = profile.protocol === 'gemini' ? v?.name?.replace(/^models\//, '') : v?.id;
      if (typeof id !== 'string' || !id.length || id.length > 200 || seen.has(id)) continue;
      seen.add(id);
      const contextWindow = reportedWindow(v);
      models.push(contextWindow ? { id, contextWindow } : { id });
      if (models.length >= 1000) break;
    }
    return models;
  } catch (error) {
    if (options.signal?.aborted) throw failure('AI_CANCELLED');
    if (timer.signal.aborted) throw failure('AI_TIMEOUT');
    if (error instanceof Error && /^AI_[A-Z_0-9]+$/.test(error.message)) throw error;
    throw failure('AI_REQUEST_FAILED');
  } finally {
    clearTimeout(timeout);
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
}

// "Context too long" in the words of OpenAI/DeepSeek, Anthropic, Gemini and common relays.
const overflow =
  /context[_ ]length|context window|maximum context|prompt is too long|input is too long|too many tokens|token limit|input token count|reduce the length of the (messages|prompt)/i;
const overflowLimit = [
  /maximum context length is (\d{4,8})/i,
  /> ?(\d{4,8}) maximum/i,
  /allowed \((\d{4,8})\)/i,
  /(?:limit|maximum)(?: of| is)? (\d{4,8}) tokens/i,
];
// "Too many output tokens requested" in the words of OpenAI, DeepSeek, Anthropic, Gemini and OpenAI-compatible servers: first
// the unmistakable phrasings, then (only when nothing says the context is too long) any mention of the output limit.
const outputLimitStated =
  /max_tokens is too large|valid range of max_tokens|maximum allowed number of output tokens|at most \d+ (completion|output) tokens|max_tokens: ?\d+ ?>/i;
const outputLimit =
  /max_tokens|max_output_tokens|maxOutputTokens|max_completion_tokens|output tokens|completion tokens/i;
// "Out of money" in the words of OpenAI (429 insufficient_quota), DeepSeek (402 Insufficient Balance) and common relays.
const insufficientBalance = /insufficient[_ ](quota|balance)|exceeded your current quota|余额不足/i;
/** Error code for a failed HTTP response. An over-long prompt becomes AI_CONTEXT_OVERFLOW, with the service's real window when it states one;
 * asking for more output than the model allows becomes AI_OUTPUT_LIMIT, with the largest stated limit below what was asked;
 * an account out of money becomes AI_INSUFFICIENT_BALANCE rather than a rate limit. */
async function httpFailure(response: Response, requested: number): Promise<Error> {
  if (response.status === 402) {
    await response.body?.cancel();
    return failure('AI_INSUFFICIENT_BALANCE');
  }
  if (![400, 413, 422, 429].includes(response.status) || !response.body) {
    await response.body?.cancel();
    return failure('AI_HTTP_' + response.status);
  }
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < 16384) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      chunks.push(chunk.value);
    }
  } catch {
    /* keep what arrived */
  } finally {
    await reader.cancel().catch(() => {});
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (response.status === 400 && /stream_options/.test(text)) return failure('AI_STREAM_OPTIONS_UNSUPPORTED');
  if (response.status === 429)
    return failure(insufficientBalance.test(text) ? 'AI_INSUFFICIENT_BALANCE' : 'AI_HTTP_429');
  if (outputLimitStated.test(text) || (outputLimit.test(text) && !overflow.test(text))) {
    const stated = [...text.matchAll(/\d{3,7}/g)].map((m) => Number(m[0])).filter((n) => n >= 256 && n < requested);
    return failure(stated.length ? 'AI_OUTPUT_LIMIT_' + Math.max(...stated) : 'AI_OUTPUT_LIMIT');
  }
  if (!overflow.test(text)) return failure('AI_HTTP_' + response.status);
  for (const pattern of overflowLimit) {
    const n = Number(pattern.exec(text)?.[1]);
    if (Number.isSafeInteger(n) && n >= 1024 && n <= 10_000_000) return failure('AI_CONTEXT_OVERFLOW_' + n);
  }
  return failure('AI_CONTEXT_OVERFLOW');
}

type GenerateOptions = {
  stream?: boolean;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  onThinking?: () => void;
  /** Called once with what the service reported it charged, when it reported anything. */
  onUsage?: (usage: AiUsage) => void;
  fetch?: typeof fetch;
};
export async function generateText(
  profile: AiProfileInput,
  prompt: AiPrompt,
  options: GenerateOptions = {},
): Promise<string> {
  if (profile.protocol === 'spark') {
    if (prompt?.turns?.length) throw failure('AI_TURNS_UNSUPPORTED');
    return generateSpark(profile, prompt, options);
  }
  const requested = requestMaxOutput(profile);
  try {
    return await generateOnce(profile, prompt, options, requested);
  } catch (error) {
    // A service that does not know stream_options: ask once more without it, and not again for this service and model.
    if (
      error instanceof Error &&
      error.message === 'AI_STREAM_OPTIONS_UNSUPPORTED' &&
      !noStreamUsage.has(limitKey(profile))
    ) {
      noStreamUsage.add(limitKey(profile));
      return generateText(profile, prompt, options);
    }
    // The service named a lower output limit (or none): remember it and ask once more within it. Nothing was streamed yet.
    const code = error instanceof Error ? error.message : '';
    if (!code.startsWith('AI_OUTPUT_LIMIT')) throw error;
    const limit = Number(code.slice('AI_OUTPUT_LIMIT_'.length)) || Math.min(4096, Math.floor(requested / 2));
    if (!(limit >= 1 && limit < requested)) throw failure('AI_HTTP_400');
    learnedOutputLimits.set(limitKey(profile), limit);
    try {
      return await generateOnce(profile, prompt, options, limit);
    } catch (retry) {
      throw retry instanceof Error && retry.message.startsWith('AI_OUTPUT_LIMIT') ? failure('AI_HTTP_400') : retry;
    }
  }
}
async function generateOnce(
  profile: AiProfileInput,
  prompt: AiPrompt,
  options: GenerateOptions,
  requested: number,
): Promise<string> {
  const stream = options.stream !== false,
    request = buildAiRequest(profile, prompt, stream),
    timer = new AbortController();
  // timeoutMs is how long the service may go without progress: every data event (answer or thinking) restarts it, while
  // keep-alive comments a busy service sends while the request waits in its queue do not.
  let timeout = setTimeout(() => timer.abort(), profile.timeoutMs);
  const ceiling = setTimeout(() => timer.abort(), Math.max(MAX_REQUEST_MS, profile.timeoutMs));
  const alive = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => timer.abort(), profile.timeoutMs);
  };
  const signal = options.signal ? AbortSignal.any([options.signal, timer.signal]) : timer.signal;
  let text = '',
    bytes = 0,
    reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
    usage: AiUsage | undefined,
    // An OpenAI-compatible stream reports usage after finish_reason, so it is read on to [DONE]; the answer is complete already.
    finished = false;
  const noteUsage = (value: unknown) => {
    for (const [k, v] of Object.entries(reportedUsage(profile, value)))
      if (v !== undefined) usage = { ...usage, [k]: v };
  };
  const emit = (delta: string) => {
    if (!delta) return;
    text += delta;
    if (text.length > MAX_RESPONSE_BYTES) throw failure('AI_RESPONSE_TOO_LARGE');
    options.onDelta?.(delta);
  };
  try {
    const response = await (options.fetch || fetch)(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw await httpFailure(response, requested);
    if (!response.body) throw failure('AI_INVALID_RESPONSE');
    alive();
    reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let pending = '',
      done = false;
    const sse = stream && !response.headers.get('content-type')?.includes('application/json');
    const frame = (raw: string) => {
      if (new TextEncoder().encode(raw).byteLength > MAX_EVENT_BYTES) throw failure('AI_RESPONSE_TOO_LARGE');
      const lines = raw.split(/\r?\n/),
        data = lines
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n');
      const event = lines
        .find((line) => line.startsWith('event:'))
        ?.slice(6)
        .trim();
      if (event === 'error') throw failure('AI_REMOTE_ERROR');
      if (!data) return;
      alive();
      if (data === '[DONE]') {
        if (profile.protocol !== 'openai-chat') throw failure('AI_INVALID_RESPONSE');
        done = true;
        return;
      }
      let value;
      try {
        value = JSON.parse(data);
      } catch {
        throw failure('AI_INVALID_RESPONSE');
      }
      noteUsage(value);
      const decoded = decodeObject(profile, value, true);
      if (decoded.thinking) options.onThinking?.();
      let delta = decoded.text;
      if (profile.protocol === 'dashscope' && profile.parameters.incremental_output === false) {
        if (!delta.startsWith(text)) throw failure('AI_INVALID_RESPONSE');
        delta = delta.slice(text.length);
      }
      emit(delta);
      if (profile.protocol === 'openai-chat') finished ||= decoded.done;
      else done ||= decoded.done;
    };
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) {
        pending += decoder.decode();
        break;
      }
      if (!sse) alive();
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw failure('AI_RESPONSE_TOO_LARGE');
      pending += decoder.decode(chunk.value, { stream: true });
      if (sse) {
        let split: RegExpExecArray | null;
        while ((split = /\r?\n\r?\n/.exec(pending))) {
          const raw = pending.slice(0, split.index);
          pending = pending.slice(split.index + split[0].length);
          frame(raw);
          if (done) break;
        }
        if (pending.length > MAX_EVENT_BYTES) throw failure('AI_RESPONSE_TOO_LARGE');
      }
    }
    if (!sse) {
      let value;
      try {
        value = JSON.parse(pending);
      } catch {
        throw failure('AI_INVALID_RESPONSE');
      }
      noteUsage(value);
      const decoded = decodeObject(profile, value, false);
      emit(decoded.text);
      done = decoded.done;
    } else if (!done && pending.trim()) frame(pending);
    if (!(done || finished) || !text.trim()) throw failure('AI_INCOMPLETE');
    if (usage) options.onUsage?.(usage);
    return text;
  } catch (error) {
    if (options.signal?.aborted) throw failure('AI_CANCELLED');
    // The answer was complete and the service only kept the connection open after it: keep the answer.
    if (timer.signal.aborted && finished && text.trim()) {
      if (usage) options.onUsage?.(usage);
      return text;
    }
    if (timer.signal.aborted) throw failure('AI_TIMEOUT');
    if (error instanceof Error && /^AI_[A-Z_0-9]+$/.test(error.message)) throw error;
    throw failure('AI_REQUEST_FAILED');
  } finally {
    clearTimeout(timeout);
    clearTimeout(ceiling);
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
}
