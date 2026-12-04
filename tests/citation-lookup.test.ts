import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { lookupDoi } from '../src/main/citation-lookup';
import { Workspace } from '../src/main/workspace';

const message = {
  type: 'journal-article',
  title: ['Deep learning'],
  author: [{ family: 'LeCun', given: 'Yann' }],
  issued: { 'date-parts': [[2015]] },
  DOI: '10.1038/nature14539',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('lookupDoi', () => {
  it('asks Crossref for exactly the DOI and nothing else', async () => {
    const fetch = vi.fn(async () => reply(200, { message }));
    const meta = await lookupDoi({ doi: '10.1038/nature14539', consent: true }, fetch);
    expect(meta).toMatchObject({ title: 'Deep learning', year: '2015', doi: '10.1038/nature14539' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.crossref.org/works/10.1038%2Fnature14539');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
  });
  it.each([
    ['no consent', { doi: '10.1038/nature14539', consent: false }],
    ['not a DOI', { doi: 'https://evil.example/', consent: true }],
    ['extra field', { doi: '10.1038/nature14539', consent: true, title: 'x' }],
  ])('refuses %s without a request', async (_label, input) => {
    const fetch = vi.fn();
    await expect(lookupDoi(input, fetch)).rejects.toThrow('CITATION_LOOKUP_INVALID');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('reports an unknown DOI and a failed service with their own codes', async () => {
    await expect(lookupDoi({ doi: '10.1234/x', consent: true }, async () => reply(404, {}))).rejects.toThrow(
      'CITATION_NOT_FOUND',
    );
    await expect(lookupDoi({ doi: '10.1234/x', consent: true }, async () => reply(503, {}))).rejects.toThrow(
      'CITATION_LOOKUP_FAILED',
    );
    await expect(
      lookupDoi({ doi: '10.1234/x', consent: true }, async () => {
        throw new TypeError('fetch failed');
      }),
    ).rejects.toThrow('CITATION_LOOKUP_FAILED');
  });
});

describe('Workspace citation', () => {
  it('saves the edited reference per document and returns null before that', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'enlumor-citation-')),
      source = path.join(dir, 'source.pdf');
    writeFileSync(source, 'one');
    const w = new Workspace(path.join(dir, 'workspace.sqlite'));
    try {
      const doc = w.register(source, 1);
      expect(w.citation(doc.id)).toBeNull();
      w.saveCitation(doc.id, { type: 'article', title: ' Deep learning ', authors: [{ family: 'LeCun' }] });
      expect(w.citation(doc.id)).toEqual({ type: 'article', title: 'Deep learning', authors: [{ family: 'LeCun' }] });
      expect(() => w.saveCitation('missing', { type: 'article', title: 'x', authors: [] })).toThrow();
      expect(() => w.saveCitation(doc.id, { type: 'article', authors: [] })).toThrow('CITATION_INVALID');
    } finally {
      w.close();
    }
  });
});
