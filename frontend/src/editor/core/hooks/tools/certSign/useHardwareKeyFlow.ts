import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import {
  getHardwarePresence,
  getHardwareSigningCapabilities,
  hardwareErrorCode,
  listMacKeychainCertificates,
  listPkcs11Certificates,
  listPkcs11Tokens,
  listWindowsCertificates,
  type HardwareCertificateInfo,
  type HardwareErrorCode,
  type HardwarePresence,
  type HardwareSigningCapabilities,
  type Pkcs11LibraryInfo,
  type Pkcs11TokenInfo,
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

export type PinProblem = Extract<
  HardwareErrorCode,
  "PIN_INCORRECT" | "PIN_COUNT_LOW" | "PIN_FINAL_TRY" | "PIN_LOCKED"
>;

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
  /** The row's identity: the module path, or path and slot when one module shows several tokens. */
  key: string;
  path: string;
  /** The token's slot ID when the listing named it; unset leaves the choice to the backend. */
  slot?: number;
  name: string;
  /** Unlock found nothing the list did not already show. */
  alreadyListed: boolean;
  empty: boolean;
  /** The reader has a PIN pad: it is unlocked from the reader, with no PIN typed here. */
  pinPad: boolean;
}

export interface UnlockState {
  path: string | null;
  /** The slot the last PIN read logged into; unset when the backend chose it. */
  slot?: number;
  submitting: boolean;
  problem: PinProblem | null;
  /** Bumped on each rejected PIN so the shake replays. */
  attempt: number;
  error: "absent" | "unknown" | null;
}

interface PinBinding {
  path: string;
  slot?: number;
}

export interface SignerCardModel {
  target: RecentSigner;
  cert: HardwareCertificateInfo | null;
  status: SignerStatus;
  /** PIN-pad reader: the PIN is typed on the reader, so the app shows no field. */
  pinPad: boolean;
  /** Who the PIN field is for: the token label when known, else the card software. */
  pinDevice: string;
}

const PRESENCE_POLL_MS = 1500;
const STORE_POLL_MS = 3000;
const RELIST_AT_LEAST_EVERY_MS = 15_000;
/** Failed presence reads in a row before polling falls back to re-listing on every tick. */
const PRESENCE_MISSES_BEFORE_FALLBACK = 3;
const POLLS_BEFORE_PRESENCE_RETRY = 10;
const MAX_WAIT_MS = 2 * 60 * 1000;

const isOsStoreKind = (
  certType: CertSignParameters["certType"],
): certType is OsStoreKind =>
  certType === "WINDOWS_STORE" || certType === "MACOS_KEYCHAIN";

const isPinProblem = (code: HardwareErrorCode): code is PinProblem =>
  code === "PIN_INCORRECT" ||
  code === "PIN_COUNT_LOW" ||
  code === "PIN_FINAL_TRY" ||
  code === "PIN_LOCKED";

/** IDs a PIN read from one token, and which token that was, so a swapped card is noticed. */
interface UnlockedRead {
  path: string;
  /** Unset when the backend chose the slot. */
  slot?: number;
  certs: HardwareCertificateInfo[];
  /** The token's serial when it reports one; null when its identity is unknown. */
  token: string | null;
}

const unlockKey = (path: string, slot: number | undefined) =>
  `${path}#${slot ?? ""}`;

// The serial only: the label can be the reader's name, shared by every card put in it.
const tokenIdentity = (token: Pkcs11TokenInfo) => token.serial || null;

/** A token is in but shows nothing until login: its IDs are private objects, so it needs the PIN. */
const hidesIdsUntilLogin = (tokens: Pkcs11TokenInfo[] | null | undefined) =>
  Array.isArray(tokens) &&
  tokens.some(
    (t) => t.present && t.loginRequired && t.certificates.length === 0,
  );

