import { AGENTVELA_CONNECT_NAME } from "@t3tools/contracts";

import { useSelfHostedRelaySession } from "../../state/relay";
import { RelayAuthForm } from "../cloud/RelayAuthForm";
import { T3ConnectProfilePage } from "../cloud/T3ConnectProfilePage";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsAuthRouteScreen() {
  const session = useSelfHostedRelaySession();

  return (
    <SettingsScreen title={AGENTVELA_CONNECT_NAME}>
      {session.status === "signed_in" ? <T3ConnectProfilePage /> : <RelayAuthForm />}
    </SettingsScreen>
  );
}
