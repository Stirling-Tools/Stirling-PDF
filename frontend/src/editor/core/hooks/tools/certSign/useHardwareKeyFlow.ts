import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import {
  getHardwareSigningCapabilities,
  hardwareErrorCode,
  listMacKeychainCertificates,
  listPkcs11Certificates,
  listWindowsCertificates,
  type HardwareCertificateInfo,
  type HardwareErrorCode,
  type HardwareSigningCapabilities,
  type Pkcs11LibraryInfo,
} from "@editor/services/hardwareSigningService";
import {
  forgetSigner,
  isSameSigner,
  loadDriverPaths,
  loadRecentSigners,
  rememberDriverPath,
  signerFromCert,
  type RecentSigner,
} from "@editor/services/recentSignerStore";
import {
  canSign,
  digitalIdName,
  driverDisplayName,
  expiryOf,
  isRemovable,
  isSystemCertificate,
  listedKey,
  mergeSources,
  nextValidityChange,
  withoutLoginCertificates,
  type ListedCertificate,
} from "@editor/components/tools/certSign/deviceCertificates";

/**
 * Orchestrates the "Sign as" step: which ID the card stands for, what the device lists, when to
 * poll, and the PIN round trip. The step renders whatever `phase` and `card` say.
 *
 * PIN rule: the PIN is sent only when the user submits it, never by a poll, so polling can never
 * spend a PIN attempt. It lives in `parameters.password` (memory) until signing; nothing here
 * writes it to storage.
 */
export type StepPhase =
  | "checking"
  | "capsFailed"
  | "card"
  | "picker"
  | "waiting"
  | "readError"
  | "noDriver";

export type SignerStatus =
  | "checking"
  | "ready"
  | "absent"
  | "locked"
  | "expired";

export type PinProblem = Extract<HardwareErrorCode, "PIN_INCORRECT">;

export type OsStoreKind = "WINDOWS_STORE" | "MACOS_KEYCHAIN";

export interface PickerEntry extends ListedCertificate {
  usable: boolean;
  /** Expired, not yet valid, or a GUID-named machine certificate. */
  listedLast: boolean;
  system: boolean;
  remembered: boolean;
  /** Known but its card or key is out: still choosable, never chosen for the user, never ends a wait. */
  absent: boolean;
}

/** A card software module whose token is unread: today's backend needs the PIN before listing. */
export interface LockedToken {
  path: string;
  name: string;
  /** Unlock found nothing the list did not already show. */
  alreadyListed: boolean;
  empty: boolean;
}

export interface UnlockState {
  path: string | null;
  submitting: boolean;
  problem: PinProblem | null;
  /** Bumped on each rejected PIN so the shake replays. */
  attempt: number;
  error: "unknown" | null;
}

interface PinBinding {
  path: string;
  slot?: number;
}

export interface SignerCardModel {
  target: RecentSigner;
  cert: HardwareCertificateInfo | null;
  status: SignerStatus;
  /** Who the PIN field is for: the token label when known, else the card software. */
  pinDevice: string;
}

const POLL_MS = 3000;
const MAX_WAIT_MS = 2 * 60 * 1000;

const isOsStoreKind = (
  certType: CertSignParameters["certType"],
): certType is OsStoreKind =>
  certType === "WINDOWS_STORE" || certType === "MACOS_KEYCHAIN";

const isPinProblem = (code: HardwareErrorCode): code is PinProblem =>
  code === "PIN_INCORRECT";

/** A saved automation's choice outranks history: the card stands for what was configured. */
function configuredSigner(params: CertSignParameters): RecentSigner | null {
  if (!params.alias) return null;
  if (params.certType !== "PKCS11" && !isOsStoreKind(params.certType)) {
    return null;
  }
  return {
    source: params.certType,
    alias: params.alias,
    name: params.alias,
    issuer: "",
    notAfter: "",
    pkcs11LibraryPath: params.pkcs11LibraryPath,
    pkcs11Slot: params.pkcs11Slot,
    lastUsed: 0,
  };
}

