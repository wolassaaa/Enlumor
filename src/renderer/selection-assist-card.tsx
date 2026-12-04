import { useEffect, useRef, useState } from 'react';
import { unwrap } from '../shared/model';
import type { AiProfileView } from '../shared/ai';
import { aiErrorMessage } from '../shared/ai-error-messages';
import { SELECTION_MAX_CHARACTERS, translationTarget, type SelectionAssistKind } from '../shared/selection-assist';

export type SelectionAssistJob = {
  id: string;
  kind: SelectionAssistKind;
  text: string;
  documentId: string;
  pageIndex: number;
  left: number;
  top: number;
};

/** Documents whose reader already agreed, this time the app is open, that a selection may be sent. */
const consented = new Set<string>();
let lastProfileId = '';

const titles = { translate: '翻译', plain: '讲简单' } as const;

function heading(job: SelectionAssistJob) {
  if (job.kind === 'plain') return '讲简单';
  return translationTarget(job.text) === 'en' ? '翻译成英文' : '翻译成中文';
}

/**
 * The answer card under the selection toolbar. Before the first send in a document it shows exactly what will
 * leave the computer (the selected text, nothing else) and to which model; after that it sends straight away
 * and still names what was sent.
 */
export function SelectionAssistCard(props: { job: SelectionAssistJob; onClose: () => void; onSettings: () => void }) {
  const { job } = props;
  const [profiles, setProfiles] = useState<AiProfileView[] | null>(null),
    [profileId, setProfileId] = useState(lastProfileId),
    [status, setStatus] = useState<'confirm' | 'running' | 'done' | 'error'>('confirm'),
    [answer, setAnswer] = useState(''),
    [error, setError] = useState(''),
    [copied, setCopied] = useState(false);
  const requestId = useRef('');
  const tooLong = job.text.length > SELECTION_MAX_CHARACTERS;
  const profile = profiles?.find((p) => p.id === profileId);

  async function send(id: string) {
    const request = (requestId.current = crypto.randomUUID());
    lastProfileId = id;
    consented.add(job.documentId);
    setStatus('running');
    setError('');
    setAnswer('');
    try {
      const text = unwrap(
        await window.enlumor.assistSelection({
          requestId: request,
          profileId: id,
          kind: job.kind,
          text: job.text,
          consent: true,
        }),
      );
      if (requestId.current !== request) return;
      setAnswer(text);
      setStatus('done');
    } catch (value) {
      if (requestId.current !== request) return;
      const raw = value instanceof Error ? value.message : String(value);
      setError(aiErrorMessage(raw, '没能完成，请稍后重试。'));
      setStatus('error');
    }
  }

  useEffect(() => {
    let live = true;
    void window.enlumor.listAiProfiles().then((reply) => {
      if (!live) return;
      const list = reply.ok ? reply.value : [];
      const id = list.some((p) => p.id === lastProfileId) ? lastProfileId : list[0]?.id || '';
      setProfiles(list);
      setProfileId(id);
      if (id && !tooLong && consented.has(job.documentId)) void send(id);
    });
    return () => {
      live = false;
      if (requestId.current) void window.enlumor.cancelSelectionAssist(requestId.current);
      requestId.current = '';
    };
    // One card per job; the parent remounts it with a new key.
  }, []);

  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const top = Math.min(job.top, window.innerHeight - 280);
  return (
    <section
      className="selection-assist"
      role="dialog"
      aria-label={titles[job.kind]}
      style={{ left: job.left, top: Math.max(12, top) }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <header>
        <strong>{heading(job)}</strong>
        <span>第 {job.pageIndex + 1} 页</span>
        <button className="popover-close" aria-label="关闭" onClick={props.onClose}>
          ×
        </button>
      </header>
      {tooLong ? (
        <p role="alert">
          选区有 {job.text.length} 字，超过一次 {SELECTION_MAX_CHARACTERS}{' '}
          字的上限。请选短一点，比如一段或一张图的说明。
        </p>
      ) : profiles && !profiles.length ? (
        <p>
          还没有配置模型。<button onClick={props.onSettings}>配置模型</button>
        </p>
      ) : status === 'confirm' ? (
        <div className="selection-assist-confirm">
          <p aria-label="将发送的内容">
            只发送下面这段选中的文字（{job.text.length} 字），不发送论文的其他内容
            {profile ? `，发给「${profile.name}」（${profile.model}）` : ''}：
          </p>
          <blockquote>{job.text}</blockquote>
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
          <small>确认后，这篇文档在本次打开期间不再询问。</small>
          <div className="selection-assist-actions">
            <button disabled={!profile} onClick={() => void send(profileId)}>
              发送
            </button>
            <button onClick={props.onClose}>取消</button>
          </div>
        </div>
      ) : (
        <>
          <p className="selection-assist-sent" aria-label="已发送">
            已发送选中的 {job.text.length} 字{profile ? ` · ${profile.name}` : ''}
          </p>
          {status === 'running' && <p aria-live="polite">正在生成…</p>}
          {status === 'done' && (
            <>
              <p className="selection-assist-answer" aria-label={`${titles[job.kind]}结果`}>
                {answer}
              </p>
              <div className="selection-assist-actions">
                <button
                  onClick={() =>
                    void navigator.clipboard.writeText(answer).then(() => {
                      setCopied(true);
                    })
                  }
                >
                  {copied ? '已复制' : '复制'}
                </button>
              </div>
            </>
          )}
          {status === 'error' && (
            <>
              <p role="alert">{error}</p>
              <button onClick={() => void send(profileId)}>重试</button>
            </>
          )}
        </>
      )}
    </section>
  );
}
