import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Collapse, Textarea } from "@mantine/core";
import { DateInput } from "@mantine/dates";
import { Input } from "@editor/ui/Input";
import { Button } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon, type IconName } from "@editor/ui/Icon";
import { Select } from "@editor/ui/Select";
import { FormField } from "@editor/ui/FormField";
import { ToggleSwitch } from "@editor/ui/ToggleSwitch";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { fetchUsers } from "@editor/api/users";
import { useAuth } from "@editor/auth/UseSession";
import { qk } from "@editor/query/keys";
import { useSigningOverlay } from "@editor/contexts/SigningOverlayContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import SignatureSettingsInput, {
  type SignatureSettings,
} from "@editor/components/tools/certSign/SignatureSettingsInput";
import type {
  SignatureOverlayAPI,
  SignaturePreview,
} from "@editor/components/viewer/viewerTypes";
import type { StirlingFile } from "@editor/types/fileContext";
import {
  DEFAULT_OPTIONS,
  RECIPIENT_COLORS,
  saveSigningRequirements,
  signBoxImage,
  type FieldKind,
  type RecipientRole,
  type RequestOptions,
  type RequestRecipient,
  type SignatureLevel,
} from "@editor/utils/signingRequirements";
import { PlaceholderAction } from "@editor/components/shared/signing/PlaceholderAction";
import "@editor/components/shared/signing/request/requestSignatures.css";

export interface RequestSubmission {
  settings: SignatureSettings;
  userIds: number[];
  guestEmails: string[];
  dueDate: string;
}

interface RequestSignaturesPanelProps {
  document: StirlingFile | null;
  onChangeDocument: () => void;
  creating: boolean;
  onSend: (submission: RequestSubmission) => void;
}

interface FieldMeta {
  recipientKey: string;
  kind: FieldKind;
}

