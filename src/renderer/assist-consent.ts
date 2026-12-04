import type { AiProfileView } from '../shared/ai';

/**
 * What the reader agreed to send, while the app stays open: a selection (translate, say simply) or a
 * page's passages (paragraph-by-paragraph translation), per document. Nothing is remembered across restarts.
 */
const agreed = { selection: new Set<string>(), page: new Set<string>() };
export type ConsentScope = keyof typeof agreed;
export const hasConsent = (scope: ConsentScope, documentId: string) => agreed[scope].has(documentId);
export const giveConsent = (scope: ConsentScope, documentId: string) => void agreed[scope].add(documentId);

/** The model last used for reading help, if it still exists; otherwise the first one. */
let lastProfileId = '';
export function preferredProfile(profiles: AiProfileView[]) {
  return profiles.some((p) => p.id === lastProfileId) ? lastProfileId : profiles[0]?.id || '';
}
export function rememberProfile(id: string) {
  lastProfileId = id;
}
