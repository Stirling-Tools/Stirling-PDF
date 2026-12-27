/** Web deployments have no offline licence key; desktop shadows this hook. */
export function useOfflineLicensed(): boolean {
  return false;
}
