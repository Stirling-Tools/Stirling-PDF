import { useRef, useState } from "react";
import { Group, Stack, Text, Title } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { Modal } from "@editor/ui/Modal";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { useTranslation } from "@editor/hooks/useTranslation";
import type { CompanySsoSettings } from "@editor/services/companySso";
import { ProviderValues } from "@editor/components/shared/config/configSections/CompanySsoFields";

/** A read-only walkthrough. Switching providers never changes the saved connection. */
export function CompanySsoGuide({
  settings,
}: {
  settings: CompanySsoSettings;
}) {
  const { t } = useTranslation();
  const trigger = useRef<HTMLButtonElement>(null);
  const [page, setPage] = useState<number | null>(null);
  const [provider, setProvider] = useState<"entra" | "other">("entra");
  const entra = provider === "entra";
  const title = t("companySso.guide", "Setup guide");
  const headings = [
    t("companySso.guideCreate", "Set up the SAML application"),
    t("companySso.guideIdentify", "Identify each user"),
    t("companySso.guideExport", "Assign access and download metadata"),
    t("companySso.guideShare", "How employees sign in"),
  ];
  const close = () => {
    setPage(null);
    trigger.current?.focus();
  };
  const last = page === headings.length - 1;
  return (
    <>
      <Button
        ref={trigger}
        variant="tertiary"
        size="sm"
        style={{ marginInlineStart: "auto" }}
        leftSection={<Icon name="book-open" size={16} />}
        aria-haspopup="dialog"
        onClick={() => setPage(0)}
      >
        {title}
      </Button>
      {page !== null && (
        <Modal
          open
          onClose={close}
          width="lg"
          title={title}
          footer={
            <Group justify="space-between" w="100%" gap="xs">
              <Text size="sm" c="var(--c-text-muted)">
                {t("common.stepOf", "Step {{current}} of {{total}}", {
                  current: page + 1,
                  total: headings.length,
                })}
              </Text>
              <Group gap="xs">
                {page > 0 && (
                  <Button variant="secondary" onClick={() => setPage(page - 1)}>
                    {t("common.back", "Back")}
                  </Button>
                )}
                <Button
                  onClick={last ? close : () => setPage(page + 1)}
                  rightSection={!last && <Icon name="arrow-right" size={16} />}
                >
                  {last ? t("common.done", "Done") : t("common.next", "Next")}
                </Button>
              </Group>
            </Group>
          }
        >
          <Stack gap="md">
            <SegmentedControl
              ariaLabel={t("companySso.guideProvider", "Identity provider")}
              value={provider}
              onChange={setProvider}
              options={[
                { value: "entra", label: "Microsoft Entra ID" },
                {
                  value: "other",
                  label: t("companySso.otherSaml", "Other SAML"),
                },
              ]}
            />
            <Stack gap="md" mih="15rem">
              <Title order={3} size="h4" c="var(--c-text)" aria-live="polite">
                {headings[page]}
              </Title>
              {page === 0 && (
                <>
                  <Text size="sm">
                    {entra
                      ? t(
                          "companySso.entraApp",
                          "In Enterprise applications, create a non-gallery application for Stirling. Open Single sign-on → SAML and add these values under Basic SAML Configuration.",
                        )
                      : t(
                          "companySso.samlApp",
                          "Create a SAML 2.0 application for Stirling. Use the Identifier as the Entity ID or Audience and the Reply URL as the assertion consumer service (ACS) URL.",
                        )}
                  </Text>
                  <ProviderValues settings={settings} guide />
                </>
              )}
              {page === 1 && (
                <>
                  <Instruction
                    label="NameID"
                    text={
                      entra
                        ? t(
                            "companySso.entraClaims",
                            "In Attributes & Claims, edit Unique User Identifier (Name ID). Choose Persistent and use a stable source such as user.objectid.",
                          )
                        : t(
                            "companySso.samlClaims",
                            "Sign the assertion. Use a persistent NameID with a unique value that stays the same when the user’s email changes.",
                          )
                    }
                  />
                  <Instruction
                    label={t("companySso.guideEmail", "Work email")}
                    text={
                      entra
                        ? t(
                            "companySso.entraEmail",
                            "Map the email address claim to user.mail. Check that your test account has a work email address.",
                          )
                        : t(
                            "companySso.samlEmail",
                            "Send the user’s work email separately in the email attribute.",
                          )
                    }
                  />
                </>
              )}
              {page === 2 && (
                <>
                  <Instruction
                    label={t("companySso.guideAssign", "Test account")}
                    text={
                      entra
                        ? t(
                            "companySso.entraAccess",
                            "In Properties, set Assignment required? to Yes. In Users and groups, assign your own work account to the application.",
                          )
                        : t(
                            "companySso.samlAccess",
                            "Limit sign-in to assigned users. Assign your own work account so you can test the connection.",
                          )
                    }
                  />
                  <Instruction
                    label={t("companySso.metadata", "Federation Metadata XML")}
                    text={
                      entra
                        ? t(
                            "companySso.entraFile",
                            "In Single sign-on → SAML Certificates, download Federation Metadata XML for this application.",
                          )
                        : t(
                            "companySso.samlFile",
                            "Export the identity provider’s metadata XML for this application.",
                          )
                    }
                  />
                </>
              )}
              {page === 3 && (
                <>
                  <Instruction
                    label={t("companySso.companyLink", "Company sign-in link")}
                    text={t(
                      "companySso.guideLink",
                      "Upload the XML in Stirling, test the connection and enable SSO. You can share the company sign-in link with assigned employees right away.",
                    )}
                  />
                  <Instruction
                    label={t("companySso.guideDomain", "Work email (optional)")}
                    text={t(
                      "companySso.guideDomainHelp",
                      "Send your Stirling contact the link and each email domain you use, such as example.com and uk.example.com. Once Stirling adds a domain, employees can select Continue with company SSO and enter their work email.",
                    )}
                  />
                </>
              )}
            </Stack>
          </Stack>
        </Modal>
      )}
    </>
  );
}

function Instruction({ label, text }: { label: string; text: string }) {
  return (
    <Stack gap={4}>
      <Text fw={600} size="sm" c="var(--c-text)">
        {label}
      </Text>
      <Text size="sm">{text}</Text>
    </Stack>
  );
}
