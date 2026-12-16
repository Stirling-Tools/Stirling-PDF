import { useTranslation } from "react-i18next";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { PrivateContent } from "@editor/components/shared/PrivateContent";

interface PlacementStatusProps {
  placing: string | null;
  onStop: () => void;
  /** Places the signature in hand again; without it the idle line asks for a pick. */
  onPlace?: () => void;
}

export function PlacementStatus({
  placing,
  onStop,
  onPlace,
}: PlacementStatusProps) {
  const { t } = useTranslation();
  const icon = <Icon name="locate-fixed" size={16} />;

  return (
    <div data-testid="placement-status">
      {placing ? (
        <Banner
          tone="info"
          icon={icon}
          description={
            <PrivateContent>
              {t(
                "sign.wallet.status.placing",
                "Click the page to place {{name}}.",
                { name: placing },
              )}
            </PrivateContent>
          }
          action={
            <Button variant="secondary" size="sm" onClick={onStop}>
              {t("sign.wallet.status.stop", "Stop")}
            </Button>
          }
        />
      ) : (
        <Banner
          tone="neutral"
          icon={icon}
          description={t(
            "sign.wallet.status.idle",
            "Pick a signature to place it",
          )}
          action={
            onPlace && (
              <Button variant="secondary" size="sm" onClick={onPlace}>
                {t("sign.wallet.status.place", "Place")}
              </Button>
            )
          }
        />
      )}
    </div>
  );
}
