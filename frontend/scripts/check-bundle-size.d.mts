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

export interface ForbiddenChunk {
  chunk: string;
  package: string;
  reason: string;
}

export interface BundleBudgets {
  budgets: {
    initialJs: BudgetBand;
    initialCss: BudgetBand;
  };
  forbiddenInInitial?: ForbiddenChunk[];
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
): BundleVerdict;
