/// <reference types="vite/client" />
// Storybook compiles .storybook/* with the classic JSX runtime, so the JSX in
// the decorators below transpiles to React.createElement and needs React in
// scope. (The app + story files use the automatic runtime via the portal vite
// config; this import is specifically for the preview config file.)
import React, { Suspense, useEffect } from "react";
import type { Decorator, Preview } from "@storybook/react-vite";
import { initialize, mswLoader } from "msw-storybook-addon";
import { MemoryRouter } from "react-router-dom";
import { withThemeByDataAttribute } from "@storybook/addon-themes";
// Before any component import, as in src/index.tsx: component CSS overrides
// Mantine's at equal specificity, so Mantine's must load first.
import "@mantine/core/styles.css";

// Reference React so the import isn't dropped as unused by the bundler — the
// classic runtime needs it present even though it's not named in the JSX.
void React;

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TierProvider, type Tier } from "@processor/contexts/TierContext";
import { LinkProvider, type LinkState } from "@processor/contexts/LinkContext";
import { ThemeProvider } from "@editor-core/components/shared/ThemeProvider";
import { PreferencesProvider } from "@editor-core/contexts/PreferencesContext";
import { UIProvider } from "@processor/contexts/UIContext";
import { AppConfigProvider } from "@editor-core/contexts/AppConfigContext";
import { handlers } from "@processor/mocks/handlers";
// oxlint-disable-next-line no-restricted-imports -- Storybook-only: sibling config files have no @-alias
import { mockDesktopIpc } from "./desktopIpc";
// oxlint-disable-next-line no-restricted-imports -- Storybook-only: sibling config files have no @-alias
import { flavorHandlers, setUpFlavorStory, startFlavor } from "./flavorSetup";
// oxlint-disable-next-line no-restricted-imports -- Storybook-only: sibling config files have no @-alias
import {
  installStorybookFilePicker,
  withStorybookFilePicker,
} from "./storybookFilePicker";
import { configureSupabase } from "@editor-proprietary/auth/supabase/supabaseClient";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { parse as parseToml } from "smol-toml";
import { rtlLanguages, supportedLanguages } from "@editor-core/i18n/languages";

import "@editor-core/tokens/tokens.css";
import "@editor-core/theme/index.css";
// The editor's semantic token layer (--bg-surface, --onboarding-title, …).
// The app reaches it through its style entry; without it here, components
// styled on those variables render unthemed (e.g. transparent modal surfaces)
// and axe measures contrast against colours the app never shows.
import "@editor-core/styles/theme.css";
import "@editor-core/tokens/base.css";
// Portal element reset + typography. Scoped to .portal-scope in the app so it
// can't leak into the editor; the decorator below adds that class around
// portal stories only, mirroring how PortalApp mounts.
import "@processor/theme/base.css";

// Storybook-only: bundle every shipped locale's TOML at build time via a ?raw
// glob, so the toolbar language switcher can flip between all languages with no
// async fetch (Storybook has no backend to serve /locales/). t(key) then renders
// the shipped copy (e.g. "No sources connected yet") rather than the raw key.
const localeModules = import.meta.glob<string>(
  "../public/locales/*/translation.toml",
  { query: "?raw", import: "default", eager: true },
);

// Parse each locale into an i18next resources map. A malformed TOML degrades to
// an empty bundle for that one locale (its keys fall back to en-US) rather than
// taking the whole Storybook down.
const resources: Record<string, { translation: Record<string, unknown> }> = {};
for (const [path, raw] of Object.entries(localeModules)) {
  const lng = path.match(/\/locales\/([^/]+)\/translation\.toml$/)?.[1];
  if (!lng) continue;
  let translation: Record<string, unknown>;
  try {
    translation = parseToml(raw);
  } catch {
    translation = {};
  }
  resources[lng] = { translation };
}

if (!i18next.isInitialized) {
  // initAsync: false → initialise synchronously from the inline resources.
  // There is no asynchronous backend here, so i18next is ready before stories
  // render.
  void i18next.use(initReactI18next).init({
    lng: "en-US",
    fallbackLng: "en-US",
    supportedLngs: Object.keys(resources),
    resources,
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
    initAsync: false,
  });
} else {
  // Something initialised i18next first (e.g. the app's async TOML backend):
  // inject every shipped locale's copy so t() renders real copy, not raw keys,
  // and the toolbar switcher can still change to any of them.
  for (const [lng, bundle] of Object.entries(resources)) {
    i18next.addResourceBundle(
      lng,
      "translation",
      bundle.translation,
      true,
      true,
    );
  }
}

