import { citationFromCrossref, type CitationMeta } from '../shared/citation';

/**
 * The one network call behind quick citation: Crossref's public works API, by DOI only.
 * The renderer asks the reader first and names the DOI and the host; nothing from the paper is sent.
 */
export const CROSSREF_ORIGIN = 'https://api.crossref.org';

export async function lookupDoi(
  input: unknown,
  fetch: (url: string, init: RequestInit) => Promise<Response>,
  origin = CROSSREF_ORIGIN,
) {
  const v = input as Record<string, unknown> | null;
  const doi = typeof v?.doi === 'string' ? v.doi.trim() : '';
  if (
    !v ||
    Object.keys(v).sort().join(',') !== 'consent,doi' ||
    v.consent !== true ||
    doi.length > 200 ||
    !/^10\.\d{4,9}\/\S+$/.test(doi)
  )
    throw Error('CITATION_LOOKUP_INVALID');
  let response: Response;
  try {
    response = await fetch(`${origin}/works/${encodeURIComponent(doi)}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw Error('CITATION_LOOKUP_FAILED');
  }
  if (response.status === 404) throw Error('CITATION_NOT_FOUND');
  if (!response.ok) throw Error('CITATION_LOOKUP_FAILED');
  let body: any;
  try {
    body = await response.json();
  } catch {
    throw Error('CITATION_LOOKUP_FAILED');
  }
  return citationFromCrossref(body?.message) satisfies CitationMeta;
}
