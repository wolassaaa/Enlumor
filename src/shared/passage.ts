/** A passage of the paper with its native PDF geometry: what Surfing cites, locates and shows. */
export type PassageBlock = {
  id: string;
  documentId: string;
  fingerprint: string;
  pageIndex: number;
  quote: string;
  quads: number[][];
};
