import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@editor/auth/UseSession";
import { useCreditsFromWallet } from "@editor-cloud/hooks/useFreeCreditsSummary";
import type { NavFooterCredits } from "@editor/components/shared/navFooter/NavFooterCreditsRow";
import { walletQuery } from "@processor/queries/wallet";

/** The editor footer's figures, from the wallet read the plan tier and billing page share. */
export function useFreeCreditsSummary(): NavFooterCredits | null {
  const { isAnonymous, loading } = useAuth();
  const { data } = useQuery(walletQuery(!loading && !isAnonymous));
  return useCreditsFromWallet(data ?? null);
}