// Start MSW once. Storybook runs in a browser so this uses the service worker.
initialize({ onUnhandledRequest: "bypass" }, [...handlers, ...flavorHandlers]);

installStorybookFilePicker();

if (import.meta.env.STORYBOOK_FLAVOR === "desktop") {
  mockDesktopIpc();
  // The app's own onboarding bypass (?bypassOnboarding=true). Desktop shows its
  // welcome flow over everything on a fresh profile, which every story run is.
  sessionStorage.setItem("onboarding::bypass-all", "true");
}

startFlavor();

// PortalApp wraps the app in a QueryClientProvider, so any component reaching a
// shared query hook throws "No QueryClient set" without one here. `retry: false`
// matches the portal test providers: a story showing an error state should show
// it immediately rather than sitting through backoff retries.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

// Storybook-only: stub a SaaS session so apiClient.saas reads (invoices, payment
// method, wallet) clear the session check and reach the MSW handlers instead of
// failing with "No SaaS session". VITE_SUPABASE_URL/KEY are defined empty (see
// .storybook/main.ts), so ensureSaasSupabase() is a no-op and never replaces this
// client; only VITE_SAAS_API_URL (a mock origin MSW matches) is configured —
// injected via .storybook/main.ts's viteFinal define, not a frontend/.env file.
const saasStub = configureSupabase({
  url: "http://saas.mock",
  key: "storybook-anon-key",
  authOptions: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
});
saasStub.auth.getSession = async () =>
  ({
    data: { session: { access_token: "storybook-fake-jwt" } },
    error: null,
  }) as Awaited<ReturnType<typeof saasStub.auth.getSession>>;

/**
 * Bridge between Storybook's `tier` global toolbar and the actual TierProvider.
 * Without this the toolbar would just change a label; with it, every story
 * that calls useTier() reflects the active toolbar value.
 */
function TierBridge({
  tier,
  children,
}: {
  tier: Tier;
  children: React.ReactNode;
}) {
  return <TierProvider initialTier={tier}>{children}</TierProvider>;
}

/** Forces the TierProvider to re-mount whenever the toolbar tier changes. */
function TierKey({
  tier,
  children,
}: {
  tier: Tier;
  children: React.ReactNode;
}) {
  return (
    <TierBridge key={tier} tier={tier}>
      {children}
    </TierBridge>
  );
}

/** Switches i18next to the toolbar locale and keeps document dir/lang in sync. */
const withLocale: Decorator = (Story, context) => {
  const locale = (context.globals.locale as string) ?? "en-US";
  useEffect(() => {
    void i18next.changeLanguage(locale);
    document.documentElement.dir = rtlLanguages.includes(locale)
      ? "rtl"
      : "ltr";
    document.documentElement.lang = locale;
  }, [locale]);
  return <Story />;
};

