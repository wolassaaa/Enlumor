import type { Annotation } from './model';
import type { CommandContext } from './document-commands';
import type { EditMark } from './editing-commands';
import type { EditRequest, VerifiedAnchor } from './editing-commands';
import type { EditResult } from '../main/editing-executor';
import type { Reply } from './model';
import type { EditingViewDelta, KnownVersions } from './editing-view-delta';
export type { EditResult };
export type EditingSession = { sessionId: string; context: CommandContext };
export type EditingBridge = {
  getEditingCapabilities(): Promise<Reply<{ enabled: boolean }>>;
  activateEditingDocument(documentId: string | null): Promise<Reply<EditingSession | null>>;
  getEditingView(sessionId: string): Promise<Reply<EditingView>>;
  getEditingViewDelta(input: { sessionId: string; known: KnownVersions }): Promise<Reply<EditingViewDelta>>;
  prepareEditingPage(input: { sessionId: string; requestId: string; pageIndex: number }): Promise<Reply<EditingView>>;
  prepareEditingAnchor(input: {
    sessionId: string;
    requestId: string;
    candidate: AnchorCandidate;
  }): Promise<Reply<VerifiedAnchor>>;
  executeUserEdit(input: { sessionId: string; request: EditRequest }): Promise<Reply<EditResult>>;
  cancelUserEdit(input: { sessionId: string; requestId: string }): Promise<Reply<void>>;
  getUserEditReceipt(request: EditRequest): Promise<Reply<EditResult | null>>;
  reanchorLegacy(input: {
    sessionId: string;
    requestId: string;
    legacyId: string;
    anchorId: string;
    expectedInputDigest: string;
  }): Promise<Reply<EditingView>>;
};
export type AnchorCandidate = { pageIndex: number; quote: string; quads: number[][] };
export type LegacyMarkView = {
  legacyId: string;
  inputDigest: string;
  annotation: Annotation;
  status: 'readonly';
  reason: string;
};
export type EditingView = {
  context: CommandContext;
  marks: EditMark[];
  legacy: LegacyMarkView[];
  diagnostics: { legacyId: string; reason: string }[];
  history: { undoIds: string[]; redoIds: string[] };
  hasEditingState: boolean;
};
