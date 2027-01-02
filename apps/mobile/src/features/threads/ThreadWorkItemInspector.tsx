import { useNavigation } from "@react-navigation/native";
import { groupFileSearchResults } from "@t3tools/client-runtime/work-log/item-detail";
import type { EnvironmentId, OrchestrationV2TurnItem, ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { Pressable, Text as RNText, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import {
  formatFileChangeLine,
  formatWorkspaceRelativePath,
  hasStructuredWorkItemInspector,
  keyedItems,
  parseInlineThoughtTokens,
  safeExternalWebUrl,
} from "./threadWorkItemInspector.logic";

export { hasStructuredWorkItemInspector };

export function InlineThoughtText(props: {
  readonly text: string;
  readonly numberOfLines?: number;
  readonly className?: string;
}) {
  const tokens = parseInlineThoughtTokens(props.text);
  return (
    <Text
      selectable={false}
      numberOfLines={props.numberOfLines}
      ellipsizeMode="tail"
      className={props.className ?? "min-w-0 flex-1 text-sm text-foreground-muted"}
    >
      {tokens.map((token) => {
        if (token.kind === "bold") {
          return (
            <RNText key={token.key} style={{ fontWeight: "600" }}>
              {token.text}
            </RNText>
          );
        }
        if (token.kind === "italic") {
          return (
            <RNText key={token.key} style={{ fontStyle: "italic" }}>
              {token.text}
            </RNText>
          );
        }
        if (token.kind === "code") {
          return (
            <RNText key={token.key} style={{ fontFamily: "monospace" }}>
              {token.text}
            </RNText>
          );
        }
        return token.text;
      })}
    </Text>
  );
}

function FileChangeInspector(props: {
  readonly item: Extract<OrchestrationV2TurnItem, { readonly type: "file_change" }>;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const formatCount = new Intl.NumberFormat(locale).format;
  const { item } = props;

  return (
    <View className="gap-1.5 py-0.5">
      <View className="flex-row flex-wrap items-center gap-2">
        <Text selectable className="font-mono text-2xs text-foreground-muted">
          {formatWorkspaceRelativePath(item.fileName, props.workspaceRoot)}
        </Text>
        {item.additions !== undefined || item.deletions !== undefined ? (
          <View
            accessible
            accessibilityLabel={gt("{additions} additions, {deletions} deletions", {
              additions: item.additions ?? 0,
              deletions: item.deletions ?? 0,
            })}
            className="flex-row items-center gap-1"
          >
            <Text className="font-mono text-2xs text-adaptive-emerald-600-400">
              +{formatCount(item.additions ?? 0)}
            </Text>
            <Text className="font-mono text-2xs text-adaptive-rose-600-400">
              -{formatCount(item.deletions ?? 0)}
            </Text>
          </View>
        ) : null}
        <Button
          label={gt("Open diff")}
          size="compact"
          tone="secondary"
          icon="file.diff"
          onPress={() =>
            navigation.navigate("ThreadReview", {
              environmentId: props.environmentId,
              threadId: props.threadId,
            })
          }
        />
      </View>
      {item.status === "failed" && item.diffStr?.trim() ? (
        <Text selectable className="font-mono text-2xs leading-normal text-foreground-muted">
          {item.diffStr}
        </Text>
      ) : null}
      {item.changes !== undefined && item.changes.length > 0 ? (
        <View className="gap-0.5">
          {keyedItems(item.changes, (change) => `${change.operation}:${change.path}`).map(
            ({ key, item: change }) => (
              <Text
                key={key}
                selectable
                className="font-mono text-2xs leading-normal text-foreground-muted"
              >
                {formatFileChangeLine(change, props.workspaceRoot)}
              </Text>
            ),
          )}
        </View>
      ) : null}
    </View>
  );
}

function FileSearchInspector(props: {
  readonly item: Extract<OrchestrationV2TurnItem, { readonly type: "file_search" }>;
  readonly workspaceRoot: string | null | undefined;
}) {
  const { item } = props;
  const pattern = item.pattern?.trim();
  const showPattern = Boolean(pattern && item.title && !item.title.includes(pattern));
  const groups = item.results?.length ? groupFileSearchResults(item.results) : [];

  return (
    <View className="gap-1.5 py-0.5">
      {showPattern ? (
        <Text selectable className="font-mono text-2xs text-foreground">
          {pattern}
        </Text>
      ) : null}
      {groups.map((group) => (
        <View key={group.fileName} className="gap-0.5">
          <Text selectable className="font-mono text-2xs font-t3-medium text-foreground">
            {formatWorkspaceRelativePath(group.fileName, props.workspaceRoot)}
          </Text>
          {keyedItems(
            group.results,
            (result) =>
              `${group.fileName}:${result.line ?? ""}:${result.column ?? ""}:${result.preview ?? ""}`,
          ).map(({ key, item: result }) => {
            const preview = result.preview?.trim() ?? "";
            const position =
              result.line === undefined
                ? null
                : `${result.line}${result.column === undefined ? "" : `:${result.column}`}`;
            if (!position && !preview) return null;
            return (
              <Text
                key={key}
                selectable
                className="pl-2 font-mono text-2xs leading-normal text-foreground-muted"
              >
                {position ? `${position}: ` : ""}
                {preview}
              </Text>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function WebSearchInspector(props: {
  readonly item: Extract<OrchestrationV2TurnItem, { readonly type: "web_search" }>;
}) {
  const gt = useGT();
  const { item } = props;

  return (
    <View className="gap-2 py-0.5">
      {item.patterns?.length ? (
        <Text selectable className="font-mono text-2xs text-foreground">
          {item.patterns.join("\n")}
        </Text>
      ) : null}
      {item.results?.length ? (
        <View className="gap-2">
          {keyedItems(
            item.results,
            (result) => result.url ?? result.title ?? result.snippet ?? "result",
          ).map(({ key, item: result }) => {
            const href = safeExternalWebUrl(result.url);
            const title = result.title?.trim() || result.url || gt("Search result");
            return (
              <View key={key} className="gap-0.5">
                {href ? (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={title}
                    onPress={() => void tryOpenExternalUrl(href, "external-link")}
                    className="flex-row items-center gap-1 active:opacity-70"
                  >
                    <Text className="min-w-0 shrink font-t3-medium text-xs text-primary underline">
                      {title}
                    </Text>
                    <SymbolView
                      name="safari"
                      size={11}
                      tintColorClassName="accent-primary"
                      type="monochrome"
                    />
                  </Pressable>
                ) : (
                  <Text className="font-t3-medium text-xs text-foreground">{title}</Text>
                )}
                {result.snippet?.trim() ? (
                  <Text selectable className="text-xs leading-relaxed text-foreground-muted">
                    {result.snippet.trim()}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : item.patterns?.length ? null : (
        <Text className="text-xs text-foreground-muted">
          <T>No output.</T>
        </Text>
      )}
    </View>
  );
}

export function ThreadWorkItemInspector(props: {
  readonly item: OrchestrationV2TurnItem;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
}) {
  if (props.item.type === "file_change") {
    return (
      <FileChangeInspector
        item={props.item}
        environmentId={props.environmentId}
        threadId={props.threadId}
        workspaceRoot={props.workspaceRoot}
      />
    );
  }
  if (props.item.type === "file_search") {
    return <FileSearchInspector item={props.item} workspaceRoot={props.workspaceRoot} />;
  }
  if (props.item.type === "web_search") {
    return <WebSearchInspector item={props.item} />;
  }
  return null;
}
