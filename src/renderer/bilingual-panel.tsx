import { useEffect, useRef, useState } from 'react';
import { unwrap } from '../shared/model';
import type { AiProfileView } from '../shared/ai';
import type { PassageBlock } from '../shared/passage';
import { aiErrorMessage } from '../shared/ai-error-messages';
import { PAGE_TRANSLATION_MAX_CHARACTERS } from '../shared/passage-translation';
import { giveConsent, hasConsent, preferredProfile, rememberProfile } from './assist-consent';

/** Translations already fetched, by document and passage, while the app stays open. */
const cache = new Map<string, string>();
const cacheKey = (documentId: string, blockId: string) => documentId + '\u0000' + blockId;
const SETTLE_MS = 600;

/**
 * Paragraph-by-paragraph reading of the current page: each passage of the PDF, its translation underneath,
 * and a click on the original takes the reader to it on the page. Only this page's passages are sent, and
 * the first page of each document waits for the reader to agree to exactly that.
 */
export function BilingualPanel(props: {
  documentId: string;
  pageIndex: number;
  blocks: PassageBlock[];
  onLocate: (block: PassageBlock) => void;
  onClose: () => void;
  onSettings: () => void;
}) {
  const { documentId, blocks } = props;
  const [profiles, setProfiles] = useState<AiProfileView[] | null>(null),
    [profileId, setProfileId] = useState(''),
    [status, setStatus] = useState<'idle' | 'confirm' | 'running' | 'error'>('idle'),
    [error, setError] = useState(''),
    [, setVersion] = useState(0);
  const requestId = useRef('');
  const total = blocks.reduce((sum, b) => sum + b.quote.length, 0);
  const tooLong = total > PAGE_TRANSLATION_MAX_CHARACTERS;
  const missing = blocks.filter((b) => !cache.has(cacheKey(documentId, b.id)));
  const profile = profiles?.find((p) => p.id === profileId);

  async function translate(id: string) {
    const todo = blocks.filter((b) => !cache.has(cacheKey(documentId, b.id)));
    if (!todo.length) return;
    const request = (requestId.current = crypto.randomUUID());
    rememberProfile(id);
    giveConsent('page', documentId);
    setStatus('running');
    setError('');
    try {
      const translated = unwrap(
        await window.enlumor.translatePage({
          requestId: request,
          profileId: id,
          passages: todo.map((b) => ({ id: b.id, text: b.quote })),
          consent: true,
        }),
      );
      for (const item of translated) cache.set(cacheKey(documentId, item.id), item.text);
      if (requestId.current !== request) return;
      setVersion((n) => n + 1);
      setStatus('idle');
    } catch (value) {
      if (requestId.current !== request) return;
      const raw = value instanceof Error ? value.message : String(value);
      setError(
        raw.includes('PAGE_TRANSLATION_EMPTY')
          ? '模型的回答对不上原文的段落，请重试。'
          : aiErrorMessage(raw, '翻译没有完成，请稍后重试。'),
      );
      setStatus('error');
    }
  }

  useEffect(() => {
    let live = true;
    void window.enlumor.listAiProfiles().then((reply) => {
      if (!live) return;
      const list = reply.ok ? reply.value : [];
      setProfiles(list);
      setProfileId(preferredProfile(list));
    });
    return () => {
      live = false;
      if (requestId.current) void window.enlumor.cancelSelectionAssist(requestId.current);
      requestId.current = '';
    };
  }, []);

  // A new page: once the reader has agreed for this document, translate it when the page has settled, so
  // scrolling past pages does not send each one.
  useEffect(() => {
    if (requestId.current) void window.enlumor.cancelSelectionAssist(requestId.current);
    requestId.current = '';
    setStatus('idle');
    setError('');
    if (!profileId || tooLong || !hasConsent('page', documentId) || !missing.length) return;
    const timer = setTimeout(() => void translate(profileId), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [blocks, profileId]);

  return (
    <section className="page-block-list bilingual" aria-label="逐段对照">
      <div className="bilingual-head">
        <strong>逐段对照 · 第 {props.pageIndex + 1} 页</strong>
        {blocks.length > 0 && missing.length > 0 && !tooLong && status !== 'running' && status !== 'confirm' && (
          <button
            disabled={profiles !== null && !profiles.length}
            onClick={() => (hasConsent('page', documentId) ? void translate(profileId) : setStatus('confirm'))}
          >
            翻译本页
          </button>
        )}
        <button aria-label="收起逐段对照" onClick={props.onClose}>
          收起
        </button>
      </div>
      {profiles && !profiles.length && (
        <p>
          还没有配置模型，只能看原文。<button onClick={props.onSettings}>配置模型</button>
        </p>
      )}
      {tooLong && (
        <p role="alert">
          这一页的文字有 {total} 字，超过一次 {PAGE_TRANSLATION_MAX_CHARACTERS}{' '}
          字的上限，没法整页翻译。可以选中一段用「翻译」。
        </p>
      )}
      {status === 'confirm' && (
        <div className="citation-lookup" aria-label="将发送的内容">
          <p>
            将发送第 {props.pageIndex + 1} 页的 {missing.length} 段文字（
            {missing.reduce((sum, b) => sum + b.quote.length, 0)} 字）
            {profile ? `给「${profile.name}」（${profile.model}）` : ''}，不发送其他页。
          </p>
          {profiles && profiles.length > 1 && (
            <label>
              模型
              <select value={profileId} onChange={(event) => setProfileId(event.target.value)}>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <small>确认后，这篇文档在本次打开期间翻页就直接翻译，不再询问。</small>
          <div className="selection-assist-actions">
            <button disabled={!profile} onClick={() => void translate(profileId)}>
              发送
            </button>
            <button onClick={() => setStatus('idle')}>取消</button>
          </div>
        </div>
      )}
      {status === 'running' && <p aria-live="polite">正在翻译本页…</p>}
      {status === 'error' && (
        <p role="alert">
          {error} <button onClick={() => void translate(profileId)}>重试</button>
        </p>
      )}
      {blocks.length ? (
        blocks.map((block, index) => {
          const translation = cache.get(cacheKey(documentId, block.id));
          return (
            <div key={block.id} className="bilingual-pair">
              <button
                data-block-id={block.id}
                aria-label={`定位第 ${index + 1} 段`}
                onClick={() => props.onLocate(block)}
              >
                {block.quote}
              </button>
              {translation && (
                <p className="bilingual-translation" aria-label={`第 ${index + 1} 段译文`}>
                  {translation}
                </p>
              )}
            </div>
          );
        })
      ) : (
        <p>当前页没有可用的段落；扫描页需要文字层，可略过或继续普通阅读。</p>
      )}
    </section>
  );
}
