import { describe, expect, it } from 'vitest';
import {
  apa,
  bibtex,
  citationFromCrossref,
  citationFromHints,
  findArxivId,
  findDoi,
  gbt7714,
  normalizeCitation,
  quoteWithSource,
  type CitationMeta,
} from '../src/shared/citation';

const attention: CitationMeta = {
  type: 'conference',
  title: 'Attention Is All You Need',
  authors: [
    { family: 'Vaswani', given: 'Ashish' },
    { family: 'Shazeer', given: 'Noam' },
    { family: 'Parmar', given: 'Niki' },
    { family: 'Uszkoreit', given: 'Jakob' },
  ],
  year: '2017',
  container: 'Advances in Neural Information Processing Systems',
  volume: '30',
  pages: '5998-6008',
};
const article: CitationMeta = {
  type: 'article',
  title: 'Deep learning',
  authors: [
    { family: 'LeCun', given: 'Yann' },
    { family: 'Bengio', given: 'Yoshua' },
    { family: 'Hinton', given: 'Geoffrey' },
  ],
  year: '2015',
  container: 'Nature',
  volume: '521',
  issue: '7553',
  pages: '436-444',
  doi: '10.1038/nature14539',
};
const chinese: CitationMeta = {
  type: 'article',
  title: '基于注意力机制的文本分类',
  authors: [
    { family: '张', given: '三' },
    { family: '李', given: '四' },
  ],
  year: '2020',
  container: '计算机学报',
  volume: '43',
  issue: '5',
  pages: '1-10',
};

describe('finding identifiers in page text', () => {
  it('finds a DOI and drops trailing punctuation', () => {
    expect(findDoi('Nature 521, 436–444 (2015). https://doi.org/10.1038/nature14539.')).toBe('10.1038/nature14539');
    expect(findDoi('DOI: 10.1145/3292500.3330701)')).toBe('10.1145/3292500.3330701');
    expect(findDoi('no identifier here')).toBeNull();
  });
  it('finds an arXiv id', () => {
    expect(findArxivId('arXiv:1706.03762v7 [cs.CL] 2 Aug 2023')).toBe('1706.03762');
    expect(findArxivId('nothing')).toBeNull();
  });
});

describe('GB/T 7714', () => {
  it('lists three authors then 等/et al, family names in capitals', () => {
    expect(gbt7714(attention)).toBe(
      'VASWANI A, SHAZEER N, PARMAR N, et al. Attention Is All You Need[C]//Advances in Neural Information Processing Systems, 2017, 30: 5998-6008.',
    );
  });
  it('formats a journal article with volume, issue, pages and DOI', () => {
    expect(gbt7714(article)).toBe(
      'LECUN Y, BENGIO Y, HINTON G. Deep learning[J]. Nature, 2015, 521(7553): 436-444. DOI: 10.1038/nature14539.',
    );
  });
  it('keeps Chinese names whole and uses 等', () => {
    expect(
      gbt7714({
        ...chinese,
        authors: [...chinese.authors, { family: '王', given: '五' }, { family: '赵', given: '六' }],
      }),
    ).toBe('张三, 李四, 王五, 等. 基于注意力机制的文本分类[J]. 计算机学报, 2020, 43(5): 1-10.');
  });
});

describe('APA', () => {
  it('formats a journal article', () => {
    expect(apa(article)).toBe(
      'LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539',
    );
  });
  it('formats a single author without an ampersand and a missing year as n.d.', () => {
    expect(apa({ type: 'other', title: 'Notes', authors: [{ family: 'Knuth', given: 'Donald E.' }] })).toBe(
      'Knuth, D. E. (n.d.). Notes.',
    );
  });
});

