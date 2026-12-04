import { useEffect, useRef, useState } from 'react';
import { unwrap } from '../shared/model';
import {
  apa,
  bibtex,
  citationFromHints,
  gbt7714,
  normalizeCitation,
  quoteWithSource,
  type CitationMeta,
  type CitationType,
} from '../shared/citation';

export type CitationJob = {
  id: string;
  documentId: string;
  fileName: string;
  quote: string;
  pageIndex: number;
  left: number;
  top: number;
};
type Hints = { title?: string; author?: string; firstPage: string } | null;

const lookupErrors: Record<string, string> = {
  CITATION_NOT_FOUND: 'Crossref 里没有这个 DOI。可以检查 DOI 是否抄对，或者手动编辑。',
  CITATION_LOOKUP_FAILED: '没连上 Crossref。请检查网络后重试，或者手动编辑。',
};
const typeNames: Record<CitationType, string> = {
  article: '期刊论文',
  conference: '会议论文',
  preprint: '预印本',
  other: '其他',
};

/** "LeCun, Yann" per line <-> authors */
const authorsToText = (meta: CitationMeta) =>
  meta.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)).join('\n');
const textToAuthors = (text: string) =>
  text
    .split('\n')
    .map((line) => line.split(/[,，]/))
    .map(([family, ...given]) => ({ family: family?.trim() || '', given: given.join(',').trim() }));

/**
 * Quick citation for a selection: the quote with its source, the paper in GB/T 7714 / APA / BibTeX, and a
 * sticky note that carries the quote. Reference data starts from the PDF itself; a Crossref lookup by DOI
 * happens only after the reader agrees to it, and the card says what is sent and where.
 */
export function CitationCard(props: {
  job: CitationJob;
  hints: () => Promise<Hints>;
  onClose: () => void;
  onNote: (text: string) => void;
}) {
  const { job } = props;
  const [meta, setMeta] = useState<CitationMeta | null>(null),
    [draft, setDraft] = useState<Record<string, string> | null>(null),
    [lookup, setLookup] = useState<'idle' | 'confirm' | 'running'>('idle'),
    [message, setMessage] = useState(''),
    [copied, setCopied] = useState('');
  const close = useRef(props.onClose);
  close.current = props.onClose;

  useEffect(() => {
    let live = true;
    void (async () => {
      const saved = await window.enlumor.getCitation(job.documentId);
      if (saved.ok && saved.value) {
        if (live) setMeta(saved.value);
        return;
      }
      const hints = await props.hints();
      if (live) setMeta(citationFromHints(hints ?? { firstPage: '' }, job.fileName));
    })();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current();
    };
    window.addEventListener('keydown', key);
    return () => {
      live = false;
      window.removeEventListener('keydown', key);
    };
  }, []);

  async function save(next: CitationMeta) {
    const stored = unwrap(await window.enlumor.saveCitation({ documentId: job.documentId, citation: next }));
    setMeta(stored);
    return stored;
  }
  async function runLookup(doi: string) {
    setLookup('running');
    setMessage('');
    try {
      const found = unwrap(await window.enlumor.lookupCitation({ doi, consent: true }));
      await save(found);
      setMessage('已用 Crossref 补全');
    } catch (value) {
      const raw = value instanceof Error ? value.message : String(value);
      setMessage(lookupErrors[/CITATION_[A-Z_]+/.exec(raw)?.[0] ?? ''] ?? '查询失败，可以手动编辑。');
    }
    setLookup('idle');
  }
  function copy(label: string, text: string) {
    void navigator.clipboard.writeText(text).then(() => setCopied(label));
  }
  function startEdit(current: CitationMeta) {
    setDraft({
      type: current.type,
      title: current.title,
      authors: authorsToText(current),
      year: current.year || '',
      container: current.container || '',
      volume: current.volume || '',
      issue: current.issue || '',
      pages: current.pages || '',
      doi: current.doi || '',
    });
  }
  async function saveDraft() {
    if (!draft) return;
    try {
      await save(normalizeCitation({ ...draft, authors: textToAuthors(draft.authors), arxiv: meta?.arxiv }));
      setDraft(null);
      setMessage('已保存');
    } catch {
      setMessage('题名不能为空。');
    }
  }

  const top = Math.max(12, Math.min(job.top, window.innerHeight - 420));
  const formats: [string, string][] = meta
    ? [
        ['带出处的引文', quoteWithSource(job.quote, job.pageIndex, meta)],
        ['GB/T 7714', gbt7714(meta)],
        ['APA', apa(meta)],
        ['BibTeX', bibtex(meta)],
      ]
    : [];
  return (
    <section
      className="selection-assist citation-card"
      role="dialog"
      aria-label="引用"
      style={{ left: job.left, top }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <header>
        <strong>引用</strong>
        <span>第 {job.pageIndex + 1} 页</span>
        <button className="popover-close" aria-label="关闭" onClick={props.onClose}>
          ×
        </button>
      </header>
      {!meta ? (
        <p>正在读取论文信息…</p>
      ) : draft ? (
        <form
          className="citation-edit"
          aria-label="编辑文献信息"
          onSubmit={(event) => {
            event.preventDefault();
            void saveDraft();
          }}
        >
          <label>
            类型
            <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
              {Object.entries(typeNames).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {(
            [
              ['title', '题名'],
              ['year', '年份'],
              ['container', '期刊或会议'],
              ['volume', '卷'],
              ['issue', '期'],
              ['pages', '页码'],
              ['doi', 'DOI'],
            ] as const
          ).map(([key, name]) => (
            <label key={key}>
              {name}
              <input value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
            </label>
          ))}
          <label className="citation-authors">
            作者（每行一位：姓, 名）
            <textarea
              rows={3}
              value={draft.authors}
              onChange={(e) => setDraft({ ...draft, authors: e.target.value })}
            />
          </label>
          <div className="selection-assist-actions">
            <button type="submit">保存</button>
            <button type="button" onClick={() => setDraft(null)}>
              取消
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="citation-source" aria-label="文献信息">
            {meta.title}
            {meta.authors.length ? ` · ${meta.authors.map((a) => a.family).join(', ')}` : ' · 作者未知'}
            {meta.year ? ` · ${meta.year}` : ''}
          </p>
          <div className="selection-assist-actions">
            <button onClick={() => startEdit(meta)}>编辑信息</button>
            {meta.doi && !meta.container && lookup === 'idle' && (
              <button onClick={() => setLookup('confirm')}>用 DOI 补全</button>
            )}
            <button onClick={() => props.onNote(formats[0][1])}>引用到便签</button>
          </div>
          {lookup === 'confirm' && meta.doi && (
            <div className="citation-lookup" role="alert" aria-label="将发送给 Crossref 的内容">
              <p>
                将把 DOI「{meta.doi}」发给 api.crossref.org，查这篇论文的作者、期刊和年份。只发这个 DOI，不发论文内容。
              </p>
              <div className="selection-assist-actions">
                <button onClick={() => void runLookup(meta.doi!)}>查询</button>
                <button onClick={() => setLookup('idle')}>取消</button>
              </div>
            </div>
          )}
          {lookup === 'running' && <p aria-live="polite">正在查询 Crossref…</p>}
          {message && <small role="status">{message}</small>}
          {formats.map(([label, text]) => (
            <div key={label} className="citation-format">
              <span>{label}</span>
              <pre aria-label={label}>{text}</pre>
              <button aria-label={`复制${label}`} onClick={() => copy(label, text)}>
                {copied === label ? '已复制' : '复制'}
              </button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
