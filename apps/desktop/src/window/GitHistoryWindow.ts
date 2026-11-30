import type * as Electron from "electron";

export function isGitHistoryWindow(url: string, ownerUrl: string, frameName: string): boolean {
  try {
    const target = new URL(url);
    const owner = new URL(ownerUrl);
    return (
      frameName.startsWith("git-history-") &&
      (owner.protocol === "http:" || owner.protocol === "https:") &&
      target.origin === owner.origin &&
      target.pathname === "/git-history.html" &&
      target.search === "" &&
      target.hash === "" &&
      target.username === "" &&
      target.password === ""
    );
  } catch {
    return false;
  }
}

export function installGitHistoryWindows(
  owner: Electron.BrowserWindow,
  openExternal: (url: string) => void,
) {
  owner.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (!isGitHistoryWindow(url, owner.webContents.getURL(), frameName)) {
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
    if (!isGitHistoryWindow(details.url, owner.webContents.getURL(), details.frameName)) return;
    child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    child.webContents.on("will-navigate", (event, url) => {
      if (url !== details.url) event.preventDefault();
    });
    child.webContents.on("will-redirect", (event) => event.preventDefault());
  });
}
