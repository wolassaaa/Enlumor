export const SETUP_CHECKS: string[];
export interface ScorecardCheck {
  id: string;
  setup: boolean;
  passed: number;
  runs: number;
}
export interface ScorecardRow {
  benchmark: string;
  thinking: string;
  runs: number;
  models: string[];
  prompts: string[];
  questionTotal: number;
  questionPassRate: number;
  allPassedEveryRun: number;
  checks: ScorecardCheck[];
}
export interface Scorecard {
  commit: string;
  dirty: number;
  runs: number;
  rows: ScorecardRow[];
}
export function buildScorecard(text: string, options?: { commit?: string; allowDirty?: boolean }): Scorecard;
export function scorecardMarkdown(card: Scorecard): string;
