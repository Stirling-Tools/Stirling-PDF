import { ReactNode, useEffect } from "react";
import { FileContextProvider } from "@editor/contexts/FileContext";
import { NavigationProvider } from "@editor/contexts/NavigationContext";
import { FilesModalProvider } from "@editor/contexts/FilesModalContext";
import { ToolWorkflowProvider } from "@editor/contexts/ToolWorkflowContext";
import { DamagedFileRepairProvider } from "@editor/contexts/DamagedFileRepairContext";
import { HotkeyProvider } from "@editor/contexts/HotkeyContext";
import { SidebarProvider } from "@editor/contexts/SidebarContext";
import { WorkbenchBarProvider } from "@editor/contexts/WorkbenchBarContext";
import { ViewerProvider } from "@editor/contexts/ViewerContext";
import { SignatureProvider } from "@editor/contexts/SignatureContext";
import { SigningOverlayProvider } from "@editor/contexts/SigningOverlayContext";
import { AnnotationProvider } from "@editor/contexts/AnnotationContext";
import { TourOrchestrationProvider } from "@editor/contexts/TourOrchestrationContext";
import { AdminTourOrchestrationProvider } from "@editor/contexts/AdminTourOrchestrationContext";
import { BannerProvider } from "@editor/contexts/BannerContext";
import ErrorBoundary from "@editor/components/shared/ErrorBoundary";
import { useAppInitialization } from "@editor/hooks/useAppInitialization";
import { useLogoAssets } from "@editor/hooks/useLogoAssets";
import { useManifestUrl } from "@editor/hooks/useManifestUrl";
import AppConfigLoader from "@editor/components/shared/AppConfigLoader";
import { UpdateStartupPopup } from "@editor/components/shared/UpdateStartupPopup";
import { RedactionProvider } from "@editor/contexts/RedactionContext";
import { MeasurementProvider } from "@editor/contexts/MeasurementContext";
import { FormFillProvider } from "@editor/tools/formFill/FormFillContext";
import { FolderProvider } from "@editor/contexts/FolderContext";
import { OcrLanguagesPrefetch } from "@editor/components/tools/ocr/OcrLanguagesPrefetch";
import { WorkbenchSessionPersistence } from "@editor/components/session/WorkbenchSessionPersistence";
import { retireLegacyFolderWorker } from "@editor/services/retireLegacyFolderWorker";

// Component to run app-level initialization (must be inside AppProviders for context access)
function AppInitializer() {
  useAppInitialization();
  useEffect(() => {
    void retireLegacyFolderWorker();
  }, []);
  return null;
}

function BrandingAssetManager() {
  const { favicon, logo192 } = useLogoAssets();
  const { manifestHref } = useManifestUrl();

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const setLinkHref = (selector: string, href: string) => {
      const link = document.querySelector<HTMLLinkElement>(selector);
      if (link && link.getAttribute("href") !== href) {
        link.setAttribute("href", href);
      }
    };

    setLinkHref('link[rel="icon"]', favicon);
    setLinkHref('link[rel="shortcut icon"]', favicon);
    setLinkHref('link[rel="apple-touch-icon"]', logo192);
    setLinkHref('link[rel="manifest"]', manifestHref);
  }, [favicon, logo192, manifestHref]);

  return null;
}

export interface AppProvidersProps {
  children: ReactNode;
}

/** The editor's own providers. Expects PlatformProviders above it. */
export function AppProviders({ children }: AppProvidersProps) {
  return (
    <ErrorBoundary>
      <BannerProvider>
        <AppConfigLoader />
        <OcrLanguagesPrefetch />
        {/* Auto-popup on startup when a newer Stirling-PDF release is available.
              No-ops inside Tauri — the desktop popup handles that flow. */}
        <UpdateStartupPopup />
        <FileContextProvider enableUrlSync={true} enablePersistence={true}>
          <FolderProvider>
            <AppInitializer />
            <BrandingAssetManager />
            <NavigationProvider>
              <FilesModalProvider>
                <ToolWorkflowProvider>
                  <HotkeyProvider>
                    <SidebarProvider>
                      <ViewerProvider>
                        <SignatureProvider>
                          <SigningOverlayProvider>
                            <RedactionProvider>
                              <MeasurementProvider>
                                <FormFillProvider>
                                  <AnnotationProvider>
                                    <WorkbenchBarProvider>
                                      <TourOrchestrationProvider>
                                        <AdminTourOrchestrationProvider>
                                          <WorkbenchSessionPersistence />
                                          <DamagedFileRepairProvider>
                                            {children}
                                          </DamagedFileRepairProvider>
                                        </AdminTourOrchestrationProvider>
                                      </TourOrchestrationProvider>
                                    </WorkbenchBarProvider>
                                  </AnnotationProvider>
                                </FormFillProvider>
                              </MeasurementProvider>
                            </RedactionProvider>
                          </SigningOverlayProvider>
                        </SignatureProvider>
                      </ViewerProvider>
                    </SidebarProvider>
                  </HotkeyProvider>
                </ToolWorkflowProvider>
              </FilesModalProvider>
            </NavigationProvider>
          </FolderProvider>
        </FileContextProvider>
      </BannerProvider>
    </ErrorBoundary>
  );
}
