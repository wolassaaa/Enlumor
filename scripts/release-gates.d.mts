export type GateKind = 'must' | 'retry';
export interface GateResult {
  name: string;
  kind: GateKind;
  passed: boolean;
  attempts: number;
  ms: number;
  errors: string[];
  flaky?: string[];
}
export interface ReleaseDecision {
  release: boolean;
  blocking: string[];
  waived: string[];
  unstable: string[];
}
export const RETRY_ATTEMPTS: number;
export const RETRY_GATES: string[];
export function runGate(
  name: string,
  kind: GateKind,
  fn: (attempt: number) => void | { flaky?: string[] },
  options?: { attempts?: number; log?: (line: string) => void },
): GateResult;
export function parseWaivers(value?: string): string[];
export function decideRelease(results: GateResult[], waived?: string[]): ReleaseDecision;
export function formatDecision(decision: ReleaseDecision, results: GateResult[]): string;
export function flakyTests(report: unknown): string[];
