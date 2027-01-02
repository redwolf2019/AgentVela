import { epubPreviewRequest } from "@t3tools/shared/filePreview";
import { T } from "gt-react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./index.css";
import OfficeViewer from "./components/files/OfficeViewer";
import { RenderErrorBoundary } from "./components/RenderErrorBoundary";
import { SharedTooltipProvider } from "./components/ui/shared-tooltip";
import { I18nProvider } from "./i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "./i18n/runtime";
import { refreshTheme } from "./hooks/useTheme";

const EPUB_FALLBACK_TEXT = "The file is unavailable.";

const request = epubPreviewRequest(new URL(location.href));
const root = document.getElementById("t3-epub-preview");
if (root) {
  refreshTheme();
  startI18n();
  const mount = () =>
    createRoot(root).render(
      <RenderErrorBoundary fallback={<p className="p-4 text-sm">{EPUB_FALLBACK_TEXT}</p>}>
        <I18nProvider>
          <SharedTooltipProvider>
            {request ? (
              <OfficeViewer {...request} kind="epub" />
            ) : (
              <p className="p-4 text-sm">
                <T>The file is unavailable.</T>
              </p>
            )}
          </SharedTooltipProvider>
        </I18nProvider>
      </RenderErrorBoundary>,
    );
  void whenLocaleReady().then(mount, mount);
}
