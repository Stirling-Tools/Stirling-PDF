import { ApiKeysTab as PersonalApiKeysTab } from "@processor-proprietary/components/infrastructure/ApiKeysTab";
import { CompanySsoCredentialOptions } from "@editor/components/shared/config/configSections/CompanySsoCredentialOptions";

/** SaaS company accounts cannot use the personal keys offered by the shared tab. */
export function ApiKeysTab() {
  return (
    <CompanySsoCredentialOptions kind="apiKeys">
      <PersonalApiKeysTab />
    </CompanySsoCredentialOptions>
  );
}
