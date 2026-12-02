import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { FocusEvent } from "react";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { useTextGenerationTargets } from "~/textGenerators";
import { getTextGenerationModelOptionsByInstance } from "~/modelSelection";
import { serverEnvironment } from "~/state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { GoogleTranslationSettings } from "./GoogleTranslationSettings";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsSection, SettingsRow, SETTINGS_PICKER_TRIGGER_CLASSNAME } from "./settingsLayout";

type Props = { environmentId: EnvironmentId; readOnly: boolean; addGenerator: () => void };

export function ChatTranslationSettings(props: Props) {
  const setting = useSearchableSetting();
  const available = useAtomValue(
    serverEnvironment.configValueAtom(props.environmentId),
    (config) => config?.chatTranslationAvailable === true,
  );
  const googleAvailable = useAtomValue(
    serverEnvironment.configValueAtom(props.environmentId),
    (config) => config?.googleCloudTranslationAvailable === true,
  );
  const google = useEnvironmentSettings(
    props.environmentId,
    (settings) => settings.chatTranslation.useGoogleCloud,
  );
  if (!available) return null;
  return (
    <SettingsSection {...setting("chat-translation")}>
      {googleAvailable && <GoogleTranslationSettings {...props} />}
      {!google && <TranslationModelRow {...props} />}
      <TranslationField {...props} name="targetLanguage" />
      {!google && <TranslationField {...props} name="prompt" />}
    </SettingsSection>
  );
}

function TranslationField({
  environmentId,
  readOnly,
  name,
}: Pick<Props, "environmentId" | "readOnly"> & { name: "targetLanguage" | "prompt" }) {
  const gt = useGT();
  const value = useEnvironmentSettings(environmentId, (settings) => settings.chatTranslation[name]);
  const update = useUpdateEnvironmentSettings(environmentId);
  const title = name === "prompt" ? gt("Translation prompt") : gt("Default target language");
  const onBlur = (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const field = event.currentTarget;
    const next = field.value.trim() || value;
    field.value = next;
    if (next !== value)
      update(
        { chatTranslation: { [name]: next } },
        {
          onFailed: () => {
            if (field.value === next) field.value = value;
          },
        },
      );
  };
  const control = { defaultValue: value, disabled: readOnly, "aria-label": title, onBlur };
  return name === "prompt" ? (
    <SettingsRow
      title={title}
      description={gt("Use {variable} for the target language.", { variable: "{targetLanguage}" })}
    >
      <Textarea key={value} {...control} rows={4} maxLength={4000} />
    </SettingsRow>
  ) : (
    <SettingsRow title={title} control={<Input key={value} {...control} maxLength={80} />} />
  );
}

function TranslationModelRow({ environmentId, readOnly, addGenerator }: Props) {
  const gt = useGT();
  const selection = useEnvironmentSettings(
    environmentId,
    (settings) => settings.chatTranslation.selection,
  );
  const update = useUpdateEnvironmentSettings(environmentId);
  const controls = (
    <>
      <TranslationModelPicker environmentId={environmentId} readOnly={readOnly} />
      {selection && (
        <Button
          size="xs"
          variant="ghost"
          disabled={readOnly}
          onClick={() => update({ chatTranslation: { selection: null } })}
        >
          {gt("Clear")}
        </Button>
      )}
      {!readOnly && (
        <Button size="xs" variant="outline" onClick={addGenerator}>
          {gt("Connect translation API")}
        </Button>
      )}
    </>
  );
  return <SettingsRow title={gt("Translation model")} control={controls} />;
}

function TranslationModelPicker({
  environmentId,
  readOnly,
}: Pick<Props, "environmentId" | "readOnly">) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const update = useUpdateEnvironmentSettings(environmentId);
  const { selection } = settings.chatTranslation;
  const targets = useTextGenerationTargets({
    environmentId,
    settings,
    providers: [],
    projectId: null,
    selections: [selection],
  });
  const active = selection?.instanceId ?? targets.entries[0]?.instanceId;
  if (!active || targets.entries.length === 0) return null;
  return (
    <ProviderModelPicker
      environmentId={environmentId}
      activeInstanceId={active}
      model={selection?.model ?? ""}
      {...(!selection ? { triggerLabel: gt("Choose model") } : {})}
      lockedProvider={null}
      instanceEntries={targets.entries}
      disabled={readOnly}
      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
      modelOptionsByInstance={getTextGenerationModelOptionsByInstance(
        settings,
        targets.providers,
        active,
        selection?.model,
      )}
      onInstanceModelChange={(instanceId, model) =>
        update({ chatTranslation: { selection: { instanceId, model } } })
      }
    />
  );
}