describe('BibTeX', () => {
  it('writes an entry with a readable key', () => {
    expect(bibtex(article)).toBe(
      [
        '@article{lecun2015deep,',
        '  title = {Deep learning},',
        '  author = {LeCun, Yann and Bengio, Yoshua and Hinton, Geoffrey},',
        '  journal = {Nature},',
        '  volume = {521},',
        '  number = {7553},',
        '  pages = {436--444},',
        '  year = {2015},',
        '  doi = {10.1038/nature14539}',
        '}',
      ].join('\n'),
    );
  });
  it('uses inproceedings and booktitle for conference papers', () => {
    const entry = bibtex(attention);
    expect(entry.startsWith('@inproceedings{vaswani2017attention,')).toBe(true);
    expect(entry).toContain('booktitle = {Advances in Neural Information Processing Systems}');
  });
  it('escapes braces in the title', () => {
    expect(bibtex({ ...article, title: 'A {weird} title' })).toContain('title = {A \\{weird\\} title}');
  });
});

describe('quote with source', () => {
  it('names authors, title, year and page', () => {
    expect(quoteWithSource('Attention weights sum to one.', 2, attention)).toBe(
      '“Attention weights sum to one.”\n——Vaswani 等，《Attention Is All You Need》，2017，第 3 页',
    );
  });
  it('works with only a file name', () => {
    expect(quoteWithSource('x', 0, { type: 'other', title: 'paper.pdf', authors: [] })).toBe(
      '“x”\n——《paper.pdf》，第 1 页',
    );
  });
});

describe('Crossref', () => {
  it('reads a works message', () => {
    expect(
      citationFromCrossref({
        type: 'journal-article',
        title: ['Deep learning'],
        author: [
          { family: 'LeCun', given: 'Yann' },
          { family: 'Bengio', given: 'Yoshua' },
          { family: 'Hinton', given: 'Geoffrey' },
        ],
        issued: { 'date-parts': [[2015, 5, 27]] },
        'container-title': ['Nature'],
        volume: '521',
        issue: '7553',
        page: '436-444',
        DOI: '10.1038/nature14539',
      }),
    ).toEqual(article);
  });
  it('rejects a message without a title', () => {
    expect(() => citationFromCrossref({ author: [] })).toThrow('CITATION_LOOKUP_INVALID');
  });
});

describe('normalizeCitation', () => {
  it('keeps known fields, trims them and drops empty ones', () => {
    expect(
      normalizeCitation({ type: 'article', title: ' T ', authors: [{ family: ' A ', given: '' }], year: '', extra: 1 }),
    ).toEqual({ type: 'article', title: 'T', authors: [{ family: 'A' }] });
  });
  it('rejects anything without a title', () => {
    expect(() => normalizeCitation({ type: 'article', authors: [] })).toThrow('CITATION_INVALID');
  });
});

describe('citationFromHints', () => {
  it('uses the PDF title and authors and finds the DOI on the first page', () => {
    expect(
      citationFromHints(
        {
          title: 'Deep learning',
          author: 'Yann LeCun; Yoshua Bengio and Geoffrey Hinton',
          firstPage: 'doi:10.1038/nature14539',
        },
        'lecun.pdf',
      ),
    ).toEqual({
      type: 'article',
      title: 'Deep learning',
      authors: [
        { family: 'LeCun', given: 'Yann' },
        { family: 'Bengio', given: 'Yoshua' },
        { family: 'Hinton', given: 'Geoffrey' },
      ],
      doi: '10.1038/nature14539',
    });
  });
  it('falls back to the file name and reads an arXiv id as a preprint with its year', () => {
    expect(
      citationFromHints(
        { title: 'Microsoft Word - draft3.docx', firstPage: 'arXiv:1706.03762v7 [cs.CL]' },
        'attention.pdf',
      ),
    ).toEqual({ type: 'preprint', title: 'attention', authors: [], arxiv: '1706.03762', year: '2017' });
  });
  it('keeps a Chinese name whole as family plus given', () => {
    expect(citationFromHints({ title: '文本分类', author: '张三，李四', firstPage: '' }, 'x.pdf').authors).toEqual([
      { family: '张', given: '三' },
      { family: '李', given: '四' },
    ]);
  });
});
