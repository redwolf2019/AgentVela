import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  collapsedPlanPreviewMarkdown,
  proposedPlanTitle,
  stripDisplayedPlanMarkdown,
} from "@t3tools/shared/proposedPlanText";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { Share, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { CopyTextButton } from "./CopyTextButton";

export function ProposedPlanCard(props: {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string | null | undefined;
  readonly markdown: string;
  readonly renderMarkdown: (text: string) => ReactNode;
}) {
  const gt = useGT();
  const canWrite = useAtomValue(projectEnvironment.writeFile.permissionAtom(props.environmentId));
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [lastPath, setLastPath] = useState("plan.md");
  const contents = `${props.markdown.trimEnd()}\n`;
  const title = proposedPlanTitle(props.markdown) ?? gt("Proposed plan");
  const canCollapse =
    props.markdown.length > 900 || props.markdown.split(/\r\n?|\n/, 21).length > 20;
  const isCollapsed = canCollapse && !expanded;
  const displayedMarkdown = isCollapsed
    ? (collapsedPlanPreviewMarkdown(props.markdown, 10) ?? gt("Plan preview unavailable."))
    : stripDisplayedPlanMarkdown(props.markdown);

  const save = async (path: string) => {
    const relativePath = path.trim();
    if (!canWrite || !props.workspaceRoot || inFlight.current) return;
    if (!relativePath) {
      Dialog.alert(gt("Enter a workspace path"));
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setLastPath(relativePath);
    const result = await writeFile({
      environmentId: props.environmentId,
      input: { cwd: props.workspaceRoot, relativePath, contents },
    }).finally(() => {
      inFlight.current = false;
      setSaving(false);
    });
    if (result._tag === "Success") {
      Dialog.alert(gt("Plan saved to workspace"), result.value.relativePath);
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(gt("Could not save plan"), errorDisplayMessage(error, m) ?? String(error));
    }
  };

  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="flex-row items-center gap-2">
        <View className="shrink-0 rounded-full bg-subtle px-2 py-0.5">
          <Text className="font-t3-medium text-2xs text-foreground-secondary">
            {gt("Plan", { $context: "badge, noun" })}
          </Text>
        </View>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          className="min-w-0 flex-1 font-t3-bold text-base text-foreground"
        >
          {title}
        </Text>
        <CopyTextButton accessibilityLabel={gt("Copy plan")} text={contents} />
      </View>
      {props.renderMarkdown(displayedMarkdown)}
      {canCollapse ? (
        <View className="items-center">
          <Button
            label={expanded ? gt("Show less") : gt("Show full plan")}
            size="compact"
            tone="secondary"
            onPress={() => {
              void Haptics.selectionAsync();
              setExpanded((value) => !value);
            }}
          />
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <Button
          label={saving ? gt("Saving...") : gt("Save to workspace")}
          tone="secondary"
          disabled={!canWrite || !props.workspaceRoot || saving}
          onPress={() =>
            Dialog.prompt({
              title: gt("Save plan to workspace"),
              message: gt(
                "Enter a path relative to the thread's workspace. A file already at that path is replaced.",
              ),
              initialValue: lastPath,
              confirmText: gt("Save", { $context: "verb, confirm button" }),
              onConfirm: (path) => void save(path),
            })
          }
        />
        <Button
          label={gt("Share")}
          tone="secondary"
          icon="square.and.arrow.up"
          onPress={() => {
            void Haptics.selectionAsync();
            Share.share({ message: contents, title }).catch((cause: unknown) =>
              console.error("Failed to share plan.", cause),
            );
          }}
        />
      </View>
    </View>
  );
}
