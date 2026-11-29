/**
 * What a reader sees when a model service fails. A new reader setting up a key will meet these first, so the four
 * common cases (key or settings wrong, balance used up, rate limited, network) get plain Chinese with the next step.
 * The original code stays in brackets so a report can still be diagnosed.
 */
export type AiErrorKind = 'credential' | 'settings' | 'balance' | 'rate-limit' | 'network' | 'timeout' | 'service';

const kinds: [RegExp, AiErrorKind][] = [
  [/^AI_(HTTP_401|HTTP_403|AUTH|KEY_REQUIRED|CREDENTIAL_UNAVAILABLE)$/, 'credential'],
  [/^AI_(HTTP_402|INSUFFICIENT_BALANCE)$/, 'balance'],
  [/^AI_(HTTP_429|RATE_LIMIT)$/, 'rate-limit'],
  [/^AI_(HTTP_400|HTTP_404|HTTP_422|INVALID_CONFIG)$/, 'settings'],
  [/^AI_(TIMEOUT|HTTP_408)$/, 'timeout'],
  [/^AI_(REQUEST_FAILED|NETWORK)$/, 'network'],
  [/^AI_HTTP_5\d\d$/, 'service'],
];

const messages: Record<AiErrorKind, string> = {
  credential: '密钥不对或没有权限。请在「配置模型」里检查 API 密钥，并确认它属于所选的服务商。',
  settings: '服务商不接受这次请求的设置，常见原因是模型名或接口地址填错了。请在「配置模型」里检查。',
  balance: '账户余额不足。请到服务商的控制台充值，再回来重试。',
  'rate-limit': '请求太频繁，被服务商限流了。请等一分钟左右再试。',
  network: '连不上服务商。请检查网络或代理，并确认接口地址能打开。',
  timeout: '服务商太久没有回应。可以稍后重试，或在「配置模型」的高级设置里调长超时。',
  service: '服务商那边出错了，通常是暂时的。请稍后重试。',
};

/** The error code inside a message such as "Error invoking remote method 'x': Error: AI_HTTP_401". */
export function aiErrorCode(raw: string): string | null {
  return /\bAI_[A-Z0-9_]+\b/.exec(raw)?.[0] ?? null;
}

export function aiErrorKind(raw: string): AiErrorKind | null {
  const code = aiErrorCode(raw);
  if (!code) return null;
  for (const [pattern, kind] of kinds) if (pattern.test(code)) return kind;
  return null;
}

/** Plain Chinese for the common failures, with the code kept in brackets; anything else is returned as it came,
 * or replaced by the caller's fallback when one is given. */
export function aiErrorMessage(raw: string, fallback?: string): string {
  const kind = aiErrorKind(raw),
    code = aiErrorCode(raw);
  if (kind) return `${messages[kind]}（${code}）`;
  return fallback ? `${fallback}（${raw}）` : raw;
}
