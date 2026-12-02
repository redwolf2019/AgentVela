import {
  isSecretReference,
  type EnvironmentId,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { SettingsRow } from "./settingsLayout";

export function GoogleTranslationSettings({
  environmentId,
  readOnly,
}: {
  environmentId: EnvironmentId;
  readOnly: boolean;
}) {
  const gt = useGT();
  const { useGoogleCloud, googleApiKey } = useEnvironmentSettings(
    environmentId,
    (settings) => settings.chatTranslation,
  );
  const update = useUpdateEnvironmentSettings(environmentId);
  const label = "Google Translate";
  return (
    <>
      <SettingsRow
        title={label}
        control={
          <Switch
            aria-label={label}
            checked={useGoogleCloud}
            disabled={readOnly}
            onCheckedChange={(enabled) => update({ chatTranslation: { useGoogleCloud: enabled } })}
          />
        }
      />
      {useGoogleCloud && (
        <SettingsRow
          title={gt("Google Cloud API key")}
          description={gt(
            "Enable the Cloud Translation API in your Google Cloud project. Use a target language code such as en, zh-CN, or ja.",
          )}
          control={
            readOnly ? (
              googleApiKey ? (
                gt("Configured")
              ) : (
                gt("Not set")
              )
            ) : (
              <GoogleKeyInput environmentId={environmentId} apiKey={googleApiKey} />
            )
          }
        />
      )}
    </>
  );
}

function GoogleKeyInput({
  environmentId,
  apiKey,
}: {
  environmentId: EnvironmentId;
  apiKey: SettingsSecretValue;
}) {
  const gt = useGT();
  const update = useUpdateEnvironmentSettings(environmentId);
  const sources = useSecretSources(environmentId);
  const save = (key: SettingsSecretValue) => update({ chatTranslation: { googleApiKey: key } });
  return (
    <>
      <SecretSourceInput
        aria-label={gt("Google Cloud API key")}
        environmentId={environmentId}
        sources={sources}
        configured={Boolean(apiKey)}
        value={isSecretReference(apiKey) ? apiKey : ""}
        onCommit={save}
        onSecretChange={(secret) => save(secret ?? "")}
      />
      {apiKey && (
        <Button size="xs" variant="ghost" onClick={() => save("")}>
          {gt("Clear")}
        </Button>
      )}
    </>
  );
}
