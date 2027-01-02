import {
  AuthOrchestrationOperateScope,
  type EditorId,
  type EnvironmentId,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import { useEffect } from "react";

import { usePreferredEditor } from "../../editorPreferences";
import { editorLabelForPlatform } from "../../editorLabels";
import { isOpenFavoriteEditorShortcut } from "../../keybindings";
import { m } from "../../i18n/messages";
import { announce } from "../../lib/announce";
import { useOwnerWindow } from "../../lib/ownerWindow";
import {
  openRemoteEditor,
  remoteEditorOpenFailureToast,
  useRemoteCapableEditors,
  useRemoteOpenHint,
  useRemoteOpenState,
  type RemoteOpenHost,
} from "../../remoteOpen";
import { registerCommands } from "../../shortcuts/dispatcher";
import { readEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

/** Marks an OpenInPicker's primary button as the target of `editor.openFavorite`. */
export const OPEN_FAVORITE_EDITOR_ATTRIBUTE = "data-open-favorite-editor";

/**
 * `editor.openFavorite` presses the marked OpenInPicker primary button, so the shortcut opens
 * exactly what the button on screen would. A missing or disabled button leaves the chord to the
 * bubble-phase fallback below. Capture phase, so a focused terminal does not swallow the chord.
 */
export function registerOpenFavoriteEditorCommand(): () => void {
  return registerCommands(
    {
      "editor.openFavorite": (event) => {
        if (event.repeat) return false;
        const eventDoc = event.view?.document ?? document;
        const button =
          [
            ...eventDoc.querySelectorAll<HTMLButtonElement>(`[${OPEN_FAVORITE_EDITOR_ATTRIBUTE}]`),
          ].at(-1) ??
          (eventDoc !== document
            ? [
                ...document.querySelectorAll<HTMLButtonElement>(
                  `[${OPEN_FAVORITE_EDITOR_ATTRIBUTE}]`,
                ),
              ].at(-1)
            : undefined);
        if (button === undefined || button.disabled) return false;
        event.preventDefault();
        button.click();
      },
    },
    { capture: true, targetWindow: "all" },
  );
}

function triggerRemoteFavoriteEditorOpen(input: {
  readonly editor: EditorId;
  readonly host: RemoteOpenHost;
  readonly openInCwd: string;
  readonly openInCwdIsFile: boolean;
  readonly openInProjectRoot: string | undefined;
  readonly label: string;
  readonly markRemoteHintSeen: () => void;
}) {
  void openRemoteEditor({
    editor: input.editor,
    host: input.host.host,
    ...(input.host.username === undefined ? {} : { username: input.host.username }),
    ...(input.host.port === undefined ? {} : { port: input.host.port }),
    absolutePath: input.openInCwd,
    isFile: input.openInCwdIsFile,
    ...(input.openInProjectRoot ? { projectRoot: input.openInProjectRoot } : {}),
  }).then((opened) => {
    if (opened) {
      input.markRemoteHintSeen();
      announce(m(msg("Opened in {editor}", { editor: input.label })));
      return;
    }
    toastManager.add({
      type: "error",
      ...remoteEditorOpenFailureToast({ editor: input.editor, host: input.host, resolve: m }),
    });
  });
}

export function useOpenFavoriteEditorShortcut({
  enabled,
  environmentId,
  keybindings,
  availableEditors,
  openInCwd,
  openInCwdIsFile = false,
  openInProjectRoot,
}: {
  enabled: boolean;
  environmentId: EnvironmentId;
  keybindings: ResolvedKeybindingsConfig;
  availableEditors: ReadonlyArray<EditorId>;
  openInCwd: string | null;
  openInCwdIsFile?: boolean;
  openInProjectRoot?: string | undefined;
}) {
  const ownerWindow = useOwnerWindow();
  const openInEditorMutation = useAtomCommand(shellEnvironment.openInEditor, "open in editor");
  const remote = useRemoteOpenState(environmentId);
  const remoteCapableEditors = useRemoteCapableEditors();
  const [, markRemoteHintSeen] = useRemoteOpenHint();
  // Matches the picker: remote editors run on the viewing machine.
  const [preferredEditor] = usePreferredEditor(
    remote.mode === "local-exec" ? availableEditors : remoteCapableEditors,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a window keydown listener for the open-in-editor shortcut while enabled
  useEffect(() => {
    if (!enabled || remote.mode === "remote-unavailable") return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (
        event.repeat ||
        event.defaultPrevented ||
        !isOpenFavoriteEditorShortcut(event, keybindings) ||
        !openInCwd ||
        !preferredEditor
      ) {
        return;
      }
      if (
        remote.mode === "local-exec" &&
        !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
      ) {
        return;
      }

      event.preventDefault();
      const label = editorLabelForPlatform(preferredEditor, navigator.platform);
      if (remote.mode === "remote-links") {
        triggerRemoteFavoriteEditorOpen({
          editor: preferredEditor,
          host: remote.host,
          openInCwd,
          openInCwdIsFile,
          openInProjectRoot,
          label,
          markRemoteHintSeen,
        });
        return;
      }
      void openInEditorMutation({
        environmentId,
        input: { cwd: openInCwd, editor: preferredEditor, position: {} },
      }).then((result) => {
        if (result._tag === "Success") announce(m(msg("Opened in {editor}", { editor: label })));
      });
    };
    ownerWindow.addEventListener("keydown", handler);
    return () => ownerWindow.removeEventListener("keydown", handler);
  }, [
    enabled,
    environmentId,
    keybindings,
    markRemoteHintSeen,
    openInCwd,
    openInCwdIsFile,
    openInEditorMutation,
    openInProjectRoot,
    ownerWindow,
    preferredEditor,
    remote,
  ]);
}
