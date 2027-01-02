import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { findRevertCheckpoint } from "@t3tools/client-runtime/state/thread-checkpoints";
import {
  AuthOrchestrationOperateScope,
  chatTranslationDestination,
  MAX_TRANSLATION_LENGTH,
  textGeneratorForSelection,
  type AssistantCitation,
  type EnvironmentId,
  type MessageId,
  type RunId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, ScrollView, View, type ColorValue } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Sheet } from "../../components/ui/Sheet";
import { translateChatText } from "../../state/chat-translation";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadOutline } from "../../state/use-thread-detail";
import { CopyTextButton } from "./CopyTextButton";
import { buildOpeningAssistantCitation } from "./threadMessageActions.logic";

export { buildOpeningAssistantCitation } from "./threadMessageActions.logic";

export function AssistantReplyButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly text: string;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly onCiteAssistantText?: ((citation: AssistantCitation) => boolean | void) | undefined;
}) {
  const gt = useGT();
  if (!props.onCiteAssistantText || !props.text.trim()) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Reply to this response")}
      onPress={() => {
        const citation = buildOpeningAssistantCitation({
          environmentId: props.environmentId,
          threadId: props.threadId,
          messageId: props.messageId,
          text: props.text,
        });
        if (!citation) return;
        void Haptics.selectionAsync();
        props.onCiteAssistantText?.(citation);
      }}
      className="h-7 w-7 items-center justify-center"
      style={
        Platform.OS === "android"
          ? { width: props.buttonSize, height: props.buttonSize }
          : undefined
      }
    >
      <SymbolView
        name="arrow.turn.left.up"
        size={props.iconSize}
        tintColor={props.iconColor}
        type="monochrome"
      />
    </Pressable>
  );
}

export function AssistantTranslateButton(props: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const canTranslate = useAtomValue(translateChatText.permissionAtom(props.environmentId));
  const runTranslate = useAtomCommand(translateChatText, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [translated, setTranslated] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const translationSettings = settings?.chatTranslation;
  const destination =
    translationSettings && settings && config?.chatTranslationAvailable
      ? chatTranslationDestination(
          translationSettings,
          translationSettings.selection &&
            textGeneratorForSelection(settings, translationSettings.selection.instanceId),
        )
      : null;

  if (!canTranslate || !destination || !props.text.trim()) return null;

  const targetLanguage = translationSettings?.targetLanguage?.trim() || "简体中文";
  const execute = async () => {
    if (pending) return;
    if (props.text.length > MAX_TRANSLATION_LENGTH) {
      setError(gt("Select a shorter passage to translate."));
      return;
    }
    setError(null);
    setTranslated("");
    setPending(true);
    const result = await runTranslate({
      environmentId: props.environmentId,
      input: {
        destination,
        text: props.text,
        targetLanguage,
        onProgress: (partial) => setTranslated(partial),
      },
    }).finally(() => setPending(false));
    if (result._tag === "Success") {
      setTranslated(result.value);
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(errorDisplayMessage(failure, m) ?? String(failure));
    }
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Translate message")}
        onPress={() => {
          void Haptics.selectionAsync();
          setOpen(true);
          if (!translated && !pending) void execute();
        }}
        className="h-7 w-7 items-center justify-center"
        style={
          Platform.OS === "android"
            ? { width: props.buttonSize, height: props.buttonSize }
            : undefined
        }
      >
        <SymbolView
          name="textformat"
          size={props.iconSize}
          tintColor={props.iconColor}
          type="monochrome"
        />
      </Pressable>
      {open ? (
        <Sheet title={gt("Translation")} onClose={() => setOpen(false)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 20, gap: 16 }}
          >
            {pending && !translated ? (
              <View className="flex-row items-center gap-2 py-4">
                <AppActivityIndicator size="small" />
                <Text className="text-sm text-foreground-muted">{gt("Translating…")}</Text>
              </View>
            ) : null}
            {error ? <Text className="text-sm text-danger-foreground">{error}</Text> : null}
            {translated ? (
              <Text selectable className="text-sm leading-relaxed text-foreground">
                {translated}
              </Text>
            ) : null}
            <View className="flex-row items-center gap-2">
              <Button
                label={gt("Retranslate")}
                tone="secondary"
                disabled={pending}
                onPress={() => void execute()}
              />
              {translated ? (
                <CopyTextButton
                  accessibilityLabel={gt("Copy translation")}
                  text={translated}
                  tintColor={props.iconColor}
                />
              ) : null}
            </View>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}

export function RevertUserMessageButton(props: {
  readonly detailRef: ScopedThreadRef | null;
  readonly runId: RunId | null;
  readonly messageText: string;
  readonly iconColor: ColorValue;
  readonly disabled?: boolean;
  readonly onRestoreDraft?: ((text: string) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const outline = useThreadOutline(props.detailRef);
  const canRevert = useEnvironmentScope(
    props.detailRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const revertCheckpoint = useAtomCommand(threadEnvironment.revertCheckpoint, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  if (!canRevert || props.detailRef === null || props.runId === null || outline === null) {
    return null;
  }
  const runIndex = outline.projection.runs.findIndex((candidate) => candidate.id === props.runId);
  if (runIndex < 0) return null;
  const previousRun = runIndex > 0 ? outline.projection.runs[runIndex - 1] : undefined;
  const turnCount = previousRun ? previousRun.ordinal : 0;
  const checkpoint = findRevertCheckpoint(outline.projection, turnCount);
  if (!checkpoint || checkpoint.status === "stale") return null;

  const detailRef = props.detailRef;
  const runRevert = async (restoreFiles: boolean) => {
    setBusy(true);
    const result = await revertCheckpoint({
      environmentId: detailRef.environmentId,
      input: {
        threadId: detailRef.threadId,
        turnCount,
        checkpointId: checkpoint.id,
        scopeId: checkpoint.scopeId,
        restoreFiles,
      },
    }).finally(() => setBusy(false));
    if (result._tag === "Success") {
      if (props.messageText.trim()) props.onRestoreDraft?.(props.messageText);
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(gt("Could not revert"), errorDisplayMessage(failure, m) ?? String(failure));
    }
  };

  const canRestoreFiles = !checkpoint.conversationOnly && checkpoint.status === "ready";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Revert to this message")}
      hitSlop={8}
      disabled={props.disabled || busy}
      onPress={() => {
        void Haptics.selectionAsync();
        Dialog.alert(
          gt("Revert conversation?"),
          gt("Rewind this thread back to before this message."),
          [
            { text: gt("Cancel"), style: "cancel" },
            {
              text: gt("Conversation only"),
              onPress: () => void runRevert(false),
            },
            ...(canRestoreFiles
              ? [
                  {
                    text: gt("Conversation and files"),
                    style: "destructive" as const,
                    onPress: () => void runRevert(true),
                  },
                ]
              : []),
          ],
        );
      }}
      className="size-7 items-center justify-center disabled:opacity-40"
    >
      {busy ? (
        <AppActivityIndicator size="small" />
      ) : (
        <SymbolView
          name="arrow.uturn.backward"
          size={13}
          tintColor={props.iconColor}
          type="monochrome"
        />
      )}
    </Pressable>
  );
}
