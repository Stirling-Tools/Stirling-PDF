import { useCallback, useEffect, useState } from "react";
import { Alert, Group, Loader, Stack, Text } from "@mantine/core";
import axios from "axios";
import { useSaaSTeam } from "@editor/contexts/SaaSTeamContext";
import { Button } from "@editor/ui/Button";
import { startCompanySignIn } from "@editor/services/companySsoLogin";
import { useTranslation } from "@editor/hooks/useTranslation";
import { supabase } from "@editor/auth/supabase";
import { useAuth } from "@editor/auth/UseSession";
import { withBasePath } from "@editor/constants/app";
import {
  companySsoRequest,
  companySsoError,
  type CompanySsoSettings,
} from "@editor/services/companySso";
import {
  ProviderSetup,
  TestConnection,
  EnableSso,
} from "@editor/components/shared/config/configSections/CompanySsoSetup";
import { CompanySsoPolicy } from "@editor/components/shared/config/configSections/CompanySsoPolicy";

/** Testing, enabling the owner's account and requiring team SSO are separate actions. */
export default function CompanySsoSection() {
  const { t } = useTranslation();
  const { refreshTeams } = useSaaSTeam();
  const { session } = useAuth();
  const [confirmed, setConfirmed] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [settings, setSettings] = useState<CompanySsoSettings | null>(null);
  const [metadata, setMetadata] = useState<File | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<{
    message: string;
    reauthenticate: boolean;
  } | null>(null);
  const token = async () =>
    (await supabase.auth.getSession()).data.session?.access_token;
  const reload = useCallback(async () => {
    setConfirmed(false);
    setSettings(
      await companySsoRequest<CompanySsoSettings>("settings", await token()),
    );
  }, []);
  const reportError = useCallback((failure: unknown) => {
    const code = axios.isAxiosError<{ code?: string }>(failure)
      ? failure.response?.data.code
      : undefined;
    setError({
      message: companySsoError(failure),
      reauthenticate: code === "SIGN_IN_REQUIRED",
    });
  }, []);
  useEffect(() => {
    setBusy(true);
    setPolicyOpen(false);
    void reload()
      .catch(reportError)
      .finally(() => setBusy(false));
  }, [reload, reportError, session?.user.id]);
  useEffect(() => {
    if (busy || !settings || policyOpen || metadata) return;
    const refresh = () => {
      void run(reload);
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [busy, settings, policyOpen, metadata, reload]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  async function applyChange(action: "activate" | "require" | "optional") {
    if (!settings?.connectionId) return;
    setConfirmed(false);
    setPolicyOpen(false);
    await companySsoRequest(action, await token(), {
      connectionId: settings.connectionId,
      revision: settings.revision,
      confirmed: action === "activate" ? confirmed : policyOpen,
    });
    await reload();
    await refreshTeams();
  }
  async function saveMetadata() {
    if (!metadata || !settings) return;
    const metadataXml = await metadata.text();
    const root = new DOMParser().parseFromString(
      metadataXml,
      "application/xml",
    ).documentElement;
    const issuer = settings.providerEntityId;
    const entity = root.getAttribute("entityID");
    if (root.localName !== "EntityDescriptor" || !entity)
      throw new Error(
        t(
          "companySso.invalidXml",
          "Choose the federation metadata XML from your SAML application.",
        ),
      );
    if (settings.connectionId && issuer && entity !== issuer)
      throw new Error(
        t(
          "companySso.wrongIssuer",
          "This file has a different Entity ID. Choose metadata from the original identity provider.",
        ),
      );
    await companySsoRequest("settings", await token(), {
      metadataXml,
    });
    setSettings(null);
    setMetadata(null);
    await reload();
  }
  const chooseMetadata = (file: File | null) => {
    setConfirmed(false);
    setError(null);
    setMetadata(file);
  };
  async function testConnection() {
    if (!settings?.connectionId) return;
    setConfirmed(false);
    setSettings({ ...settings, tested: false, testedEmail: null });
    await startCompanySignIn(settings.connectionId, "setup", await token());
  }
  return (
    <Stack gap="md">
      {busy && !settings && (
        <Group gap="xs" role="status">
          <Loader size="sm" />
          <Text size="sm">
            {t("companySso.loading", "Loading company SSO settings...")}
          </Text>
        </Group>
      )}
      {error && (
        <Alert role="alert" color={error.reauthenticate ? "blue" : "red"}>
          <Stack gap="xs">
            <Text size="sm">{error.message}</Text>
            <Group justify="flex-end">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  error.reauthenticate
                    ? window.location.assign(
                        withBasePath("/login?next=%2Fsettings%2Fidentity"),
                      )
                    : void run(reload)
                }
              >
                {error.reauthenticate
                  ? t("companySso.signInAgain", "Sign in again")
                  : t("common.retry", "Retry")}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {settings && !settings.available && (
        <Alert>
          {t(
            "companySso.unavailable",
            "Company SSO setup and sign-in are temporarily unavailable. Contact Stirling support.",
          )}
        </Alert>
      )}
      {settings?.available && !settings.eligible && (
        <Alert>
          {settings.active
            ? t(
                "companySso.enterpriseExpired",
                "Enterprise access has ended. Existing members can still use company SSO. New members can join after Enterprise access is renewed.",
              )
            : t(
                "companySso.enterpriseOnly",
                "Company SSO setup requires an active Enterprise plan.",
              )}
        </Alert>
      )}
      {settings?.eligible && !settings.active && (
        <>
          <ProviderSetup
            settings={settings}
            busy={busy}
            metadata={metadata}
            chooseMetadata={chooseMetadata}
            onSave={() => void run(saveMetadata)}
          />
          {settings.connectionId && (
            <>
              <TestConnection
                settings={settings}
                busy={busy}
                metadata={metadata}
                onTest={() => void run(testConnection)}
              />
              <EnableSso
                settings={settings}
                busy={busy}
                metadata={metadata}
                confirmed={confirmed}
                setConfirmed={setConfirmed}
                onEnable={() => void run(() => applyChange("activate"))}
              />
            </>
          )}
        </>
      )}
      {settings?.active && settings.connectionId && (
        <CompanySsoPolicy
          settings={settings}
          busy={busy}
          policyOpen={policyOpen}
          setPolicyOpen={setPolicyOpen}
          onConfirm={() =>
            void run(() =>
              applyChange(settings.required ? "optional" : "require"),
            )
          }
        />
      )}
    </Stack>
  );
}