/**
 * The picker's rows: usable IDs first, then the most recently used, then by name. Expired, not
 * yet valid and machine-named IDs are listed last.
 */
export function toPickerEntries(
  listed: ListedCertificate[],
  recent: RecentSigner[],
): PickerEntry[] {
  const recencyRank = (cert: HardwareCertificateInfo) => {
    const index = recent.findIndex((s) => isSameSigner(s, cert));
    return index === -1 ? recent.length : index;
  };
  return withoutLoginCertificates(listed)
    .map((entry) => {
      const usable = canSign(entry.cert);
      const system = isSystemCertificate(entry.cert);
      return {
        ...entry,
        usable,
        system,
        listedLast: !usable || system,
        remembered: recent.some((s) => isSameSigner(s, entry.cert)),
        absent: entry.cert.device?.present === false,
      };
    })
    .sort(
      (a, b) =>
        Number(a.listedLast) - Number(b.listedLast) ||
        recencyRank(a.cert) - recencyRank(b.cert) ||
        digitalIdName(a.cert).localeCompare(digitalIdName(b.cert)),
    );
}

interface UseHardwareKeyFlowOptions {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled: boolean;
  onChosenCertificateChange?: (cert: HardwareCertificateInfo | null) => void;
}

export function useHardwareKeyFlow({
  parameters,
  onParameterChange,
  disabled,
  onChosenCertificateChange,
}: UseHardwareKeyFlowOptions) {
  const [caps, setCaps] = useState<HardwareSigningCapabilities | null>(null);
  const [capsFailed, setCapsFailed] = useState(false);
  const [capsAttempt, setCapsAttempt] = useState(0);

  const [storeCerts, setStoreCerts] = useState<
    HardwareCertificateInfo[] | null
  >(null);
  const [storeError, setStoreError] = useState(false);
  const [storeLoading, setStoreLoading] = useState(false);

  const [unlocked, setUnlocked] = useState<
    Record<string, HardwareCertificateInfo[]>
  >({});
  const [unlock, setUnlock] = useState<UnlockState>({
    path: null,
    submitting: false,
    problem: null,
    attempt: 0,
    error: null,
  });

  const [recent, setRecent] = useState(loadRecentSigners);
  const [driverPaths] = useState(loadDriverPaths);
  // Drawn from storage at once, so the card says who will sign before the device answers.
  const [target, setTarget] = useState<RecentSigner | null>(
    () => configuredSigner(parameters) ?? loadRecentSigners()[0] ?? null,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tokensShown, setTokensShown] = useState(false);
  const [openLockedPath, setOpenLockedPath] = useState<string | null>(null);
  const [pinFocusPending, setPinFocusPending] = useState(false);
  const [settle, setSettle] = useState(0);
  const [firstUseHint, setFirstUseHint] = useState(false);
  const [autoChosen, setAutoChosen] = useState(false);
  const [stillWaiting, setStillWaiting] = useState(false);
  const [pollEpoch, setPollEpoch] = useState(0);

  // The card software and slot that accepted the PIN in `parameters.password`; null until one
  // did. Mirrored in a ref: a choice made right after a PIN read runs before the re-render.
  const [pinFor, setPinForState] = useState<PinBinding | null>(null);
  const pinForRef = useRef<PinBinding | null>(null);
  const setPinFor = (binding: PinBinding | null) => {
    pinForRef.current = binding;
    setPinForState(binding);
  };
  // Bumped to re-render when validity changes under an open list, or a choice is refused for it.
  const [expiryCheck, setExpiryCheck] = useState(0);

  const paramsRef = useRef(parameters);
  paramsRef.current = parameters;
  // Each PIN read's number: a reply to a superseded read, or for a slot since changed, is dropped.
  const unlockRequest = useRef(0);
  const storeInFlight = useRef<AbortController | null>(null);

  const osStoreKind: OsStoreKind | null = caps?.windowsStoreSupported
    ? "WINDOWS_STORE"
    : caps?.macKeychainSupported
      ? "MACOS_KEYCHAIN"
      : null;
  const pkcs11Supported = caps?.pkcs11Supported ?? false;
  const activePath = parameters.pkcs11LibraryPath ?? "";

  const libraries: Pkcs11LibraryInfo[] = useMemo(() => {
    const detected = caps?.detectedLibraries ?? [];
    const known = new Set(detected.map((l) => l.path));
    const extra = [...driverPaths, activePath]
      .filter((p) => p && !known.has(p) && (known.add(p), true))
      .map((path) => ({ name: driverDisplayName(path), path }));
    return [...detected, ...extra];
  }, [caps, driverPaths, activePath]);
  const driverName = (path: string) =>
    libraries.find((l) => l.path === path)?.name ?? driverDisplayName(path);

  const loadStore = useCallback(
    async (silent: boolean, kind: OsStoreKind | null = osStoreKind) => {
      if (!kind || storeInFlight.current) return;
      const controller = new AbortController();
      storeInFlight.current = controller;
      if (!silent) {
        setStoreLoading(true);
        setStoreError(false);
      }
      try {
        const list =
          kind === "MACOS_KEYCHAIN"
            ? listMacKeychainCertificates
            : listWindowsCertificates;
        setStoreCerts(await list(controller.signal));
        setStoreError(false);
      } catch {
        // A failed poll keeps what is on screen; only a requested read reports it.
        if (!silent) setStoreError(true);
      } finally {
        storeInFlight.current = null;
        if (!silent) setStoreLoading(false);
      }
    },
    [osStoreKind],
  );

  useEffect(() => {
    let cancelled = false;
    setCapsFailed(false);
    getHardwareSigningCapabilities()
      .then((loaded) => {
        if (cancelled) return;
        const params = paramsRef.current;
        const platformStore: OsStoreKind | null = loaded.windowsStoreSupported
          ? "WINDOWS_STORE"
          : loaded.macKeychainSupported
            ? "MACOS_KEYCHAIN"
            : null;
        const runsHere = (signer: RecentSigner) =>
          signer.source === "PKCS11"
            ? loaded.pkcs11Supported
            : signer.source === platformStore;
        const configured = configuredSigner(params);
        const remembered =
          (configured && runsHere(configured) ? configured : null) ??
          loadRecentSigners().find(runsHere) ??
          null;
        setTarget(remembered);

        const kind =
          remembered?.source ??
          (isOsStoreKind(params.certType) && params.certType === platformStore
            ? params.certType
            : (platformStore ?? "PKCS11"));
        if (kind !== params.certType) onParameterChange("certType", kind);

        const path =
          (remembered?.source === "PKCS11"
            ? remembered.pkcs11LibraryPath
            : undefined) ||
          params.pkcs11LibraryPath ||
          loaded.detectedLibraries[0]?.path ||
          loadDriverPaths()[0];
        if (path && path !== params.pkcs11LibraryPath) {
          onParameterChange("pkcs11LibraryPath", path);
        }
        if (
          remembered?.source === "PKCS11" &&
          remembered.pkcs11Slot !== params.pkcs11Slot
        ) {
          onParameterChange("pkcs11Slot", remembered.pkcs11Slot);
        }

        // Off Windows a hardware key signs only through its card software (the macOS keychain
        // cannot export a token key to the JDK), so tokens show up front there.
        const tokensFirst =
          platformStore !== "WINDOWS_STORE" || remembered?.source === "PKCS11";
        setTokensShown(tokensFirst && loaded.pkcs11Supported);
        if (!platformStore && path && !remembered) setOpenLockedPath(path);
        if ((!platformStore && path) || remembered?.source === "PKCS11") {
          setPinFocusPending(true);
        }
        setCaps(loaded);
        if (platformStore) void loadStore(false, platformStore);
      })
      .catch(() => {
        // A failed check (the backend still starting, say) says nothing about which
        // stores exist, so offer a retry rather than switch paths.
        if (!cancelled) setCapsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [capsAttempt]);

  const targetPath =
    target?.source === "PKCS11"
      ? target.pkcs11LibraryPath || activePath
      : activePath;

  const tokenEntries = (path: string): ListedCertificate[] =>
    (unlocked[path] ?? []).map((cert) => ({
      cert,
      key: listedKey(cert, path),
      driverPath: path,
    }));

  const shownPaths = tokensShown
    ? libraries.map((l) => l.path)
    : target?.source === "PKCS11"
      ? [targetPath]
      : [];
  const storeEntries: ListedCertificate[] = (storeCerts ?? []).map((cert) => ({
    cert,
    key: listedKey(cert),
  }));
  const tokenListed = shownPaths.flatMap(tokenEntries);
  // Windows signs a store copy through its own PIN prompt, so that copy wins; the macOS
  // keychain copy of a token key cannot sign, so there the card software's copy wins.
  const merged =
    osStoreKind === "MACOS_KEYCHAIN"
      ? mergeSources(tokenListed, storeEntries)
      : mergeSources(storeEntries, tokenListed);
  const entries = toPickerEntries(merged, recent);

  const lockedTokens: LockedToken[] = tokensShown
    ? libraries.flatMap((l) => {
        const read = unlocked[l.path];
        if (!read) {
          return [
            {
              path: l.path,
              name: l.name,
              alreadyListed: false,
              empty: false,
            },
          ];
        }
        const added = merged.filter((e) => e.driverPath === l.path).length;
        if (added > 0) return [];
        return [
          {
            path: l.path,
            name: l.name,
            alreadyListed: read.length > 0,
            empty: read.length === 0,
          },
        ];
      })
    : [];

  const findTarget = (): HardwareCertificateInfo | null => {
    if (!target) return null;
    const listed =
      target.source === "PKCS11" ? unlocked[targetPath] : storeCerts;
    return listed?.find((c) => isSameSigner(target, c)) ?? null;
  };
  const found = { cert: findTarget() };

  let status: SignerStatus = "checking";
  if (target && caps) {
    const holder = found.cert ?? target;
    const expiry = expiryOf({
      notBefore: holder.notBefore ?? "",
      notAfter: holder.notAfter,
      expired: found.cert?.expired ?? false,
      notYetValid: found.cert?.notYetValid ?? false,
    });
    const expired =
      expiry.state === "expired" || expiry.state === "notYetValid";
    if (target.source !== "PKCS11") {
      if (storeCerts === null) status = "checking";
      else if (!found.cert) status = expired ? "expired" : "absent";
      else if (expired) status = "expired";
      else if (found.cert.device?.present === false) status = "absent";
      else status = "ready";
    } else if (expired) {
      status = "expired";
    } else if (!found.cert) {
      status = unlocked[targetPath] ? "absent" : "locked";
    } else {
      const pinFits =
        pinFor?.path === targetPath &&
        pinFor.slot === parameters.pkcs11Slot &&
        Boolean(parameters.password);
      status = pinFits ? "ready" : "locked";
    }
  }

  const card: SignerCardModel | null = target
    ? {
        target,
        cert: found.cert,
        status,
        pinDevice:
          target.device?.label ??
          (target.source === "PKCS11" ? driverName(targetPath) : ""),
      }
    : null;

  const usableEntries = entries.filter((e) => !e.listedLast && !e.absent);

  // Validity is read at render time: re-render when a listed ID becomes valid or expires, even
  // if nothing else changes (a poll on an unchanged revision renders nothing).
  const validityChangeAt = nextValidityChange(
    found.cert
      ? [...entries.map((e) => e.cert), found.cert]
      : entries.map((e) => e.cert),
  );
  useEffect(() => {
    if (validityChangeAt === null) return;
    const delay = Math.min(validityChangeAt - Date.now() + 1000, 2_147_483_647); // setTimeout's int32 limit
    const timer = window.setTimeout(() => setExpiryCheck((n) => n + 1), delay);
    return () => window.clearTimeout(timer);
    // expiryCheck re-arms the wait when the int32 clamp fired it before the boundary.
  }, [validityChangeAt, expiryCheck]);
  const capsReady = caps !== null;
  const storeReady = !osStoreKind || storeCerts !== null || storeError;
  const noDriver = pkcs11Supported && libraries.length === 0;

  const targetInStore = !target || target.source !== "PKCS11";
  let phase: StepPhase;
  if (capsFailed) phase = "capsFailed";
  else if (!capsReady) phase = target ? "card" : "checking";
  else if (storeError && storeCerts === null && targetInStore && !tokensShown)
    phase = "readError";
  else if (!target && !storeReady) phase = "checking";
  else if (card && !pickerOpen) phase = "card";
  else if (tokensShown && noDriver && entries.length === 0) phase = "noDriver";
  else if (entries.length === 0 && lockedTokens.length === 0) phase = "waiting";
  else phase = "picker";

  // Remembered and expired: the card stays to say why, and the picker opens under it.
  const expiredWithAlternatives =
    phase === "card" && status === "expired" && usableEntries.length > 0;

  const chosen = status === "ready" ? found.cert : null;
  const wantedAlias = chosen?.alias;
  useEffect(() => {
    // Until the device answers, a configured alias (a saved automation's) stays as it is.
    if (status === "checking") return;
    if (parameters.alias !== wantedAlias) {
      onParameterChange("alias", wantedAlias);
    }
  }, [status, wantedAlias, parameters.alias, onParameterChange]);

  useEffect(() => {
    onChosenCertificateChange?.(chosen);
  }, [chosen, onChosenCertificateChange]);

  // What the user reviewed, so signing refuses another certificate or a copy of this one
  // that is no longer on their security key.
  const chosenSha256 = chosen?.sha256;
  const chosenOnToken = chosen ? isRemovable(chosen) : false;
  const targetKey = target
    ? `${target.source}|${target.sha256 ?? target.alias}`
    : null;
  const tokenRequiredFor = useRef(targetKey);
  useEffect(() => {
    if (parameters.expectedCertificateSha256 !== chosenSha256) {
      onParameterChange("expectedCertificateSha256", chosenSha256);
    }
    // A refresh after the key is unplugged can list the login-keychain copy under the same
    // alias; the token requirement stays with the chosen ID until the user picks another.
    const sameSelection = tokenRequiredFor.current === targetKey;
    tokenRequiredFor.current = targetKey;
    const required =
      (chosenOnToken && chosen?.source !== "PKCS11") ||
      (sameSelection && Boolean(parameters.requireToken));
    if (Boolean(parameters.requireToken) !== required) {
      onParameterChange("requireToken", required || undefined);
    }
  }, [
    chosen,
    chosenSha256,
    chosenOnToken,
    targetKey,
    parameters.expectedCertificateSha256,
    parameters.requireToken,
    onParameterChange,
  ]);

  const previousStatus = useRef(status);
  useEffect(() => {
    if (previousStatus.current === "absent" && status === "ready") {
      setSettle((n) => n + 1);
    }
    previousStatus.current = status;
  }, [status]);

  const doUnlock = useCallback(
    async (path: string) => {
      const pin = paramsRef.current.password;
      if (!path || !pin) return;
      if (paramsRef.current.pkcs11LibraryPath !== path) {
        onParameterChange("pkcs11LibraryPath", path);
      }
      const request = ++unlockRequest.current;
      const slot = paramsRef.current.pkcs11Slot;
      const stale = () =>
        request !== unlockRequest.current ||
        paramsRef.current.pkcs11Slot !== slot ||
        paramsRef.current.pkcs11LibraryPath !== path;
      setUnlock((prev) => ({ ...prev, path, submitting: true, error: null }));
      try {
        const certs = await listPkcs11Certificates({
          libraryPath: path,
          slot,
          pin,
        });
        if (stale()) return null;
        setUnlocked((prev) => ({ ...prev, [path]: certs }));
        setPinFor({ path, slot });
        setUnlock((prev) => ({ ...prev, submitting: false, problem: null }));
        if (!caps?.detectedLibraries.some((l) => l.path === path)) {
          rememberDriverPath(path);
        }
        setOpenLockedPath(null);
        return certs;
      } catch (error) {
        const code = await hardwareErrorCode(error);
        if (stale()) return null;
        if (isPinProblem(code)) {
          onParameterChange("password", "");
          setUnlock((prev) => ({
            ...prev,
            submitting: false,
            problem: code,
            attempt: prev.attempt + 1,
          }));
        } else {
          setUnlock((prev) => ({
            ...prev,
            submitting: false,
            problem: null,
            error: "unknown",
          }));
        }
        return null;
      }
    },
    [caps, onParameterChange],
  );

  const choose = (entry: PickerEntry, how: "user" | "auto" = "user") => {
    const { cert, driverPath } = entry;
    if (cert.source === "SERVER") return;
    if (!canSign(cert)) {
      setExpiryCheck((n) => n + 1);
      return;
    }
    const signer = signerFromCert(cert, digitalIdName(cert), {
      pkcs11LibraryPath: driverPath,
      pkcs11Slot: paramsRef.current.pkcs11Slot,
    });
    if (!signer) return;
    if (cert.source !== paramsRef.current.certType) {
      onParameterChange("certType", cert.source);
    }
    if (cert.source === "PKCS11") {
      if (driverPath && driverPath !== paramsRef.current.pkcs11LibraryPath) {
        onParameterChange("pkcs11LibraryPath", driverPath);
      }
      // A PIN another card software or slot accepted must never reach this one's token.
      const binding = pinForRef.current;
      const pinFits =
        binding !== null &&
        binding.path === driverPath &&
        binding.slot === paramsRef.current.pkcs11Slot;
      if (!pinFits) {
        setPinFor(null);
        if (paramsRef.current.password) onParameterChange("password", "");
      }
      if (!unlocked[driverPath ?? ""] || !pinFits) setPinFocusPending(true);
    } else if (paramsRef.current.password) {
      onParameterChange("password", "");
    }
    setUnlock((prev) => ({ ...prev, problem: null, error: null }));
    setTarget(signer);
    setPickerOpen(false);
    setAutoChosen(how === "auto");
    setFirstUseHint(
      how === "user" &&
        cert.source !== "PKCS11" &&
        isRemovable(cert) &&
        !recent.some((s) => isSameSigner(s, cert)),
    );
  };

  // One usable ID and nothing on the card: there is nothing to choose.
  const onlyUsable =
    !target &&
    storeReady &&
    lockedTokens.length === 0 &&
    usableEntries.length === 1
      ? usableEntries[0]
      : null;
  useEffect(() => {
    if (onlyUsable) choose(onlyUsable, "auto");
  }, [onlyUsable?.key]);

  // Read after the PIN reply lands: the user may have chosen an ID, or the store re-listed, meanwhile.
  const latest = useRef({ target, storeEntries });
  latest.current = { target, storeEntries };

  /** Drops the reply of any PIN read in flight: the form, card software or slot it was for changed. */
  const cancelPendingUnlock = () => {
    unlockRequest.current += 1;
    setUnlock((prev) => ({ ...prev, submitting: false }));
  };

  const unlockFromPicker = async (path: string) => {
    const before = new Set(merged.map((e) => e.key));
    const certs = await doUnlock(path);
    if (!certs || latest.current.target) return;
    const fresh = mergeSources(
      latest.current.storeEntries,
      certs.map((cert) => ({
        cert,
        key: listedKey(cert, path),
        driverPath: path,
      })),
    ).filter(
      (e) => !before.has(e.key) && e.driverPath === path && canSign(e.cert),
    );
    if (fresh.length === 1) {
      const [entry] = fresh;
      choose(
        {
          ...entry,
          usable: true,
          listedLast: false,
          system: false,
          remembered: false,
          absent: false,
        },
        "auto",
      );
    }
  };

  // Only the OS store is re-read: a card's IDs need its PIN, which a poll never sends.
  const relist = useCallback(() => loadStore(true), [loadStore]);
  const relistRef = useRef(relist);
  relistRef.current = relist;

  const pollWanted =
    !disabled &&
    (phase === "waiting" ||
      (phase === "picker" && usableEntries.length === 0) ||
      (phase === "card" && status === "absent")) &&
    Boolean(osStoreKind);

  useEffect(() => {
    if (!pollWanted) return;
    setStillWaiting(false);
    const started = Date.now();
    let busy = false;
    let stopped = false;
    let timer: number | undefined;

    const check = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        await relistRef.current();
      } catch {
        // The next tick tries again; a poll never reports errors.
      } finally {
        busy = false;
      }
    };

    const schedule = () => {
      if (stopped) return;
      if (Date.now() - started > MAX_WAIT_MS) {
        stopped = true;
        setStillWaiting(true);
        return;
      }
      timer = window.setTimeout(async () => {
        await check();
        schedule();
      }, POLL_MS);
    };

    const onFocus = () => {
      void check();
    };
    window.addEventListener("focus", onFocus);
    schedule();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [pollWanted, pollEpoch]);

  return {
    phase,
    caps,
    osStoreKind,
    pkcs11Supported,
    noDriver,
    card,
    pickerOpen,
    expiredWithAlternatives,
    entries,
    lockedTokens,
    tokensShown,
    openLockedPath,
    activePath,
    activeDriverName: activePath ? driverName(activePath) : "",
    libraries,
    unlock,
    pinFocusPending,
    pinFocused: () => setPinFocusPending(false),
    settle,
    firstUseHint,
    autoChosen,
    stillWaiting,
    storeLoading,
    storeError,
    tokenError: unlock.error === "unknown" ? unlock.path : null,
    retryCapabilities: () => setCapsAttempt((n) => n + 1),
    refresh: () => {
      void loadStore(false);
      setPollEpoch((n) => n + 1);
    },
    retryWaiting: () => {
      setUnlock((prev) => ({ ...prev, error: null }));
      void relist();
      setPollEpoch((n) => n + 1);
    },
    choose: (entry: PickerEntry) => choose(entry),
    openPicker: () => setPickerOpen(true),
    closePicker: () => setPickerOpen(false),
    showTokens: () => {
      setTokensShown(true);
      // A remembered ID's card would cover the card software while its store cannot be read.
      if (storeError) setPickerOpen(true);
      if (activePath) {
        setOpenLockedPath(activePath);
        setPinFocusPending(true);
      }
    },
    openLockedToken: (path: string) => {
      cancelPendingUnlock();
      setOpenLockedPath(path);
      setUnlock((prev) => ({ ...prev, problem: null, error: null }));
      if (paramsRef.current.password) onParameterChange("password", "");
      setPinFocusPending(true);
    },
    unlockToken: (path: string) => void unlockFromPicker(path),
    unlockCard: () => {
      if (target?.source === "PKCS11") void doUnlock(targetPath);
    },
    setPin: (pin: string) => {
      setUnlock((prev) => ({ ...prev, problem: null, error: null }));
      setPinFor(null);
      onParameterChange("password", pin);
    },
    setDriver: (path: string) => {
      cancelPendingUnlock();
      onParameterChange("pkcs11LibraryPath", path);
      setOpenLockedPath(path || null);
      if (pinForRef.current?.path !== path) {
        setPinFor(null);
        if (paramsRef.current.password) onParameterChange("password", "");
      }
    },
    setSlot: (slot: number | undefined) => {
      onParameterChange("pkcs11Slot", slot);
      cancelPendingUnlock();
      setUnlocked({});
      setPinFor(null);
      if (paramsRef.current.password) onParameterChange("password", "");
    },
    forget: (entry: PickerEntry) => {
      forgetSigner(entry.cert);
      setRecent(loadRecentSigners());
      if (target && isSameSigner(target, entry.cert)) setTarget(null);
    },
  };
}

export type HardwareKeyFlow = ReturnType<typeof useHardwareKeyFlow>;
