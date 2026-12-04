/**
 * Reference data for the open paper and the formats a reader pastes into a thesis or notes.
 * Everything here is offline. The only network step, a Crossref lookup by DOI, lives in the main process
 * and runs only after the reader agrees (src/main/citation-lookup.ts).
 */
export type CitationType = 'article' | 'conference' | 'preprint' | 'other';
export type CitationAuthor = { family: string; given?: string };
export type CitationMeta = {
  type: CitationType;
  title: string;
  authors: CitationAuthor[];
  year?: string;
  /** Journal, proceedings or book the paper appeared in. */
  container?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  arxiv?: string;
};

const han = /[㐀-鿿豈-﫿]/u;
const isChinese = (text: string) => han.test(text);

export function findDoi(text: string): string | null {
  const match = /\b10\.\d{4,9}\/[^\s"<>]+/i.exec(text);
  return match ? match[0].replace(/[.,;:)\]}>]+$/, '') : null;
}

export function findArxivId(text: string): string | null {
  return /arXiv:\s?(\d{4}\.\d{4,5})(?:v\d+)?/i.exec(text)?.[1] ?? null;
}

// ---------- names ----------

const initials = (given = '', dots: boolean) =>
  given
    .split(/[\s.]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + (dots ? '.' : ''))
    .join(' ');

function fullName(author: CitationAuthor) {
  if (isChinese(author.family)) return author.family + (author.given || '');
  return author.given ? `${author.given} ${author.family}` : author.family;
}

/** 张三 / VASWANI A */
function gbtName(author: CitationAuthor) {
  if (isChinese(author.family)) return author.family + (author.given || '');
  const given = initials(author.given, false);
  return author.family.toUpperCase() + (given ? ' ' + given : '');
}

/** 张三 / LeCun, Y. */
function apaName(author: CitationAuthor) {
  if (isChinese(author.family)) return author.family + (author.given || '');
  const given = initials(author.given, true);
  return given ? `${author.family}, ${given}` : author.family;
}

function shortAuthors(authors: CitationAuthor[]) {
  const name = (a: CitationAuthor) => (isChinese(a.family) ? fullName(a) : a.family);
  if (!authors.length) return '';
  if (authors.length === 1) return name(authors[0]);
  if (authors.length === 2) return `${name(authors[0])} 和 ${name(authors[1])}`;
  return `${name(authors[0])} 等`;
}

// ---------- formats ----------

const typeMark: Record<CitationType, string> = { article: 'J', conference: 'C', preprint: 'J', other: 'Z' };

/** GB/T 7714-2015, sequential-numbering style without the number. */
export function gbt7714(meta: CitationMeta): string {
  const chinese = isChinese(meta.title);
  const names = meta.authors.slice(0, 3).map(gbtName);
  if (meta.authors.length > 3) names.push(chinese ? '等' : 'et al');
  const who = names.length ? names.join(', ') + '. ' : '';
  let where = '';
  const volume = meta.volume
    ? `, ${meta.volume}${meta.issue ? `(${meta.issue})` : ''}`
    : meta.issue
      ? `(${meta.issue})`
      : '';
  const pages = meta.pages ? `: ${meta.pages}` : '';
  if (meta.type === 'preprint' && meta.arxiv)
    where = `. arXiv preprint arXiv:${meta.arxiv}${meta.year ? ', ' + meta.year : ''}`;
  else if (meta.container)
    where = `${meta.type === 'conference' ? '//' : '. '}${meta.container}${meta.year ? ', ' + meta.year : ''}${volume}${pages}`;
  else if (meta.year) where = `. ${meta.year}${pages}`;
  const doi = meta.doi ? ` DOI: ${meta.doi}.` : '';
  return `${who}${meta.title}[${typeMark[meta.type]}]${where}.${doi}`;
}

/** APA 7th edition, as plain text (no italics). */
export function apa(meta: CitationMeta): string {
  const names = meta.authors.slice(0, 20).map(apaName);
  const who =
    names.length > 1 ? `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}` : names[0] || meta.title;
  const dash = (pages: string) => pages.replace(/-+/g, '–');
  const parts = [`${who} (${meta.year || 'n.d.'}).`];
  if (meta.authors.length) parts.push(`${meta.title}.`);
  if (meta.type === 'conference' && meta.container) {
    const detail = [meta.volume && `Vol. ${meta.volume}`, meta.pages && `pp. ${dash(meta.pages)}`].filter(Boolean);
    parts.push(`In ${meta.container}${detail.length ? ` (${detail.join(', ')})` : ''}.`);
  } else if (meta.container) {
    const volume = meta.volume ? `, ${meta.volume}${meta.issue ? `(${meta.issue})` : ''}` : '';
    parts.push(`${meta.container}${volume}${meta.pages ? `, ${dash(meta.pages)}` : ''}.`);
  } else if (meta.type === 'preprint' && meta.arxiv) parts.push('arXiv.');
  if (meta.doi) parts.push(`https://doi.org/${meta.doi}`);
  else if (meta.arxiv) parts.push(`https://arxiv.org/abs/${meta.arxiv}`);
  return parts.join(' ');
}

