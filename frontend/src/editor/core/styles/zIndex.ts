// Centralized z-index constants for new usages added in this branch.
// Keep values identical to their original inline usages.

export const Z_INDEX_OVER_FULLSCREEN_SURFACE = 1300;
export const Z_ANALYTICS_MODAL = 1301;
// Config/Settings modal - should appear above analytics modal when navigating from onboarding
export const Z_INDEX_CONFIG_MODAL = 1400;
// Modal layered directly over the settings/config modal (e.g. the Stripe
// checkout modal). Consumed by the shared cloud/ checkout component, so it
// lives in the core base both the saas and cloud cascades resolve.
// Must be strictly ABOVE the config modal (1400); 1450 is taken by the cookie
// preferences modal, so sit above the whole settings cluster (below 2000).
export const Z_INDEX_OVER_SETTINGS_MODAL = 1500;

export const Z_INDEX_FILE_MANAGER_MODAL = 1200;

export const Z_INDEX_OVER_FILE_MANAGER_MODAL = 1300;

export const Z_INDEX_AUTOMATE_MODAL = 1100;
// Dropdowns/Popovers inside automation modals need to be above the modal
export const Z_INDEX_AUTOMATE_DROPDOWN = 1150;

// Over the accessibility review's card and the menus it opens: keep above
// every z-index in the review's review.css.
export const Z_INDEX_OVER_REVIEW = 200;

// page editor Zindexes
export const Z_INDEX_HOVER_ACTION_MENU = 100;
export const Z_INDEX_SELECTION_BOX = 1000;
export const Z_INDEX_DROP_INDICATOR = 1001;
export const Z_INDEX_DRAG_BADGE = 1001;
// Modal that appears on top of config modal (e.g., restart confirmation, update modal)
export const Z_INDEX_OVER_CONFIG_MODAL = 2000;

// Reaches CSS via --z-index-cookie-consent.
export const Z_INDEX_COOKIE_CONSENT_BANNER = 1060;
// Onboarding sits below the cookie banner alone: the two are on screen together on first
// launch, and the banner was being dimmed and blocked by the card's overlay.
export const Z_INDEX_ONBOARDING_CARD = 1040;
// Cookie-consent preferences dialog — above the config modal it opens from; reaches CSS via --z-index-cookie-preferences
export const Z_INDEX_COOKIE_PREFERENCES_MODAL = 1450;

// Sign-in modal — must appear above all app UI including config and analytics modals
export const Z_INDEX_SIGN_IN_MODAL = 9000;

// Floating viewer menus rendered through document.body portals.
export const Z_INDEX_VIEWER_FLOATING_MENU = 10000;

export const Z_INDEX_TOAST = 10001;
// A warning raised while the unsaved-changes prompt, which sits at the toast layer, waits on it.
export const Z_INDEX_OVER_UNSAVED_PROMPT = 10002;

export const Z_INDEX_SIGNATURE_OVERLAY = 1000;
export const Z_INDEX_SIGNATURE_OVERLAY_HANDLE = 1001;
export const Z_INDEX_SIGNATURE_OVERLAY_DELETE = 1002;
