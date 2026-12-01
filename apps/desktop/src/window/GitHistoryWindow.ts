import type * as Electron from "electron";

export function isGitHistoryWindow(
  url: string,
  ownerUrl: string,
  frameName: string,
  historyUrl: string,
): boolean {
  return (
    url === historyUrl &&
    frameName?.startsWith("git-history-") === true &&
    URL.parse("/git-history.html", ownerUrl)?.href === historyUrl
  );
}

export function installGitHistoryWindows(
  owner: Electron.BrowserWindow,
  applicationUrl: string,
  openExternal: (url: string) => void,
) {
  const historyUrl = new URL("/git-history.html", applicationUrl).href;
  const isHistoryWindow = (url: string, frameName: string) =>
    isGitHistoryWindow(url, owner.webContents.getURL(), frameName, historyUrl);
  owner.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (!isHistoryWindow(url, frameName)) {
      openExternal(url);
      return { action: "deny" };
    }
    return {
      action: "allow",
      outlivesOpener: false,
      overrideBrowserWindowOptions: {
        width: 1280,
        height: 820,
        minWidth: 900,
        minHeight: 580,
        autoHideMenuBar: true,
        title: "Git",
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      },
    };
  });
  owner.webContents.on("did-create-window", (child, details) => {
    if (!isHistoryWindow(details.url, details.frameName)) return;
    child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    child.webContents.on("will-navigate", (event, url) => {
      if (url !== details.url) event.preventDefault();
    });
    child.webContents.on("will-redirect", (event) => event.preventDefault());
  });
}
