import React from "react";
import { type TFunction } from "i18next";
import {
  createFeedbackNavItem,
  createPreferencesNavSection,
  type ConfigNavSection,
} from "@editor-core/components/shared/config/configNavSections";
import type { ConfigNavItem } from "@editor/components/shared/config/types";
import PasswordSecurity from "@editor/components/shared/config/configSections/PasswordSecurity";
import ApiKeys from "@editor/components/shared/config/configSections/ApiKeys";
import McpSection from "@editor/components/shared/config/configSections/McpSection";
import HelpSection from "@editor/components/shared/config/configSections/HelpSection";
import LegalSection from "@editor/components/shared/config/configSections/LegalSection";

type OverviewComponent = React.ComponentType<{ onLogoutClick: () => void }>;

/**
 * The account-owned SaaS sections. The workspace pages (Users, Usage & Billing)
 * are the processor's and are merged in by `useSettingsNav`.
 */
interface CreateSaasConfigNavSectionsOptions {
  t: TFunction<"translation", undefined>;
  /** Leaves settings; the Help tours need the page out of the way to run. */
  onRequestClose?: () => void;
  /** From `useFeedback`: whether there is anywhere to send feedback. */
  feedbackAvailable?: boolean;
}

function appendDeveloperSection(
  sections: ConfigNavSection[],
  t: TFunction<"translation", undefined>,
): ConfigNavSection[] {
  const hasDeveloper = sections.some((section) =>
    section.items.some(
      (item) => item.key === "developer" || item.key === "api-keys",
    ),
  );

  if (hasDeveloper) {
    return sections;
  }

  return [
    ...sections,
    {
      title: t("settings.developer.title", "Developer"),
      items: [
        {
          key: "api-keys",
          label: t("settings.developer.apiKeys", "API Keys"),
          icon: "key",
          component: <ApiKeys />,
        },
      ],
    },
  ];
}

// Add an "MCP Server" tab in the Developer section. Always shown in SaaS;
// purely informational, so it appears for anonymous users too.
function appendMcpSection(
  sections: ConfigNavSection[],
  t: TFunction<"translation", undefined>,
): ConfigNavSection[] {
  const hasMcp = sections.some((section) =>
    section.items.some((item) => item.key === "mcp"),
  );

  if (hasMcp) {
    return sections;
  }

  const mcpItem: ConfigNavItem = {
    key: "mcp" as const,
    label: t("config.mcp.navLabel", "MCP Server"),
    description: t(
      "config.mcp.description",
      "Model Context Protocol (MCP) lets AI assistants like Claude use your Stirling PDF tools directly. Connect a client once and your assistant can convert, edit, secure and process documents on your behalf.",
    ),
    icon: "bot",
    component: <McpSection />,
  };

  const developerIndex = sections.findIndex((section) =>
    section.items.some(
      (item) => item.key === "developer" || item.key === "api-keys",
    ),
  );

  if (developerIndex === -1) {
    return [
      ...sections,
      {
        title: t("settings.developer.title", "Developer"),
        items: [mcpItem],
      },
    ];
  }

  return sections.map((section, index) =>
    index === developerIndex
      ? { ...section, items: [...section.items, mcpItem] }
      : section,
  );
}

function appendHelpSection(
  sections: ConfigNavSection[],
  t: TFunction<"translation", undefined>,
  onRequestClose: () => void,
  feedbackAvailable: boolean,
): ConfigNavSection[] {
  const hasHelp = sections.some((section) =>
    section.items.some((item) => item.key === "help"),
  );

  if (hasHelp) {
    return sections;
  }

  return [
    ...sections,
    {
      title: t("settings.help.title", "Help"),
      items: [
        {
          key: "help" as const,
          label: t("settings.help.label", "Tours"),
          icon: "circle-question-mark",
          component: (
            <HelpSection isAdmin={false} onRequestClose={onRequestClose} />
          ),
        },
        ...(feedbackAvailable ? [createFeedbackNavItem(t)] : []),
      ],
    },
  ];
}

// Legal links (privacy policy, terms, etc.). Shown to anonymous users too —
// it's public information.
function appendLegalSection(
  sections: ConfigNavSection[],
  t: TFunction<"translation", undefined>,
): ConfigNavSection[] {
  const hasLegal = sections.some((section) =>
    section.items.some((item) => item.key === "legal"),
  );

  if (hasLegal) {
    return sections;
  }

  return [
    ...sections,
    {
      title: t("settings.legal.title", "Legal"),
      items: [
        {
          key: "legal" as const,
          label: t("settings.legal.label", "Legal"),
          icon: "gavel",
          component: <LegalSection />,
        },
      ],
    },
  ];
}

export function createSaasConfigNavSections(
  Overview: OverviewComponent,
  onLogoutClick: () => void,
  {
    t,
    onRequestClose = () => {},
    feedbackAvailable = false,
  }: CreateSaasConfigNavSectionsOptions,
): ConfigNavSection[] {
  // Create Account section as the first section with Overview and Passwords & Security
  const accountSection: ConfigNavSection = {
    title: t("config.account.overview.title", "Account Settings"),
    items: [
      {
        key: "overview",
        label: t("config.account.overview.label", "Overview"),
        icon: "circle-user",
        component: <Overview onLogoutClick={onLogoutClick} />,
      },
      {
        key: "security",
        label: t("config.account.security.title", "Passwords & Security"),
        icon: "lock",
        component: <PasswordSecurity />,
      },
    ],
  };

  // Login is always on and there is no local binary to update, so the setup
  // banner and the update card stay off. Account lives in its own group above.
  let sections = [
    accountSection,
    createPreferencesNavSection(t, {
      hideAdminBanner: true,
      hideUpdateSection: true,
    }),
  ];
  sections = appendDeveloperSection(sections, t);
  sections = appendMcpSection(sections, t);
  sections = appendHelpSection(sections, t, onRequestClose, feedbackAvailable);
  sections = appendLegalSection(sections, t);

  return sections;
}
