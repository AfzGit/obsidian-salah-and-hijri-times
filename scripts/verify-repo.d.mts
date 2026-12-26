export interface RepoCheckResult {
  name: string;
  ok: boolean;
  message?: string;
}

export interface RepoCheck {
  name: string;
  run(root: string): void;
}

export const CHECKS: RepoCheck[];
export function runCheck(name: string, root?: string): void;
export function runChecks(root?: string): RepoCheckResult[];