const stopWords = new Set(['a', 'an', 'the', 'on', 'of', 'for', 'in', 'to', 'and', 'with', 'is', 'are', 'towards']);
const ascii = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
const escapeBib = (text: string) => text.replace(/[{}]/g, (c) => '\\' + c);

export function bibtex(meta: CitationMeta): string {
  const word =
    meta.title
      .split(/\s+/)
      .map(ascii)
      .find((w) => w && !stopWords.has(w)) || '';
  const key = (ascii(meta.authors[0]?.family || '') || 'ref') + (meta.year || '') + word;
  const kind = meta.type === 'conference' ? 'inproceedings' : meta.type === 'other' ? 'misc' : 'article';
  const journal =
    meta.type === 'preprint' && meta.arxiv && !meta.container ? `arXiv preprint arXiv:${meta.arxiv}` : meta.container;
  const fields: [string, string | undefined][] = [
    ['title', meta.title],
    [
      'author',
      meta.authors
        .map((a) => (a.given && !isChinese(a.family) ? `${a.family}, ${a.given}` : fullName(a)))
        .join(' and ') || undefined,
    ],
    [meta.type === 'conference' ? 'booktitle' : 'journal', journal],
    ['volume', meta.volume],
    ['number', meta.issue],
    ['pages', meta.pages?.replace(/-+/g, '--')],
    ['year', meta.year],
    ['doi', meta.doi],
  ];
  const body = fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${escapeBib(v!)}}`);
  return `@${kind}{${key},\n${body.join(',\n')}\n}`;
}

/** “quote”\n——Vaswani 等，《Attention Is All You Need》，2017，第 3 页 */
export function quoteWithSource(quote: string, pageIndex: number, meta: CitationMeta): string {
  const source = [shortAuthors(meta.authors), `《${meta.title}》`, meta.year, `第 ${pageIndex + 1} 页`].filter(Boolean);
  return `“${quote}”\n——${source.join('，')}`;
}

// ---------- input ----------

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const types: CitationType[] = ['article', 'conference', 'preprint', 'other'];

/** What the reader saved or edited, reduced to known, non-empty fields. */
export function normalizeCitation(value: unknown): CitationMeta {
  const v = (value || {}) as Record<string, unknown>;
  const title = text(v.title);
  if (!title || !Array.isArray(v.authors)) throw Error('CITATION_INVALID');
  const meta: CitationMeta = {
    type: types.includes(v.type as CitationType) ? (v.type as CitationType) : 'other',
    title,
    authors: v.authors.slice(0, 200).flatMap((a: any) => {
      const family = text(a?.family);
      if (!family) return [];
      const given = text(a?.given);
      return [given ? { family, given } : { family }];
    }),
  };
  for (const key of ['year', 'container', 'volume', 'issue', 'pages', 'doi', 'arxiv'] as const) {
    const field = text(v[key]);
    if (field) meta[key] = field.slice(0, 500);
  }
  return meta;
}

/** A Crossref /works/{doi} `message`. */
export function citationFromCrossref(message: any): CitationMeta {
  const title = text(message?.title?.[0]);
  if (!title) throw Error('CITATION_LOOKUP_INVALID');
  const type: CitationType =
    message.type === 'journal-article'
      ? 'article'
      : message.type === 'proceedings-article'
        ? 'conference'
        : message.type === 'posted-content'
          ? 'preprint'
          : 'other';
  return normalizeCitation({
    type,
    title,
    authors: (Array.isArray(message.author) ? message.author : []).map((a: any) => ({
      family: a?.family ?? a?.name,
      given: a?.given,
    })),
    year: String(message.issued?.['date-parts']?.[0]?.[0] ?? ''),
    container: message['container-title']?.[0],
    volume: message.volume,
    issue: message.issue,
    pages: message.page,
    doi: message.DOI,
  });
}

/** A first draft from what the PDF says about itself. The reader can edit it or look the DOI up. */
export function citationFromHints(
  hints: { title?: string; author?: string; firstPage: string },
  fileName: string,
): CitationMeta {
  const doi = findDoi(hints.firstPage) ?? undefined,
    arxiv = findArxivId(hints.firstPage) ?? undefined;
  const raw = hints.title?.trim() || '';
  // Info titles are often the authoring tool's leftovers rather than the paper's title.
  const usable = raw.length > 3 && !/^(microsoft word|untitled)|\.(docx?|pdf|tex|dvi)$/i.test(raw);
  const title = usable ? raw : fileName.replace(/\.pdf$/i, '');
  const authors = (hints.author || '')
    .split(/\s*(?:;|；|，|、|,|\band\b|&)\s*/)
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, 50)
    .map((name): CitationAuthor => {
      if (isChinese(name)) return name.length > 1 ? { family: name[0], given: name.slice(1) } : { family: name };
      const parts = name.split(/\s+/);
      return parts.length > 1
        ? { family: parts[parts.length - 1], given: parts.slice(0, -1).join(' ') }
        : { family: name };
    });
  return normalizeCitation({
    type: doi ? 'article' : arxiv ? 'preprint' : 'other',
    title,
    authors,
    doi,
    arxiv,
    year: arxiv && !doi ? '20' + arxiv.slice(0, 2) : undefined,
  });
}