/** Token certificates take the token's identity when the certificate does not carry one. */
function certsOfTokens(
  tokens: Pkcs11TokenInfo[],
): { cert: HardwareCertificateInfo; token: Pkcs11TokenInfo }[] {
  return tokens.flatMap((token) =>
    token.certificates.map((cert) => ({
      token,
      cert: {
        ...cert,
        device: cert.device ?? {
          kind: token.kind ?? "unknown",
          label: token.label,
          manufacturer: token.manufacturer,
          removable: true,
          present: token.present,
        },
      },
    })),
  );
}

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

  // Per card software path. undefined: not asked yet; null: this backend cannot list without a PIN.
  const [tokenInfo, setTokenInfo] = useState<
    Record<string, Pkcs11TokenInfo[] | null>
  >({});
  // IDs read after a PIN, per module and slot (`unlockKey`), with the token they came from.
  const [unlocked, setUnlocked] = useState<Record<string, UnlockedRead>>({});
  const unlockedRef = useRef(unlocked);
  unlockedRef.current = unlocked;
  const tokenInfoRef = useRef(tokenInfo);
  tokenInfoRef.current = tokenInfo;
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
  // The open locked row's key: its module path, which is the key unless a module shows several tokens.
  const [openLockedPath, setOpenLockedPath] = useState<string | null>(null);
  const [pinFocusPending, setPinFocusPending] = useState(false);
  const [tokenInfoLoading, setTokenInfoLoading] = useState<
    Record<string, boolean>
  >({});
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
  const presenceSupported = useRef<boolean | null>(null);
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
    /** True once the store has been read; false when the read failed or another was in flight. */
    async (
      silent: boolean,
      kind: OsStoreKind | null = osStoreKind,
    ): Promise<boolean> => {
      if (!kind) return true;
      if (storeInFlight.current) return false;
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
        return true;
      } catch {
        // A failed poll keeps what is on screen; only a requested read reports it.
        if (!silent) setStoreError(true);
        return false;
      } finally {
        storeInFlight.current = null;
        if (!silent) setStoreLoading(false);
      }
    },
    [osStoreKind],
  );

  /**
   * Drops IDs read after a PIN whose token a fresh listing shows gone or replaced, and the PIN
   * that token accepted: neither may reach whatever is in that slot now.
   */
  const forgetChangedTokens = (path: string, tokens: Pkcs11TokenInfo[]) => {
    const stale = Object.entries(unlockedRef.current).filter(([, read]) => {
      if (read.path !== path) return false;
      const now = tokens.find(
        (t) => t.present && (read.slot === undefined || t.slot === read.slot),
      );
      // An unknown identity cannot rule out a swap, so a fresh listing retires those IDs.
      return !now || read.token === null || tokenIdentity(now) !== read.token;
    });
    if (!stale.length) return;
    const kept = { ...unlockedRef.current };
    stale.forEach(([key]) => delete kept[key]);
    unlockedRef.current = kept;
    setUnlocked((prev) => {
      const next = { ...prev };
      stale.forEach(([key]) => delete next[key]);
      return next;
    });
    const binding = pinForRef.current;
    if (
      binding?.path === path &&
      stale.some(
        ([, read]) => read.slot === undefined || read.slot === binding.slot,
      )
    ) {
      setPinFor(null);
      if (paramsRef.current.password) onParameterChange("password", "");
    }
  };

  /** The identity of the present token a PIN read for `slot` would reach, or null if unknown. */
  const listedToken = (path: string, slot: number | undefined) => {
    const listed = tokenInfoRef.current[path];
    const present = Array.isArray(listed)
      ? listed.filter((t) => t.present)
      : [];
    const token =
      slot !== undefined
        ? present.find((t) => t.slot === slot)
        : present.length === 1
          ? present[0]
          : undefined;
    return token ? tokenIdentity(token) : null;
  };

  const tokenReads = useRef<Record<string, number>>({});
  const loadTokenInfo = useCallback(
    /** `quiet`: a poll's re-read, which must not turn the card to "checking" and so end the poll. */
    async (
      path: string,
      signal?: AbortSignal,
      quiet = false,
    ): Promise<boolean> => {
      if (!path) return true;
      if (!quiet) setTokenInfoLoading((prev) => ({ ...prev, [path]: true }));
      // Only the newest read of a module may write: an older one finishing late is stale.
      const read = (tokenReads.current[path] ?? 0) + 1;
      tokenReads.current[path] = read;
      const superseded = () => tokenReads.current[path] !== read;
      try {
        // Every slot, never the signing slot: choosing one ID must not hide the others.
        const tokens = await listPkcs11Tokens({ libraryPath: path }, signal);
        if (superseded()) return false;
        // A failed re-read keeps the last good listing; null only marks a module never listed.
        const previous = tokenInfoRef.current[path];
        const listing = tokens ?? (Array.isArray(previous) ? previous : null);
        // Updated now, not on the next render: a PIN reply landing first must see this card.
        tokenInfoRef.current = { ...tokenInfoRef.current, [path]: listing };
        setTokenInfo((prev) => ({ ...prev, [path]: listing }));
        if (tokens) {
          forgetChangedTokens(path, tokens);
          // A fresh read that finds the failed slot's token present ends the absence it reported.
          setUnlock((prev) =>
            prev.error === "absent" &&
            prev.path === path &&
            tokens.some(
              (t) =>
                t.present && (prev.slot === undefined || t.slot === prev.slot),
            )
              ? { ...prev, error: null }
              : prev,
          );
        }
        return tokens !== null;
      } catch {
        if (superseded()) return false;
        setTokenInfo((prev) => ({ ...prev, [path]: prev[path] ?? null }));
        return false;
      } finally {
        if (!quiet) {
          setTokenInfoLoading((prev) => ({ ...prev, [path]: false }));
        }
      }
    },
    [],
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
        if (loaded.pkcs11Supported && tokensFirst) {
          new Set(
            [path, ...loaded.detectedLibraries.map((l) => l.path)].filter(
              (p): p is string => Boolean(p),
            ),
          ).forEach((p) => void loadTokenInfo(p));
        }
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

  // Memoised so a certificate keeps its identity between renders: the chosen one feeds effects.
  const tokenCerts = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(tokenInfo).map(([path, info]) => [
          path,
          info ? certsOfTokens(info) : null,
        ]),
      ),
    [tokenInfo],
  );

  // IDs read after the PIN (private ones included) plus any the latest listing shows that they lack.
  const readsOf = (path: string) =>
    Object.values(unlocked).filter((read) => read.path === path);
  const tokenEntries = (path: string): ListedCertificate[] => {
    const read: ListedCertificate[] = readsOf(path).flatMap(({ certs, slot }) =>
      certs.map((cert) => ({
        cert,
        key: listedKey(cert, path),
        driverPath: path,
        slot: slot ?? parameters.pkcs11Slot,
      })),
    );
    const readShas = new Set(read.map((e) => e.cert.sha256));
    const listed: ListedCertificate[] = (tokenCerts[path] ?? [])
      .filter(({ token, cert }) => token.present && !readShas.has(cert.sha256))
      .map(({ cert, token }) => ({
        cert,
        key: listedKey(cert, path),
        driverPath: path,
        slot: token.slot,
      }));
    return [...read, ...listed];
  };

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

  /** Rows for tokens whose IDs need a PIN; a token stays listed until its own PIN is read. */
  const lockedRowsOf = (path: string, name: string): LockedToken[] => {
    const info = tokenInfo[path];
    const readRow = (key: string, read: UnlockedRead): LockedToken[] => {
      const added = merged.filter(
        (e) =>
          e.driverPath === path &&
          (read.slot === undefined || e.slot === read.slot),
      ).length;
      if (added > 0) return [];
      return [
        {
          key,
          path,
          slot: read.slot,
          name,
          alreadyListed: read.certs.length > 0,
          empty: read.certs.length === 0,
          pinPad: false,
        },
      ];
    };
    if (Array.isArray(info)) {
      const hidden = info.filter(
        (t) => t.present && t.loginRequired && !t.certificates.length,
      );
      // Several tokens behind one module each get a row, so the PIN goes to the right one.
      const several = hidden.length > 1;
      return hidden.flatMap((t) => {
        const key = several ? unlockKey(path, t.slot) : path;
        const read = unlocked[unlockKey(path, t.slot)];
        if (read) return readRow(key, read);
        return [
          {
            key,
            path,
            slot: t.slot,
            name: several ? t.label || name : name,
            alreadyListed: false,
            empty: false,
            pinPad: Boolean(t.protectedAuthPath),
          },
        ];
      });
    }
    // Not listed yet, or this backend cannot list before a PIN: one row for the module.
    const read = readsOf(path)[0];
    if (read) return readRow(path, read);
    const waiting =
      info === null ||
      // An open PIN form stays mounted while its module is read.
      !tokenInfoLoading[path] ||
      path === openLockedPath;
    return waiting
      ? [
          {
            key: path,
            path,
            name,
            alreadyListed: false,
            empty: false,
            pinPad: false,
          },
        ]
      : [];
  };
  const lockedTokens: LockedToken[] = tokensShown
    ? libraries.flatMap((l) => lockedRowsOf(l.path, l.name))
    : [];

  const findTarget = (): {
    cert: HardwareCertificateInfo | null;
    token: Pkcs11TokenInfo | null;
    via: "store" | "unlocked" | "info" | null;
  } => {
    if (!target) return { cert: null, token: null, via: null };
    if (target.source !== "PKCS11") {
      const cert = storeCerts?.find((c) => isSameSigner(target, c)) ?? null;
      return { cert, token: null, via: cert ? "store" : null };
    }
    const read = readsOf(targetPath)
      .flatMap((r) => r.certs)
      .find((c) => isSameSigner(target, c));
    if (read) return { cert: read, token: null, via: "unlocked" };
    const hit = tokenCerts[targetPath]?.find(({ cert }) =>
      isSameSigner(target, cert),
    );
    return hit
      ? { cert: hit.cert, token: hit.token, via: "info" }
      : { cert: null, token: null, via: null };
  };
  const found = findTarget();

  // The target's token by its slot, so a token whose IDs are private (none listed) still resolves.
  const targetToken = ((): Pkcs11TokenInfo | null => {
    if (target?.source !== "PKCS11") return null;
    if (found.token) return found.token;
    const tokens = tokenInfo[targetPath];
    if (!Array.isArray(tokens)) return null;
    const slot = target.pkcs11Slot ?? parameters.pkcs11Slot;
    if (slot !== undefined) return tokens.find((t) => t.slot === slot) ?? null;
    const present = tokens.filter((t) => t.present);
    return present.length === 1 ? present[0] : null;
  })();
  // A PIN-pad reader takes the PIN itself; an explicit loginRequired=false needs none at all.
  const noPinNeeded =
    Boolean(targetToken?.present) &&
    (Boolean(targetToken?.protectedAuthPath) ||
      targetToken?.loginRequired === false);
  const pinFits =
    pinFor?.path === targetPath &&
    pinFor.slot === parameters.pkcs11Slot &&
    Boolean(parameters.password);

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
    } else if (
      unlock.error === "absent" &&
      unlock.path === targetPath &&
      (unlock.slot === undefined ||
        unlock.slot === (target.pkcs11Slot ?? parameters.pkcs11Slot))
    ) {
      status = "absent";
    } else if (found.via === "unlocked") {
      status = pinFits || noPinNeeded ? "ready" : "locked";
    } else if (found.via === "info") {
      status =
        found.token?.present === false
          ? "absent"
          : pinFits || noPinNeeded
            ? "ready"
            : "locked";
    } else if (readsOf(targetPath).length) {
      status = "absent";
    } else if (tokenInfoLoading[targetPath]) {
      status = "checking";
    } else if (hidesIdsUntilLogin(tokenInfo[targetPath])) {
      status = "locked";
    } else if (Array.isArray(tokenInfo[targetPath])) {
      status = "absent";
    } else {
      status = unlock.error === "absent" ? "absent" : "locked";
    }
  }

  const card: SignerCardModel | null = target
    ? {
        target,
        cert: found.cert,
        status,
        pinPad: Boolean(targetToken?.protectedAuthPath),
        pinDevice:
          targetToken?.label ??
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
    /** `slotId`: the token a picker row stands for; the selected slot when unset. */
    async (path: string, pinPad = false, slotId?: number) => {
      const pin = paramsRef.current.password;
      if (!path || (!pin && !pinPad)) return;
      if (paramsRef.current.pkcs11LibraryPath !== path) {
        onParameterChange("pkcs11LibraryPath", path);
      }
      if (slotId !== undefined && slotId !== paramsRef.current.pkcs11Slot) {
        onParameterChange("pkcs11Slot", slotId);
      }
      const request = ++unlockRequest.current;
      const slot = slotId ?? paramsRef.current.pkcs11Slot;
      const listingAtStart = tokenInfoRef.current[path];
      const tokenAtStart = listedToken(path, slot);
      // A listing that arrived meanwhile and shows another token (or one with no serial to
      // compare) means the reply may belong to a card no longer there.
      const tokenChanged = () =>
        tokenInfoRef.current[path] !== listingAtStart &&
        (tokenAtStart === null || listedToken(path, slot) !== tokenAtStart);
      // A reply dropped while its read is still the current one must still end "submitting".
      const dropReply = () => {
        if (request === unlockRequest.current) {
          setUnlock((prev) => ({ ...prev, submitting: false }));
        }
        return null;
      };
      const stale = () =>
        request !== unlockRequest.current ||
        paramsRef.current.pkcs11Slot !== slot ||
        paramsRef.current.pkcs11LibraryPath !== path ||
        tokenChanged();
      setUnlock((prev) => ({
        ...prev,
        path,
        slot,
        submitting: true,
        error: null,
      }));
      try {
        const certs = await listPkcs11Certificates({
          libraryPath: path,
          slot,
          pin: pinPad ? undefined : pin,
        });
        if (stale()) return dropReply();
        const read: UnlockedRead = { path, slot, certs, token: tokenAtStart };
        // In the ref at once: a listing that lands before the next render must be able to retire it.
        unlockedRef.current = {
          ...unlockedRef.current,
          [unlockKey(path, slot)]: read,
        };
        setUnlocked((prev) => ({ ...prev, [unlockKey(path, slot)]: read }));
        setPinFor({ path, slot });
        setUnlock((prev) => ({ ...prev, submitting: false, problem: null }));
        if (!caps?.detectedLibraries.some((l) => l.path === path)) {
          rememberDriverPath(path);
        }
        setOpenLockedPath(null);
        return certs;
      } catch (error) {
        const code = await hardwareErrorCode(error);
        if (stale()) return dropReply();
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
            error: code === "TOKEN_ABSENT" ? "absent" : "unknown",
          }));
          // The cached listing still says present: re-read it so the wait for the key starts.
          if (code === "TOKEN_ABSENT")
            void loadTokenInfo(path, undefined, true);
        }
        return null;
      }
    },
    [caps, onParameterChange, loadTokenInfo],
  );

  const choose = (entry: PickerEntry, how: "user" | "auto" = "user") => {
    const { cert, driverPath } = entry;
    if (cert.source === "SERVER") return;
    if (!canSign(cert)) {
      setExpiryCheck((n) => n + 1);
      return;
    }
    const slot = entry.slot ?? paramsRef.current.pkcs11Slot;
    const signer = signerFromCert(cert, digitalIdName(cert), {
      pkcs11LibraryPath: driverPath,
      pkcs11Slot: slot,
    });
    if (!signer) return;
    if (cert.source !== paramsRef.current.certType) {
      onParameterChange("certType", cert.source);
    }
    if (cert.source === "PKCS11") {
      if (driverPath && driverPath !== paramsRef.current.pkcs11LibraryPath) {
        onParameterChange("pkcs11LibraryPath", driverPath);
      }
      if (slot !== paramsRef.current.pkcs11Slot) {
        onParameterChange("pkcs11Slot", slot);
      }
      // A PIN another card software or slot accepted must never reach this one's token.
      const binding = pinForRef.current;
      const pinFits =
        binding !== null &&
        binding.path === driverPath &&
        binding.slot === slot;
      if (!pinFits) {
        setPinFor(null);
        if (paramsRef.current.password) onParameterChange("password", "");
      }
      if (!readsOf(driverPath ?? "").length || !pinFits) {
        setPinFocusPending(true);
      }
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

  const unlockFromPicker = async (row: LockedToken) => {
    const { path } = row;
    const before = new Set(merged.map((e) => e.key));
    const certs = await doUnlock(path, row.pinPad, row.slot);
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

  const relist = useCallback(
    /** True when every read succeeded, so a presence revision can be taken as seen. */
    async (signal: AbortSignal): Promise<boolean> => {
      let complete = await loadStore(true);
      const paths = tokensShown
        ? libraries.map((l) => l.path)
        : target?.source === "PKCS11"
          ? [targetPath]
          : [];
      for (const path of paths) {
        // Only re-read what can be read without a PIN.
        if (Array.isArray(tokenInfo[path])) {
          complete = (await loadTokenInfo(path, signal, true)) && complete;
        }
      }
      return complete;
    },
    [
      loadStore,
      loadTokenInfo,
      tokensShown,
      libraries,
      target,
      targetPath,
      tokenInfo,
    ],
  );
  const relistRef = useRef(relist);
  relistRef.current = relist;

  const canPollTokens = shownPaths.some((p) => Array.isArray(tokenInfo[p]));
  const pollWanted =
    !disabled &&
    (phase === "waiting" ||
      (phase === "picker" && usableEntries.length === 0) ||
      (phase === "card" && status === "absent")) &&
    (Boolean(osStoreKind) || canPollTokens);

  useEffect(() => {
    if (!pollWanted) return;
    setStillWaiting(false);
    const started = Date.now();
    const controller = new AbortController();
    let lastRevision: string | null = null;
    let lastRelistAt = 0;
    let presenceMisses = 0;
    let fallbackPolls = 0;
    let busy = false;
    // A forced re-list asked for while a check runs: done once that check ends, not dropped.
    let forcePending = false;
    let stopped = false;
    let timer: number | undefined;

    /** `force`: re-list even on an unchanged revision, as returning to the window does. */
    const check = async (force = false): Promise<void> => {
      if (busy) {
        forcePending ||= force;
        return;
      }
      if (document.hidden) return;
      busy = true;
      const relist = async () => {
        lastRelistAt = Date.now();
        return relistRef.current(controller.signal);
      };
      try {
        let presence: HardwarePresence | null = null;
        if (presenceSupported.current !== false) {
          presence = await getHardwarePresence(controller.signal);
          if (presence) {
            presenceSupported.current = true;
            presenceMisses = 0;
          } else if (++presenceMisses >= PRESENCE_MISSES_BEFORE_FALLBACK) {
            presenceSupported.current = false;
          }
        } else if (++fallbackPolls % POLLS_BEFORE_PRESENCE_RETRY === 0) {
          // A platform that could not be watched may be watchable now (a reader plugged in).
          presenceSupported.current = null;
          presenceMisses = 0;
        }
        if (presence) {
          // The first answer also re-lists: a key may have arrived since the last listing.
          // A revision counts as seen only once its re-list succeeded, so a failed read retries.
          // Still re-listed now and then: a key pulled and put back between two reads can leave
          // the revision unchanged over a listing that missed it.
          const due =
            force ||
            presence.revision !== lastRevision ||
            Date.now() - lastRelistAt >= RELIST_AT_LEAST_EVERY_MS;
          if (due && (await relist())) {
            const after = await getHardwarePresence(controller.signal);
            if (after?.revision === presence.revision) {
              lastRevision = presence.revision;
            }
          }
        } else {
          await relist();
        }
      } catch {
        // The next tick tries again; a poll never reports errors.
      } finally {
        busy = false;
      }
      if (forcePending && !stopped) {
        forcePending = false;
        await check(true);
      }
    };

    const schedule = () => {
      if (stopped) return;
      if (Date.now() - started > MAX_WAIT_MS) {
        stopped = true;
        setStillWaiting(true);
        return;
      }
      const delay =
        presenceSupported.current === false ? STORE_POLL_MS : PRESENCE_POLL_MS;
      timer = window.setTimeout(async () => {
        await check();
        schedule();
      }, delay);
    };

    const onFocus = () => {
      void check(true);
    };
    window.addEventListener("focus", onFocus);
    schedule();
    return () => {
      stopped = true;
      controller.abort();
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
      for (const path of shownPaths) {
        if (Array.isArray(tokenInfo[path])) void loadTokenInfo(path);
      }
      setPollEpoch((n) => n + 1);
    },
    retryWaiting: () => {
      // An absence a failed login reported stands until a fresh read finds the token.
      setUnlock((prev) =>
        prev.error === "absent" ? prev : { ...prev, error: null },
      );
      void relist(new AbortController().signal);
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
      libraries.forEach((l) => {
        if (tokenInfo[l.path] === undefined) void loadTokenInfo(l.path);
      });
    },
    openLockedToken: (key: string) => {
      cancelPendingUnlock();
      setOpenLockedPath(key);
      setUnlock((prev) => ({ ...prev, problem: null, error: null }));
      if (paramsRef.current.password) onParameterChange("password", "");
      setPinFocusPending(true);
    },
    /** `key`: a locked row's key, which names its module and, when it has several tokens, the slot. */
    unlockToken: (key: string) => {
      const row = lockedTokens.find((t) => t.key === key);
      if (row) void unlockFromPicker(row);
    },
    unlockCard: () => {
      if (target?.source === "PKCS11") void doUnlock(targetPath, card?.pinPad);
    },
    setPin: (pin: string) => {
      setUnlock((prev) =>
        prev.problem === "PIN_LOCKED"
          ? prev
          : { ...prev, problem: null, error: null },
      );
      setPinFor(null);
      onParameterChange("password", pin);
    },
    /** `typed`: still being typed by hand, so the module is read only on commitDriver. */
    setDriver: (path: string, typed = false) => {
      cancelPendingUnlock();
      onParameterChange("pkcs11LibraryPath", path);
      setOpenLockedPath(path || null);
      if (pinForRef.current?.path !== path) {
        setPinFor(null);
        if (paramsRef.current.password) onParameterChange("password", "");
      }
      if (!typed && path && tokenInfo[path] === undefined) {
        void loadTokenInfo(path);
      }
    },
    commitDriver: (path: string) => {
      if (path !== paramsRef.current.pkcs11LibraryPath) {
        onParameterChange("pkcs11LibraryPath", path);
      }
      if (path && tokenInfo[path] === undefined) void loadTokenInfo(path);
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
