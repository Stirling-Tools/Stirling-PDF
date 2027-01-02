export interface AppConfig {
  baseUrl?: string;
  contextPath?: string;
  serverPort?: number;
  frontendUrl?: string;
  appNameNavbar?: string;
  languages?: string[];
  defaultLocale?: string;
  enableLogin?: boolean;
  honorOwnerPasswords?: boolean;
  blockSignedPdfEdits?: boolean;
  showSettingsWhenNoLogin?: boolean;
  enableEmailInvites?: boolean;
  enableOAuth?: boolean;
  enableSaml?: boolean;
  isAdmin?: boolean;
  shouldShowUpdate?: boolean;
  enableAlphaFunctionality?: boolean;
  enableAnalytics?: boolean | null;
  enablePosthog?: boolean | null;
  enableScarf?: boolean | null;
  enableDesktopInstallSlide?: boolean;
  /** False strips the hidden novelty features - see useSecretClicks. */
  enableEasterEggs?: boolean;
  enableFeedback?: boolean;
  premiumEnabled?: boolean;
  premiumKey?: string;
  /** MCP endpoint state, so the connection guide shows the right URL and auth steps. */
  mcpEnabled?: boolean;
  mcpAuthMode?: string;
  mcpResourceId?: string;
  paygEnabled?: boolean;
  /**
   * Whether this instance can link a Stirling (SaaS) account. False means the account-link
   * endpoints are absent (404), which is indistinguishable from "not linked" on the client, so
   * anything that prompts to link must gate on this first.
   */
  accountLinkAvailable?: boolean;
  termsAndConditions?: string;
  privacyPolicy?: string;
  cookiePolicy?: string;
  impressum?: string;
  accessibilityStatement?: string;
  runningProOrHigher?: boolean;
  runningEE?: boolean;
  license?: string;
  SSOAutoLogin?: boolean;
  serverCertificateEnabled?: boolean;
  hardwareSigningAvailable?: boolean;
  enableMobileScanner?: boolean;
  enableMobileSignature?: boolean;
  mobileScannerConvertToPdf?: boolean;
  mobileScannerImageResolution?: string;
  mobileScannerPageFormat?: string;
  mobileScannerStretchToFit?: boolean;
  appVersion?: string;
  machineType?: string;
  activeSecurity?: boolean;
  dependenciesReady?: boolean;
  error?: string;
  isNewServer?: boolean;
  /** False until an admin finishes or skips first-run server setup. */
  setupCompleted?: boolean;
  isNewUser?: boolean;
  /** Server tool-panel default; a stored user preference takes precedence. */
  defaultToolPanelMode?: "sidebar" | "fullscreen";
  /** Server startup-view default; a stored user preference takes precedence. */
  defaultStartupView?: "tools" | "read" | "automate";
  /**
   * True hides unavailable tools for every user, over their own setting. The
   * `default` name matches the ui.* key existing settings.yml files carry.
   */
  defaultHideUnavailableTools?: boolean;
  /** As `defaultHideUnavailableTools`, for the Convert tool's options. */
  defaultHideUnavailableConversions?: boolean;
  storageEnabled?: boolean;
  storageSharingEnabled?: boolean;
  storageShareLinksEnabled?: boolean;
  storageShareEmailEnabled?: boolean;
  storageGroupSigningEnabled?: boolean;
  hideDisabledToolsGoogleDrive?: boolean;
  hideDisabledToolsMobileQRScanner?: boolean;
  googleDriveEnabled?: boolean;
  googleDriveClientId?: string;
  googleDriveApiKey?: string;
  googleDriveAppId?: string;
  googleDriveAccountConnections?: boolean;
  microsoftEnabled?: boolean;
  microsoftClientId?: string;
  microsoftTenant?: string;
  microsoftGraphUrl?: string;
  microsoftAccountConnections?: boolean;
  microsoftAllowEditorSaves?: boolean;
  /** Sent only by servers with Microsoft Purview protection on. */
  purviewProtectionEnabled?: boolean;
  timestampDefaultTsaUrl?: string;
  timestampCustomTsaUrls?: string[];
  timestampTsaPresets?: { label: string; url: string }[];
  signingDefaultLevel?: string;
  signingMinimumLevel?: string;
  aiEngineEnabled?: boolean;
  aiFeatures?: {
    chat?: boolean;
    documentQuestions?: boolean;
    createPdf?: boolean;
    mathAuditor?: boolean;
    pdfComment?: boolean;
    classify?: boolean;
  };
}

export type AppConfigBootstrapMode = "blocking" | "non-blocking";
