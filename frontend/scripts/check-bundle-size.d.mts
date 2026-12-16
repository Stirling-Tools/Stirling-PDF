// Type declarations for check-bundle-size.mjs (initial-load bundle gate).

export interface BundleChunk {
  file: string;
  bytes: number;
}

export interface BundleMeasurement {
  jsFiles: BundleChunk[];
  cssFiles: BundleChunk[];
  missing: string[];
  jsBytes: number;
  cssBytes: number;
}

export interface BudgetBand {
  warnBytes: number;
  failBytes: number;
}

export interface BundleTargetBudget {
  initialJs: BudgetBand;
  initialCss: BudgetBand;
}

export interface ForbiddenChunk {
  chunk: string;
  package: string;
  reason: string;
}

export type BundleTarget = "web" | "desktop";

export const BUNDLE_TARGETS: readonly BundleTarget[];

export interface BundleBudgets {
  budgets: Record<string, BundleTargetBudget>;
  forbiddenInInitial?: ForbiddenChunk[];
  bands?: { warnRatio: number; failRatio: number };
  measuredAtGeneration?: Record<
    string,
    { initialJsBytes: number; initialCssBytes: number }
  >;
}

export type BudgetBandVerdict = "pass" | "WARN" | "FAIL";

export interface ForbiddenHit extends BundleChunk, ForbiddenChunk {}

export interface BundleVerdict {
  initialJs: BudgetBandVerdict;
  initialCss: BudgetBandVerdict;
  forbiddenHits: ForbiddenHit[];
}

export function chunkNameOf(file: string): string;
export function parseStaticImports(code: string): string[];
export function measureInitial(distDir: string): BundleMeasurement;
export function evaluate(
  measured: BundleMeasurement,
  budgets: BundleBudgets,
  target?: BundleTarget,
): BundleVerdict;
export function updateBudgets(
  distDir: string,
  budgetsPath: string,
  target?: BundleTarget,
): void;
