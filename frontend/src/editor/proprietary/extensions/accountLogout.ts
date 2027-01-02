import { clearNotificationReadState } from "@editor/hooks/useNotifications";
import { suspendWorkbenchSession } from "@editor/services/workbenchSession";
import { takePendingIdpLogout } from "@editor/auth/spring/idpLogout";

type SignOutFn = () => Promise<void>;

interface AccountLogoutDeps {
  signOut: SignOutFn;
  redirectToLogin: () => void;
}

/**
 * Default (web/proprietary) logout handler: sign out, then go to the IdP's logout page for SSO
 * users or to /login otherwise. Desktop builds override this file via path resolution.
 */
export function useAccountLogout() {
  return async ({
    signOut,
    redirectToLogin,
  }: AccountLogoutDeps): Promise<void> => {
    let idpLogoutUrl: string | null = null;
    try {
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          "stirling_sso_auto_login_logged_out",
          "1",
        );
      }
      // The tab outlives the session; the next person to sign in here must not
      // inherit this workbench. Suspends writing too - signing out unmounts the
      // editor, and its flush would otherwise write the record straight back.
      suspendWorkbenchSession();
      // Same reason: the next person's own failures must not arrive pre-read.
      clearNotificationReadState();
      await signOut();
      idpLogoutUrl = takePendingIdpLogout();
    } finally {
      // A full navigation, not a fetch: the IdP must see its own session cookie
      if (idpLogoutUrl) {
        window.location.assign(idpLogoutUrl);
      } else {
        redirectToLogin();
      }
    }
  };
}
