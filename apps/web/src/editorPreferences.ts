import {
  AuthOrchestrationOperateScope,
  EDITORS,
  EditorId,
  EnvironmentAuthorizationError,
  EnvironmentId,
} from "@t3tools/contracts";
import {
  mapAtomCommandResult,
  type AtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { parseFileUrlHref, splitFilePathPosition } from "@t3tools/shared/fileLinks";
import { safeDecodeURIComponent } from "@t3tools/shared/markdownLinks";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react";
import { getLocalStorageItem, setLocalStorageItem, useLocalStorage } from "./hooks/useLocalStorage";
import { m } from "./i18n/messages";
import {
  formatRemoteOpenHostLabel,
  openRemoteEditor,
  readRemoteCapableEditors,
  readRemoteOpenResolution,
  remoteEditorOpenFailureToast,
  type RemoteOpenHost,
} from "./remoteOpen";
import { shellEnvironment } from "./state/shell";
import { useAtomCommand } from "./state/use-atom-command";
import { readEnvironmentScope } from "./state/session";

const LAST_EDITOR_KEY = "t3code:last-editor";

export class PreferredEditorEnvironmentRequiredError extends Schema.TaggedError<PreferredEditorEnvironmentRequiredError>()(
  "PreferredEditorEnvironmentRequiredError",
  {
    targetPath: Schema.String,
  },
) {
  override get message(): string {
    return m(
      msg("Cannot open {targetPath} because no environment is selected.", {
        targetPath: this.targetPath,
      }),
    );
  }
}

export class PreferredEditorUnavailableError extends Schema.TaggedError<PreferredEditorUnavailableError>()(
  "PreferredEditorUnavailableError",
  {
    environmentId: EnvironmentId,
    targetPath: Schema.String,
    availableEditorIds: Schema.Array(EditorId),
  },
) {
  override get message(): string {
    return m(
      msg("No available editor can open {targetPath} in environment {environmentId}.", {
        targetPath: this.targetPath,
        environmentId: this.environmentId,
      }),
    );
  }
}

export class RemoteEditorOpenFailedError extends Schema.TaggedError<RemoteEditorOpenFailedError>()(
  "RemoteEditorOpenFailedError",
  {
    editor: EditorId,
    host: Schema.String,
    targetPath: Schema.String,
  },
) {
  override get message(): string {
    return remoteEditorOpenFailureToast({
      editor: this.editor,
      host: this.host,
      resolve: m,
    }).description;
  }
}

export function usePreferredEditor(availableEditors: ReadonlyArray<EditorId>) {
  const [lastEditor, setLastEditor] = useLocalStorage(LAST_EDITOR_KEY, null, EditorId);

  const effectiveEditor =
    lastEditor && availableEditors.includes(lastEditor)
      ? lastEditor
      : (EDITORS.find((editor) => availableEditors.includes(editor.id))?.id ?? null);

  return [effectiveEditor, setLastEditor] as const;
}

function resolveAndPersistPreferredEditor(availableEditors: readonly EditorId[]): EditorId | null {
  const availableEditorIds = new Set(availableEditors);
  let stored: EditorId | null = null;
  try {
    stored = getLocalStorageItem(LAST_EDITOR_KEY, EditorId);
  } catch (error) {
    console.warn("Could not read the preferred editor.", error);
  }
  if (stored && availableEditorIds.has(stored)) return stored;
  const editor = EDITORS.find((editor) => availableEditorIds.has(editor.id))?.id ?? null;
  if (editor) {
    try {
      setLocalStorageItem(LAST_EDITOR_KEY, editor, EditorId);
    } catch (error) {
      console.warn("Could not save the preferred editor.", error);
    }
  }
  return editor ?? null;
}

interface OpenInPreferredEditorOptions {
  readonly exactPath?: boolean | undefined;
  readonly isFile?: boolean | undefined;
  readonly projectRoot?: string | undefined;
}

async function openTargetInRemoteEditor(input: {
  readonly environmentId: EnvironmentId;
  readonly host: RemoteOpenHost;
  readonly targetPath: string;
  readonly projectRoot: string | undefined;
  readonly options: OpenInPreferredEditorOptions | undefined;
}): Promise<
  AtomCommandResult<EditorId, PreferredEditorUnavailableError | RemoteEditorOpenFailedError>
> {
  const remoteEditors = readRemoteCapableEditors();
  const editor = resolveAndPersistPreferredEditor(remoteEditors);
  if (!editor) {
    return AsyncResult.failure(
      Cause.fail(
        new PreferredEditorUnavailableError({
          environmentId: input.environmentId,
          targetPath: input.targetPath,
          availableEditorIds: remoteEditors,
        }),
      ),
    );
  }
  const uri = /^file:\/\//iu.test(input.targetPath) ? parseFileUrlHref(input.targetPath) : null;
  const decodedTarget = uri ? safeDecodeURIComponent(uri.path) : input.targetPath;
  const parsedPosition = uri
    ? splitFilePathPosition("", uri.hash)
    : input.options?.exactPath
      ? { path: decodedTarget, line: undefined, column: undefined }
      : splitFilePathPosition(decodedTarget);
  const absolutePath = uri ? decodedTarget : parsedPosition.path;
  const effectiveRoot = input.options?.projectRoot ?? input.projectRoot;
  const opened = await openRemoteEditor({
    editor,
    host: input.host.host,
    ...(input.host.username === undefined ? {} : { username: input.host.username }),
    ...(input.host.port === undefined ? {} : { port: input.host.port }),
    absolutePath,
    isFile: input.options?.isFile ?? true,
    ...(parsedPosition.line === undefined ? {} : { line: parsedPosition.line }),
    ...(parsedPosition.column === undefined ? {} : { column: parsedPosition.column }),
    ...(effectiveRoot ? { projectRoot: effectiveRoot } : {}),
  });
  if (!opened) {
    return AsyncResult.failure(
      Cause.fail(
        new RemoteEditorOpenFailedError({
          editor,
          host: formatRemoteOpenHostLabel(input.host),
          targetPath: input.targetPath,
        }),
      ),
    );
  }
  return AsyncResult.success(editor);
}

export function useOpenInPreferredEditor(
  environmentId: EnvironmentId | null,
  availableEditors: readonly EditorId[],
  projectRoot?: string,
) {
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, {
    reportFailure: false,
  });
  type OpenInEditorError = AtomCommandFailure<Awaited<ReturnType<typeof openInEditor>>>;

  return async (
    targetPath: string,
    options?: OpenInPreferredEditorOptions,
  ): Promise<
    AtomCommandResult<
      EditorId,
      | OpenInEditorError
      | PreferredEditorEnvironmentRequiredError
      | PreferredEditorUnavailableError
      | RemoteEditorOpenFailedError
      | EnvironmentAuthorizationError
    >
  > => {
    if (environmentId === null) {
      return AsyncResult.failure(
        Cause.fail(new PreferredEditorEnvironmentRequiredError({ targetPath })),
      );
    }
    const remoteResolution = readRemoteOpenResolution(environmentId);
    if (remoteResolution.isResolved && remoteResolution.state.mode === "remote-unavailable") {
      return AsyncResult.failure(
        Cause.fail(
          new PreferredEditorUnavailableError({
            environmentId,
            targetPath,
            availableEditorIds: [],
          }),
        ),
      );
    }
    if (remoteResolution.isResolved && remoteResolution.state.mode === "remote-links") {
      return openTargetInRemoteEditor({
        environmentId,
        host: remoteResolution.state.host,
        targetPath,
        projectRoot,
        options,
      });
    }
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return AsyncResult.failure(
        Cause.fail(
          new EnvironmentAuthorizationError({
            requiredScope: AuthOrchestrationOperateScope,
            message: m(msg("This connection cannot open an editor on this environment.")),
          }),
        ),
      );
    }
    const editor = resolveAndPersistPreferredEditor(availableEditors);
    if (!editor) {
      return AsyncResult.failure(
        Cause.fail(
          new PreferredEditorUnavailableError({
            environmentId,
            targetPath,
            availableEditorIds: availableEditors,
          }),
        ),
      );
    }
    const uri = /^file:\/\//iu.test(targetPath) ? parseFileUrlHref(targetPath) : null;
    const { line, column } = uri ? splitFilePathPosition("", uri.hash) : {};
    const effectiveRoot = options?.projectRoot ?? projectRoot;
    const result = await openInEditor({
      environmentId,
      input: {
        cwd: uri ? safeDecodeURIComponent(uri.path) : targetPath,
        ...(uri ? { position: { line, column } } : options?.exactPath ? { position: {} } : {}),
        editor,
        ...(effectiveRoot ? { projectRoot: effectiveRoot } : {}),
      },
    });
    return mapAtomCommandResult(result, () => editor);
  };
}
