/**
 * Read-only view of the caller's team wallet ({@code GET /api/v1/payg/wallet}),
 * for the editor's meters and limit modals. Buying, cap changes and the Stripe
 * portal live on the processor's Usage & Billing page.
 *
 * <h2>Freshness</h2>
 *
 * The figures drain as metered work runs, so a mounted consumer re-reads the
 * wallet every {@link WALLET_POLL_MS} and again on returning to the tab once
 * they are stale. Those refreshes are silent: {@code loading} tracks "nothing
 * to show yet" rather than "a request is out", and a failure with a good
 * snapshot behind it never surfaces — so consumers that gate on those flags
 * don't flicker on a background tick.
 *
 * <h2>Dev preview fallback</h2>
 *
 * When the hook is rendered outside the saas app (e.g. on {@code
 * /dev/payg-preview} during local design work) the {@code AppConfigContext}
 * provider is not mounted and no backend is available. The hook detects that
 * via the {@code @editor/hooks/walletDevPreview} seam and, when it returns a live
 * channel, falls back to a synthesised snapshot whose subscription state is
 * read from {@code localStorage}. The detection + synthesis (which read
 * {@code import.meta.env}, {@code window.location} and web storage — all banned
 * in cloud/) live in the saas leaf's impl of that seam; this hook just consults
 * it. Desktop's cascade falls through to the cloud default (no dev preview), so
 * it always fetches the real wallet.
 */
import { useCallback, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import apiClient from "@editor/services/apiClient";
import { qk } from "@editor/query/keys";
import { getWalletDevPreview } from "@editor/hooks/walletDevPreview";
import type {
  Wallet,
  WalletStatus,
  WalletRole,
  WalletMember,
  WalletCategoryBreakdown,
  WalletActivityRow,
} from "@editor/billing";

// ─── Public types ───────────────────────────────────────────────────────
// The wallet contract lives in @editor/billing (shared with the admin portal).
// Re-exported so existing `@editor/hooks/useWallet` importers keep their imports.
export type {
  Wallet,
  WalletStatus,
  WalletRole,
  WalletMember,
  WalletCategoryBreakdown,
  WalletActivityRow,
};

export interface UseWalletResult {
  wallet: Wallet | null;
  loading: boolean;
  error: string | null;
  /** Force a refetch — e.g. after Stripe redirects back into the app. */
  refetch: () => Promise<void>;
}

// ─── Implementation ─────────────────────────────────────────────────────

/**
 * How often a mounted consumer re-reads the wallet. Matches the app query
 * client's staleTime, so the sidebar meter and anything cached elsewhere age
 * out on the same clock.
 */
const WALLET_POLL_MS = 30_000;

/** Disabling clears the wallet and stops reads, including background polling. */
export function useWallet(enabled = true): UseWalletResult {
  // Resolved once: the dev-preview side-channel when rendered outside the real
  // app (saas /dev/payg-preview route), else null (every real build + desktop).
  // The detection + synthesis live behind the @editor/hooks/walletDevPreview seam
  // because they read import.meta.env / window.location / localStorage, which
  // cloud/ may not touch directly.
  const devPreview = useRef(getWalletDevPreview()).current;

  const {
    data,
    isPending,
    error: readError,
    refetch: read,
  } = useQuery({
    queryKey: qk.paygWallet(),
    queryFn: async () =>
      devPreview
        ? devPreview.buildWallet(devPreview.role())
        : (
            await apiClient.get<Wallet>("/api/v1/payg/wallet", {
              suppressErrorToast: true,
            })
          ).data,
    enabled,
    // The dev-preview wallet is synthesised locally, so there is nothing to
    // re-read; a hidden tab pauses either way.
    refetchInterval: devPreview ? false : WALLET_POLL_MS,
    refetchOnWindowFocus: !devPreview,
    // Deliberately not stale-timed: the key carries no team, and leaving a team
    // changes which one the endpoint answers for without reloading the page. A
    // mount and a tab return therefore always re-read, as they did before.
    staleTime: 0,
    // A failure self-heals on the next tick, so a retry only doubles the wait.
    retry: false,
  });

  // Disabling shows nothing, rather than the last team's figures.
  const wallet = enabled ? (data ?? null) : null;
  // A failed refresh with a snapshot behind it is a non-event: the figures
  // stand and the next tick self-heals. Only a failure that leaves nothing to
  // show surfaces.
  const surfaced = enabled && !wallet ? readError : null;

  // Once per failure, not once per tick, or an offline tab warns every poll.
  const warned = useRef(false);
  useEffect(() => {
    if (!surfaced) {
      warned.current = false;
      return;
    }
    if (warned.current) return;
    warned.current = true;
    console.warn("[useWallet] fetch failed", surfaced);
  }, [surfaced]);

  const refetch = useCallback(async () => {
    await read();
  }, [read]);

  return {
    wallet,
    // "Nothing to show yet", not "a request is out": a background tick must not
    // blink an open limit modal, which gates on `loading || !wallet`.
    loading: enabled && isPending,
    error: surfaced
      ? surfaced instanceof Error
        ? surfaced.message
        : "Failed to load wallet"
      : null,
    refetch,
  };
}
