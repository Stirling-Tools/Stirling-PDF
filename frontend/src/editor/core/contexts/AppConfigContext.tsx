import React, {
  createContext,
  useContext,
  useMemo,
  useEffect,
  useLayoutEffect,
  useCallback,
  useState,
  ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_APP_CONFIG, fetchAppConfig } from "@editor/api/config";
import { qk } from "@editor/query/keys";
import i18n from "i18next";
import { CONFIG_STALE_TIME } from "@editor/query/staleTime";
import type {
  AppConfig,
  AppConfigBootstrapMode,
} from "@editor/types/appConfig";
import { enablePurview } from "@editor/services/purview";
import { useJwtConfigSync } from "@editor/hooks/useJwtConfigSync";
import {
  setPdfAccessPolicy,
  setSignedPdfEditPolicy,
} from "@editor/services/pdfAccessService";

export interface AppConfigRetryOptions {
  maxRetries?: number;
  initialDelay?: number;
}

export type { AppConfig, AppConfigBootstrapMode };

interface AppConfigContextValue {
  config: AppConfig | null;
  /**
   * True only for a real /app-config payload, or a caller-supplied seed with
   * fetching disabled. The 401 stand-in (the DEFAULT_APP_CONFIG singleton) and
   * the auth-page fallback are not the server's answer; the desktop hook also
   * clears this for its startup placeholder.
   */
  configFromServer: boolean;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}

const AppConfigContext = createContext<AppConfigContextValue | undefined>({
  config: null,
  configFromServer: false,
  loading: true,
  error: null,
  refetch: async () => {},
});

export interface AppConfigProviderProps {
  children: ReactNode;
  retryOptions?: AppConfigRetryOptions;
  initialConfig?: AppConfig | null;
  bootstrapMode?: AppConfigBootstrapMode;
  autoFetch?: boolean;
  onConfigLoaded?: (config: AppConfig) => void;
  /** Where the config comes from; the default asks this app's backend. Keep it stable. */
  fetchConfig?: () => Promise<AppConfig>;
  /** Whether this config sets the app-wide PDF access policies; false for a provider nested for another server. */
  appliesPdfPolicies?: boolean;
}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

function errorMessage(error: unknown): string {
  const axiosLike = error as {
    response?: { data?: { message?: string } };
    message?: string;
  };
  return (
    axiosLike?.response?.data?.message ||
    axiosLike?.message ||
    i18n.t("error.unknown", "Unknown error occurred")
  );
}

export const AppConfigProvider: React.FC<AppConfigProviderProps> = ({
  children,
  retryOptions,
  initialConfig = null,
  bootstrapMode = "blocking",
  autoFetch = true,
  onConfigLoaded,
  fetchConfig = fetchAppConfig,
  appliesPdfPolicies = true,
}) => {
  const maxRetries = retryOptions?.maxRetries ?? 0;
  const initialDelay = retryOptions?.initialDelay ?? 1000;
  // Non-blocking mode treats initialConfig as good enough to render on.
  const seeded = Boolean(initialConfig) && bootstrapMode !== "blocking";

  const onConfigLoadedRef = React.useRef(onConfigLoaded);
  onConfigLoadedRef.current = onConfigLoaded;

  const queryClient = useQueryClient();
  // Auth pages skip the fetch until sign-in asks for one.
  const [signedIn, setSignedIn] = useState(false);
  // fetchQuery, not refetchQueries: the latter skips a disabled query, and
  // enabling one whose cache is still fresh doesn't fetch either. Sign-in has
  // to force the request — a pre-login 401 leaves a cached default behind.
  const refetch = useCallback(async () => {
    setSignedIn(true);
    await queryClient.fetchQuery({
      queryKey: qk.appConfig(),
      queryFn: () => fetchConfig(),
      staleTime: 0,
    });
  }, [queryClient, fetchConfig]);

  const { isAuthPage } = useJwtConfigSync(refetch);
  const fetching = autoFetch && (!isAuthPage || signedIn);

  const { data, error, isFetching } = useQuery({
    queryKey: qk.appConfig(),
    queryFn: () => fetchConfig(),
    enabled: fetching,
    staleTime: CONFIG_STALE_TIME,
    // Network and 5xx only; failureCount is 0-based, so `<` gives maxRetries retries.
    retry: (failureCount, err) => {
      const status = statusOf(err);
      return (!status || status >= 500) && failureCount < maxRetries;
    },
    retryDelay: (attempt) => initialDelay * 2 ** attempt,
  });

  useEffect(() => {
    if (error) console.error("[AppConfig] Failed to fetch app config:", error);
  }, [error]);

  useEffect(() => {
    if (data) onConfigLoadedRef.current?.(data);
  }, [data]);

  const value = useMemo<AppConfigContextValue>(() => {
    // fetchAppConfig turns a 401 into the DEFAULT_APP_CONFIG singleton instead
    // of failing the query, so a resolved `data` can still be a stand-in.
    // Identity is what separates that cached default from a server payload.
    const configFromServer =
      (data != null && data !== DEFAULT_APP_CONFIG) ||
      (data == null && !autoFetch && initialConfig != null);
    return {
      config:
        data ??
        initialConfig ??
        (isAuthPage || error ? DEFAULT_APP_CONFIG : null),
      configFromServer,
      // "Config not settled yet": in flight, or never going to be fetched at
      // all. isFetching rather than isPending because a pre-login 401 resolves
      // to the default config, so isPending is already false by the time the
      // post-sign-in fetch runs — and consumers key effects on the flip.
      loading: seeded
        ? false
        : !autoFetch
          ? true
          : fetching
            ? isFetching
            : false,
      error: error ? errorMessage(error) : null,
      refetch,
    };
  }, [
    data,
    error,
    isFetching,
    initialConfig,
    isAuthPage,
    seeded,
    autoFetch,
    fetching,
    refetch,
  ]);

  useLayoutEffect(() => {
    if (!appliesPdfPolicies) return;
    setPdfAccessPolicy(value.config?.honorOwnerPasswords !== false);
  }, [appliesPdfPolicies, value.config?.honorOwnerPasswords]);

  useLayoutEffect(() => {
    if (!appliesPdfPolicies) return;
    setSignedPdfEditPolicy(value.config?.blockSignedPdfEdits === true);
  }, [appliesPdfPolicies, value.config?.blockSignedPdfEdits]);

  useLayoutEffect(() => {
    if (appliesPdfPolicies && value.config?.purviewProtectionEnabled)
      enablePurview();
  }, [appliesPdfPolicies, value.config?.purviewProtectionEnabled]);

  useLayoutEffect(() => {
    if (!appliesPdfPolicies) return;
    return () => setPdfAccessPolicy(true);
  }, [appliesPdfPolicies]);

  return (
    <AppConfigContext.Provider value={value}>
      {children}
    </AppConfigContext.Provider>
  );
};

export function useAppConfig(): AppConfigContextValue {
  const context = useContext(AppConfigContext);
  if (context === undefined) {
    throw new Error("useAppConfig must be used within AppConfigProvider");
  }
  return context;
}
