import { useNavigate } from "react-router-dom";
import { useNavigationActions } from "@editor/contexts/NavigationContext";
import {
  requestSigningIntent,
  type SigningIntent,
} from "@editor/utils/pendingSigningIntent";
import { rememberSigningOrigin } from "@editor/utils/signingOrigin";
import { stripBasePath } from "@editor/constants/app";

/** Queue the intent only after any unsaved-work prompt has been accepted. */
export function useOpenSigning() {
  const navigate = useNavigate();
  const { actions } = useNavigationActions();
  return (intent: SigningIntent) =>
    actions.requestNavigation(() => {
      requestSigningIntent(intent);
      if (stripBasePath(window.location.pathname) !== "/shared-sign") {
        rememberSigningOrigin(stripBasePath(window.location.pathname));
      }
      navigate("/shared-sign");
    });
}
