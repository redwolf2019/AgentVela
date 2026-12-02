import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@t3tools/contracts";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { ChatTranslationSettings } from "~/components/settings/ChatTranslationSettings";
import { SettingsPageContainer } from "~/components/settings/settingsLayout";
import { TextGeneratorWizard } from "~/components/settings/TextGeneratorsSettings";
import { isElectron } from "~/env";
import { useEnvironment, useEnvironmentProviders } from "~/state/environments";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { useEnvironmentScope } from "~/state/session";

export const Route = createFileRoute("/_chat/settings/translation")({
  beforeLoad: () => {
    if (!isElectron) throw redirect({ to: "/settings/general", replace: true });
  },
  component: TranslationSettingsPage,
});

function TranslationSettingsPage() {
  const gt = useGT();
  const id = useAtomValue(localEnvironmentIdAtom);
  const environment = useEnvironment(id);
  const providers = useEnvironmentProviders();
  const editable = useEnvironmentScope(id, AuthProvidersManageScope);
  const [addingOn, setAddingOn] = useState<typeof id>(null);
  const config = environment?.serverConfig;
  return (
    <SettingsPageContainer>
      {!id || !config || environment?.connection.phase !== "connected" ? (
        <p role="status">{gt("Reconnect the local environment to use translation.")}</p>
      ) : !config.chatTranslationAvailable ? (
        <p role="status">{gt("Translation is unavailable on this Desktop.")}</p>
      ) : (
        <>
          <ChatTranslationSettings
            key={id}
            environmentId={id}
            readOnly={!editable}
            addGenerator={() => setAddingOn(id)}
          />
          {editable && addingOn === id && (
            <TextGeneratorWizard
              editing="translation"
              environmentId={id}
              providers={providers.get(id) ?? []}
              onClose={() => setAddingOn(null)}
            />
          )}
        </>
      )}
    </SettingsPageContainer>
  );
}