const FIELD_ICONS: Record<FieldKind, IconName> = {
  signature: "signature",
  initials: "case-sensitive",
  date: "calendar",
  name: "user",
  text: "type",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The requester's side of a signing request: who, where they sign, and how it is sent. */
export function RequestSignaturesPanel({
  document,
  onChangeDocument,
  creating,
  onSend,
}: RequestSignaturesPanelProps) {
  const { t, i18n } = useTranslation();
  const { setOverlay } = useSigningOverlay();
  const { scrollActions } = useViewer();
  const { user, isAnonymous, loading: authLoading } = useAuth();
  const overlayApiRef = useRef<SignatureOverlayAPI | null>(null);

  const [recipients, setRecipients] = useState<RequestRecipient[]>([]);
  const [ordered, setOrdered] = useState(false);
  const [previews, setPreviews] = useState<SignaturePreview[]>([]);
  const fieldMeta = useRef(new Map<string, FieldMeta>());
  const [armed, setArmed] = useState<FieldMeta | null>(null);
  const [fieldFor, setFieldFor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<RequestOptions>(DEFAULT_OPTIONS);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [showOptions, setShowOptions] = useState(false);
  const [settings, setSettings] = useState<SignatureSettings>({
    showSignature: false,
    pageNumber: 1,
    reason: "",
    location: "",
    showLogo: false,
    includeSummaryPage: false,
  });

  const { data: users = [] } = useQuery({
    queryKey: qk.users(),
    queryFn: fetchUsers,
    enabled: !authLoading && !isAnonymous,
  });

  const fieldLabel = (kind: FieldKind) =>
    ({
      signature: t("signWorkspace.request.field.signature", "Signature"),
      initials: t("signWorkspace.request.field.initials", "Initials"),
      date: t("signWorkspace.request.field.date", "Date signed"),
      name: t("signWorkspace.request.field.name", "Name"),
      text: t("signWorkspace.request.field.text", "Text"),
    })[kind];
  const roleLabel = (role: RecipientRole) =>
    ({
      signer: t("signWorkspace.request.role.signer", "Signer"),
      approver: t("signWorkspace.request.role.approver", "Approver"),
      copy: t("signWorkspace.request.role.copy", "Gets a copy"),
    })[role];

  const signers = recipients.filter((r) => r.role === "signer");
  const activeFor =
    signers.find((r) => r.key === fieldFor)?.key ?? signers[0]?.key ?? null;
  const recipientOf = (key: string) => recipients.find((r) => r.key === key);

  const [fieldQuestions, setFieldQuestions] = useState<Record<string, string>>(
    {},
  );
  const fields = previews.flatMap((preview) => {
    const meta = fieldMeta.current.get(preview.id);
    return meta ? [{ ...preview, ...meta }] : [];
  });

  // Each placement takes the field type in hand, then puts it down.
  const handlePreviewsChange = useCallback(
    (next: SignaturePreview[]) => {
      // The viewer also reports unchanged previews, so only a new id is a placement.
      const placed = next.filter((p) => !fieldMeta.current.has(p.id));
      if (armed && placed.length > 0) {
        for (const preview of placed) fieldMeta.current.set(preview.id, armed);
        setArmed(null);
      }
      setPreviews(next);
    },
    [armed],
  );

  const armedRecipient = armed ? recipientOf(armed.recipientKey) : undefined;
  const placementData =
    armed && armedRecipient
      ? signBoxImage(
          fieldLabel(armed.kind),
          armedRecipient.color,
          armedRecipient.label,
        )
      : undefined;
  useEffect(() => {
    setOverlay({
      file: document,
      signaturePlacementMode: Boolean(placementData),
      signaturePlacementData: placementData,
      signaturePlacementType: "image",
      onSignaturePreviewsChange: handlePreviewsChange,
      signatureOverlayApiRef: overlayApiRef,
    });
  }, [document, placementData, handlePreviewsChange, setOverlay]);
  useEffect(
    () => () =>
      setOverlay((current) =>
        current?.signatureOverlayApiRef === overlayApiRef ? null : current,
      ),
    [setOverlay],
  );
  useEffect(() => {
    if (!armed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setArmed(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [armed]);

  const addRecipient = (value: string | null) => {
    if (!value) return;
    const color = RECIPIENT_COLORS[recipients.length % RECIPIENT_COLORS.length];
    const base = { role: "signer" as const, level: "both" as const, color };
    if (value.startsWith("email:")) {
      const email = value.slice(6);
      setRecipients([
        ...recipients,
        { ...base, key: value, label: email, email },
      ]);
    } else {
      const found = users.find((u) => String(u.userId) === value);
      if (!found) return;
      setRecipients([
        ...recipients,
        {
          ...base,
          key: `user:${found.userId}`,
          label: found.displayName || found.username,
          userId: found.userId,
        },
      ]);
    }
    setSearch("");
  };

  const updateRecipient = (key: string, patch: Partial<RequestRecipient>) =>
    setRecipients(
      recipients.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );

  const removeRecipient = (key: string) => {
    for (const field of fields) {
      if (field.recipientKey === key) overlayApiRef.current?.remove(field.id);
    }
    if (armed?.recipientKey === key) setArmed(null);
    setRecipients(recipients.filter((r) => r.key !== key));
  };

  const move = (index: number, by: -1 | 1) => {
    const next = [...recipients];
    const [moved] = next.splice(index, 1);
    next.splice(index + by, 0, moved);
    setRecipients(next);
  };

  const added = new Set(recipients.map((r) => r.key));
  const currentUserId = user?.id ? Number(user.id) : null;
  const addOptions = [
    ...(EMAIL.test(search.trim()) && !added.has(`email:${search.trim()}`)
      ? [
          {
            value: `email:${search.trim()}`,
            label: t("signWorkspace.request.inviteEmail", "Invite {{email}}", {
              email: search.trim(),
            }),
          },
        ]
      : []),
    ...users
      .filter(
        (u) =>
          u.userId !== currentUserId &&
          u.teamName?.toLowerCase() !== "internal" &&
          !added.has(`user:${u.userId}`),
      )
      .map((u) => ({
        value: String(u.userId),
        label: u.displayName || u.username,
      })),
  ];

  const hasInvitees = recipients.some((r) => r.email);
  const actionable = recipients.filter((r) => r.role !== "copy");
  const canSend = Boolean(document) && actionable.length > 0 && !creating;

  const send = () => {
    if (!document || !canSend) return;
    saveSigningRequirements(document.name, {
      ordered,
      recipients,
      fields: fields.map(
        ({ id, recipientKey, kind, pageIndex, x, y, width, height }) => ({
          id,
          recipientKey,
          kind,
          pageIndex,
          x,
          y,
          width,
          height,
          label: fieldQuestions[id]?.trim() || undefined,
        }),
      ),
      options,
    });
    onSend({
      settings,
      userIds: recipients.flatMap((r) => (r.userId ? [r.userId] : [])),
      guestEmails: recipients.flatMap((r) =>
        r.email && !r.userId ? [r.email] : [],
      ),
      dueDate: dueDate ?? "",
    });
  };

  return (
    <div className="signing-detail request-signatures">
      <div className="signing-detail__body">
        <section className="request-signatures__document">
          <Icon name="file-text" size={18} />
          {document ? (
            <span
              className={`request-signatures__document-name ${privateContentClassName}`}
              title={document.name}
            >
              {document.name}
            </span>
          ) : (
            <span className="request-signatures__document-name">
              {t("signWorkspace.request.noDocument", "Choose a PDF to start")}
            </span>
          )}
          {document && (
            <Button
              variant="tertiary"
              size="sm"
              onClick={onChangeDocument}
              disabled={creating}
            >
              {t("signWorkspace.changeDocument", "Change PDF")}
            </Button>
          )}
        </section>

        <section
          className="request-signatures__section"
          aria-labelledby="request-recipients"
        >
          <div className="request-signatures__heading">
            <h3 id="request-recipients">
              {t("signWorkspace.request.recipients", "Recipients")}
            </h3>
            <ToggleSwitch
              size="sm"
              checked={ordered}
              onChange={setOrdered}
              label={t("signWorkspace.request.inOrder", "Sign in order")}
              disabled={creating}
            />
          </div>
          {recipients.length > 0 && (
            <ol className="request-signatures__recipients">
              {recipients.map((recipient, index) => (
                <li
                  key={recipient.key}
                  style={
                    { "--recipient": recipient.color } as React.CSSProperties
                  }
                >
                  <div className="request-signatures__recipient">
                    <span className="request-signatures__badge" aria-hidden>
                      {ordered ? (
                        index + 1
                      ) : (
                        <Icon
                          name={recipient.email ? "mail" : "user"}
                          size={14}
                        />
                      )}
                    </span>
                    <span className="request-signatures__who">
                      <PrivateContent>{recipient.label}</PrivateContent>
                      <small>
                        {recipient.email
                          ? t(
                              "signWorkspace.request.emailInvitee",
                              "Email invitee",
                            )
                          : t(
                              "signWorkspace.request.member",
                              "In your organization",
                            )}
                      </small>
                    </span>
                    {ordered && (
                      <span className="request-signatures__order">
                        <ActionIcon
                          variant="tertiary"
                          size="sm"
                          disabled={index === 0 || creating}
                          aria-label={t(
                            "signWorkspace.request.moveUp",
                            "Move {{name}} up",
                            { name: recipient.label },
                          )}
                          onClick={() => move(index, -1)}
                        >
                          <Icon name="arrow-up" size={14} />
                        </ActionIcon>
                        <ActionIcon
                          variant="tertiary"
                          size="sm"
                          disabled={index === recipients.length - 1 || creating}
                          aria-label={t(
                            "signWorkspace.request.moveDown",
                            "Move {{name}} down",
                            { name: recipient.label },
                          )}
                          onClick={() => move(index, 1)}
                        >
                          <Icon name="arrow-down" size={14} />
                        </ActionIcon>
                      </span>
                    )}
                    <ActionIcon
                      variant="tertiary"
                      size="sm"
                      disabled={creating}
                      aria-label={t(
                        "signWorkspace.request.remove",
                        "Remove {{name}}",
                        { name: recipient.label },
                      )}
                      onClick={() => removeRecipient(recipient.key)}
                    >
                      <Icon name="x" size={14} />
                    </ActionIcon>
                  </div>
                  <div className="request-signatures__recipient-options">
                    <Select
                      inputSize="sm"
                      aria-label={t(
                        "signWorkspace.request.roleOf",
                        "Role of {{name}}",
                        { name: recipient.label },
                      )}
                      value={recipient.role}
                      disabled={creating}
                      onChange={(role) =>
                        role &&
                        updateRecipient(recipient.key, {
                          role: role as RecipientRole,
                        })
                      }
                      options={(["signer", "approver", "copy"] as const).map(
                        (role) => ({
                          value: role,
                          label: roleLabel(role),
                        }),
                      )}
                    />
                    {recipient.role === "copy" && (
                      <PlaceholderAction
                        label={t(
                          "signWorkspace.placeholder.copy",
                          "What they receive",
                        )}
                        icon="eye"
                        description={t(
                          "signWorkspace.placeholder.copyBody",
                          "Copy recipients get the finished, signed PDF and its completion certificate by email. They aren't asked to do anything.",
                        )}
                      />
                    )}
                    {recipient.role === "signer" && (
                      <Select
                        inputSize="sm"
                        aria-label={t(
                          "signWorkspace.request.levelOf",
                          "What {{name}} provides",
                          { name: recipient.label },
                        )}
                        value={recipient.level}
                        disabled={creating}
                        onChange={(level) =>
                          level &&
                          updateRecipient(recipient.key, {
                            level: level as SignatureLevel,
                          })
                        }
                        options={[
                          {
                            value: "drawn",
                            label: t(
                              "signWorkspace.request.level.drawn",
                              "Signature",
                            ),
                          },
                          {
                            value: "certificate",
                            label: t(
                              "signWorkspace.request.level.certificate",
                              "Digital certificate",
                            ),
                          },
                          {
                            value: "both",
                            label: t(
                              "signWorkspace.request.level.both",
                              "Signature + certificate",
                            ),
                          },
                        ]}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <Select
            searchable
            value={null}
            searchValue={search}
            onSearchChange={setSearch}
            onChange={addRecipient}
            disabled={creating}
            aria-label={t("signWorkspace.request.add", "Add a person or email")}
            placeholder={t(
              "signWorkspace.request.add",
              "Add a person or email",
            )}
            nothingFoundMessage={t(
              "signWorkspace.request.addHint",
              "Type a name, or a full email address to invite someone",
            )}
            options={addOptions}
          />
        </section>

        {document && (
          <section
            className="request-signatures__section"
            aria-labelledby="request-fields"
          >
            <div className="request-signatures__heading">
              <h3 id="request-fields">
                {t("signWorkspace.request.fields", "Fields")}
              </h3>
              {fields.length > 0 && (
                <span className="request-signatures__count">
                  {fields.length}
                </span>
              )}
            </div>
            {signers.length === 0 ? (
              <p className="request-signatures__hint">
                {t(
                  "signWorkspace.request.fieldsNeedSigner",
                  "Add a signer to place fields for them.",
                )}
              </p>
            ) : (
              <>
                {signers.length > 1 && (
                  <div
                    className="request-signatures__for"
                    role="radiogroup"
                    aria-label={t(
                      "signWorkspace.request.fieldsFor",
                      "Fields for",
                    )}
                  >
                    {signers.map((signer) => (
                      <button
                        key={signer.key}
                        type="button"
                        role="radio"
                        aria-checked={activeFor === signer.key}
                        style={
                          { "--recipient": signer.color } as React.CSSProperties
                        }
                        onClick={() => setFieldFor(signer.key)}
                      >
                        <span aria-hidden />
                        <PrivateContent>{signer.label}</PrivateContent>
                      </button>
                    ))}
                  </div>
                )}
                <div className="request-signatures__palette">
                  {(Object.keys(FIELD_ICONS) as FieldKind[]).map((kind) => {
                    const pressed =
                      armed?.kind === kind && armed.recipientKey === activeFor;
                    return (
                      <button
                        key={kind}
                        type="button"
                        aria-pressed={pressed}
                        disabled={!document || creating}
                        onClick={() =>
                          setArmed(
                            pressed || !activeFor
                              ? null
                              : { kind, recipientKey: activeFor },
                          )
                        }
                      >
                        <Icon name={FIELD_ICONS[kind]} size={16} />
                        {fieldLabel(kind)}
                      </button>
                    );
                  })}
                </div>
                <p className="request-signatures__hint" aria-live="polite">
                  {armed
                    ? t(
                        "signWorkspace.request.placing",
                        "Click the page to place it. Esc to cancel.",
                      )
                    : t(
                        "signWorkspace.request.fieldsHint",
                        "Pick a field, then click the page. Signers without fields choose where to sign.",
                      )}
                </p>
                {fields.length > 0 && (
                  <ul className="request-signatures__fields">
                    {fields.map((field) => {
                      const owner = recipientOf(field.recipientKey);
                      return (
                        <li
                          key={field.id}
                          style={
                            {
                              "--recipient": owner?.color,
                            } as React.CSSProperties
                          }
                        >
                          <Icon name={FIELD_ICONS[field.kind]} size={16} />
                          {field.kind === "text" ? (
                            <Input
                              inputSize="sm"
                              className="request-signatures__field-question"
                              aria-label={t(
                                "signWorkspace.request.fieldQuestion",
                                "What the signer fills in",
                              )}
                              placeholder={t(
                                "signWorkspace.request.fieldQuestionPlaceholder",
                                "Ask for…, e.g. Job title",
                              )}
                              value={fieldQuestions[field.id] ?? ""}
                              onChange={(event) =>
                                setFieldQuestions((questions) => ({
                                  ...questions,
                                  [field.id]: event.target.value,
                                }))
                              }
                            />
                          ) : (
                            <span>{fieldLabel(field.kind)}</span>
                          )}
                          <span
                            className={`request-signatures__field-owner ${privateContentClassName}`}
                          >
                            {owner?.label}
                          </span>
                          <span className="request-signatures__field-page">
                            {t(
                              "signWorkspace.requirements.page",
                              "Page {{n}}",
                              {
                                n: field.pageIndex + 1,
                              },
                            )}
                          </span>
                          <PlaceholderAction
                            iconOnly
                            label={t(
                              "signWorkspace.placeholder.fieldSettings",
                              "Field settings",
                            )}
                            icon="settings"
                            description={t(
                              "signWorkspace.placeholder.fieldSettingsBody",
                              "Required or optional, its size, and for signature boxes the signature level this box needs.",
                            )}
                          />
                          <ActionIcon
                            variant="tertiary"
                            size="sm"
                            aria-label={t(
                              "signWorkspace.request.showField",
                              "Show {{name}} field",
                              { name: fieldLabel(field.kind) },
                            )}
                            onClick={() => {
                              scrollActions.scrollToPage(field.pageIndex + 1);
                              overlayApiRef.current?.select(field.id);
                            }}
                          >
                            <Icon name="locate-fixed" size={14} />
                          </ActionIcon>
                          <ActionIcon
                            variant="tertiary"
                            size="sm"
                            accent="danger"
                            aria-label={t(
                              "signWorkspace.request.removeField",
                              "Remove {{name}} field",
                              { name: fieldLabel(field.kind) },
                            )}
                            onClick={() =>
                              overlayApiRef.current?.remove(field.id)
                            }
                          >
                            <Icon name="trash" size={14} />
                          </ActionIcon>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </section>
        )}

        <section className="request-signatures__section">
          <Button
            variant="tertiary"
            justify="between"
            onClick={() => setShowOptions((shown) => !shown)}
            aria-expanded={showOptions}
            rightSection={
              <Icon
                name={showOptions ? "chevron-up" : "chevron-down"}
                size={16}
              />
            }
          >
            {t("signWorkspace.request.options", "Message, dates and security")}
          </Button>
          <Collapse in={showOptions}>
            <div className="request-signatures__options">
              <Textarea
                label={t("signWorkspace.request.message", "Message")}
                placeholder={t(
                  "signWorkspace.request.messagePlaceholder",
                  "Add a note for everyone you're sending to",
                )}
                autosize
                minRows={2}
                maxRows={5}
                value={options.message}
                disabled={creating}
                onChange={(event) =>
                  setOptions({ ...options, message: event.currentTarget.value })
                }
              />
              <DateInput
                label={t("signWorkspace.request.dueDate", "Due date")}
                placeholder={t("signWorkspace.noDueDate", "No due date")}
                value={dueDate}
                onChange={(value) => setDueDate(value)}
                clearable
                minDate={new Date().toISOString().slice(0, 10)}
                valueFormat="LL"
                locale={i18n.language}
                disabled={creating}
              />
              <div className="request-signatures__pair">
                <FormField
                  label={t("signWorkspace.request.reminders", "Reminders")}
                >
                  <Select
                    value={String(options.reminderDays ?? "off")}
                    disabled={creating}
                    onChange={(value) =>
                      setOptions({
                        ...options,
                        reminderDays:
                          value && value !== "off" ? Number(value) : null,
                      })
                    }
                    options={[
                      {
                        value: "off",
                        label: t("signWorkspace.request.never", "Off"),
                      },
                      {
                        value: "1",
                        label: t("signWorkspace.request.everyDay", "Every day"),
                      },
                      {
                        value: "3",
                        label: t(
                          "signWorkspace.request.every3Days",
                          "Every 3 days",
                        ),
                      },
                      {
                        value: "7",
                        label: t(
                          "signWorkspace.request.everyWeek",
                          "Every week",
                        ),
                      },
                    ]}
                  />
                </FormField>
                <FormField
                  label={t("signWorkspace.request.expires", "Expires")}
                >
                  <Select
                    value={String(options.expiresInDays ?? "never")}
                    disabled={creating}
                    onChange={(value) =>
                      setOptions({
                        ...options,
                        expiresInDays:
                          value && value !== "never" ? Number(value) : null,
                      })
                    }
                    options={[
                      {
                        value: "never",
                        label: t("signWorkspace.request.noExpiry", "Never"),
                      },
                      {
                        value: "7",
                        label: t(
                          "signWorkspace.request.after7",
                          "After 7 days",
                        ),
                      },
                      {
                        value: "30",
                        label: t(
                          "signWorkspace.request.after30",
                          "After 30 days",
                        ),
                      },
                      {
                        value: "90",
                        label: t(
                          "signWorkspace.request.after90",
                          "After 90 days",
                        ),
                      },
                    ]}
                  />
                </FormField>
              </div>
              {hasInvitees && (
                <fieldset className="request-signatures__invitees">
                  <legend>
                    {t("signWorkspace.request.invitees", "Email invitees")}
                  </legend>
                  <ToggleSwitch
                    checked={options.accessCode}
                    onChange={(accessCode) =>
                      setOptions({ ...options, accessCode })
                    }
                    label={t(
                      "signWorkspace.request.accessCode",
                      "Confirm who they are",
                    )}
                    description={t(
                      "signWorkspace.request.accessCodeHint",
                      "They enter a code sent to their email before they can open the document.",
                    )}
                    disabled={creating}
                  />
                  <ToggleSwitch
                    checked={options.consent}
                    onChange={(consent) => setOptions({ ...options, consent })}
                    label={t(
                      "signWorkspace.request.consent",
                      "Ask for consent to sign electronically",
                    )}
                    description={t(
                      "signWorkspace.request.consentHint",
                      "They agree before signing, and the agreement is recorded with the document.",
                    )}
                    disabled={creating}
                  />
                </fieldset>
              )}
              <fieldset className="request-signatures__invitees">
                <legend>
                  {t(
                    "signWorkspace.request.appearance",
                    "Certificate appearance and audit trail",
                  )}
                </legend>
                <SignatureSettingsInput
                  value={settings}
                  onChange={setSettings}
                  disabled={creating}
                />
              </fieldset>
            </div>
          </Collapse>
        </section>
      </div>
      <footer className="signing-detail__footer">
        <p className="request-signatures__summary">
          {t(
            "signWorkspace.request.summary",
            "{{recipients}} recipients · {{fields}} fields",
            {
              recipients: recipients.length,
              fields: fields.length,
            },
          )}
          {ordered &&
            ` · ${t("signWorkspace.request.inOrderShort", "in order")}`}
        </p>
        <Button
          fullWidth
          leftSection={<Icon name="send" size={18} />}
          disabled={!canSend}
          loading={creating}
          onClick={send}
          data-testid="send-signing-request"
        >
          {t("signMenu.send", "Send signing request")}
        </Button>
      </footer>
    </div>
  );
}