const withProviders: Decorator = (Story, context) => {
  const tier = (context.globals.tier as Tier) ?? "pro";
  const linkState =
    (context.globals.linkState as LinkState) ?? "linked-subscribed";
  // withThemeByDataAttribute exposes the toolbar theme as the `theme` global.
  // Bind Mantine's color scheme to it so Mantine chrome (inputs, focus rings,
  // default surfaces) follows the dark toggle alongside the SUI CSS variables.
  // The global initialises to "" (before any toolbar interaction), so treat
  // anything that isn't "dark" as light — matching the addon's own
  // `selected || defaultTheme` fallback where defaultTheme is light.
  const colorScheme = context.globals.theme === "dark" ? "dark" : "light";
  // PortalApp mounts its views inside a .portal-scope wrapper, which is what
  // the portal's base.css keys its reset/typography on. Give portal stories
  // the same wrapper (and only them — the scoping exists precisely so portal
  // styles never apply to editor components).
  // `fileName` is only injected by the dev/build pipeline — under the Vitest
  // runner it is absent, so path alone would silently drop every portal story
  // out of the wrapper. The title prefix is the fallback that survives both
  // environments.
  const isPortalStory =
    (context.parameters.fileName ?? "").includes("/portal/") ||
    context.title.startsWith("Portal/");
  return (
    <MemoryRouter initialEntries={["/"]}>
      <QueryClientProvider client={queryClient}>
        <PreferencesProvider>
          <ThemeProvider forcedTheme={colorScheme}>
            {/* The app mounts this with the platform providers; without it the config never
                loads and anything waiting on it (the portal's connect gate) never settles.
                Seeded rather than fetched; a story can mount its own to vary it. */}
            <AppConfigProvider
              initialConfig={STORY_APP_CONFIG}
              autoFetch={false}
            >
              {/* LinkProvider must wrap TierProvider: TierContext derives its tier
                  from useLink() (matches App.tsx's nesting). */}
              <LinkProvider key={linkState} initialState={linkState}>
                <TierKey tier={tier}>
                  <UIProvider>
                    <Suspense fallback={null}>
                      {isPortalStory ? (
                        <div className="portal-scope">
                          <Story />
                        </div>
                      ) : (
                        <Story />
                      )}
                    </Suspense>
                  </UIProvider>
                </TierKey>
              </LinkProvider>
            </AppConfigProvider>
          </ThemeProvider>
        </PreferencesProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

/** Matches the mocked /api/v1/config/app-config, which the portal's views were written against. */
const STORY_APP_CONFIG = { aiEngineEnabled: true };

const preview: Preview = {
  loaders: [mswLoader],
  beforeEach: ({ parameters }) => setUpFlavorStory(parameters),
  // The scan runs once per theme (SCAN_THEME=light|dark, forwarded by
  // .storybook/vitest.config.ts); pinning the global here themes every story in
  // the run. Unset — the Storybook UI — falls back to the toolbar default.
  initialGlobals: {
    theme: import.meta.env.VITE_SCAN_THEME === "dark" ? "dark" : "light",
    // Stories open at the size the story tests render at. The editor switches
    // to its narrow layout at 1024px and below, and a preview squeezed beside
    // the sidebar and addons panel is often that narrow, so stories written
    // against the desktop layout would wait out their timeouts there.
    viewport: { value: "testRunner", isRotated: false },
  },
  parameters: {
    layout: "padded",
    viewport: {
      options: {
        // The size the story test runner renders every story at (the vitest
        // plugin's default), so a story looks here as it does there.
        testRunner: {
          name: "Story tests (1200 × 900)",
          styles: { width: "1200px", height: "900px" },
          type: "desktop",
        },
      },
    },
    options: {
      // Alphabetical, so each tool's Panel sits above its Parts; parts no one
      // tool owns go last within Tools. Stories keep their order in the file.
      storySort: {
        method: "alphabetical",
        order: ["*", "Tools", ["*", "Shared"]],
      },
    },
    controls: {
      matchers: { color: /(background|color)$/i, date: /Date$/i },
    },
    backgrounds: {
      default: "app",
      values: [
        { name: "app", value: "var(--c-bg)" },
        { name: "surface", value: "var(--c-surface)" },
      ],
    },
    a11y: {
      // Run axe against the rendered story; `test: "error"` fails the scan on
      // any violation. Context is left at the addon default (the document root)
      // so it resolves under both the Storybook UI and the Vitest browser mount.
      test: "error",
      context: {
        // Nodes carrying this attribute render a facsimile of the user's own
        // document — their stamp text, their watermark, in the colour and
        // opacity they chose. WCAG contrast governs the interface, not the
        // content authored through it, and the controls that set those values
        // are checked normally. A placed annotation's appearance is that same
        // content drawn on the page: embedpdf renders it as an <img> it gives
        // no alt, inside its annotation wrapper.
        exclude: ["[data-user-content-preview]", "[data-no-interaction] img"],
      },
    },
  },
  globalTypes: {
    tier: {
      name: "Tier",
      description: "Subscription tier — drives useTier() everywhere",
      defaultValue: "pro",
      toolbar: {
        icon: "star",
        items: [
          { value: "free", title: "Free" },
          { value: "pro", title: "Pay-as-you-go" },
          { value: "enterprise", title: "Enterprise" },
        ],
        dynamicTitle: true,
      },
    },
    linkState: {
      name: "Link",
      description: "Account-link state — drives useLink() everywhere",
      defaultValue: "linked-subscribed",
      toolbar: {
        icon: "link",
        items: [
          { value: "unlinked", title: "Unlinked" },
          { value: "linked-free", title: "Linked · Free" },
          { value: "linked-subscribed", title: "Linked · PAYG" },
        ],
        dynamicTitle: true,
      },
    },
    locale: {
      name: "Locale",
      description: "Active language — drives useTranslation() in all stories",
      defaultValue: "en-US",
      toolbar: {
        icon: "globe",
        items: Object.entries(supportedLanguages).map(([value, title]) => ({
          value,
          title: `${value} - ${title}`,
        })),
        dynamicTitle: true,
      },
    },
  },
  decorators: [
    withStorybookFilePicker,
    withLocale,
    withProviders,
    withThemeByDataAttribute({
      themes: { light: "light", dark: "dark" },
      defaultTheme: "light",
      attributeName: "data-theme",
    }),
  ],
};

export default preview;
