import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  GOOGLE_TRANSLATION_DESTINATION,
  MAX_TRANSLATION_LENGTH,
  chatTranslationDestination,
  textGeneratorForSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LanguagesIcon } from "lucide-react";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";

import googleBadge from "~/assets/powered-by-google-translate.png";
import { cachedTranslation, saveTranslation } from "~/lib/translationCache";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment, translateChatText } from "~/state/server";
import { useEnvironmentSessionId } from "~/state/session";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export const TranslateSelection = createContext<{
  open: (text: string) => void;
  google: boolean;
} | null>(null);
function useTranslationAccess(thread: ScopedThreadRef | null) {
  const id = thread?.environmentId ?? null;
  const allowed = useAtomValue(translateChatText.permissionAtom(id));
  const sessionId = useEnvironmentSessionId(id);
  const settings = useAtomValue(serverEnvironment.configValueAtom(id), (config) =>
    config?.chatTranslationAvailable ? config.settings : null,
  );
  const translation = settings?.chatTranslation;
  const destination =
    translation && settings
      ? chatTranslationDestination(
          translation,
          translation.selection &&
            textGeneratorForSelection(settings, translation.selection.instanceId),
        )
      : null;
  const scope = JSON.stringify([
    thread,
    sessionId,
    destination,
    translation?.prompt,
    translation?.targetLanguage,
  ]);
  return {
    available: Boolean(thread && allowed && sessionId && translation),
    translation,
    scope,
    destination,
  };
}

export function ChatTranslation({
  thread,
  children,
}: {
  thread: ScopedThreadRef | null;
  children: ReactNode;
}) {
  const { available, translation, scope, destination } = useTranslationAccess(thread);
  const [opened, setOpened] = useState<{ source: string; scope: string } | null>(null);
  if (opened && (!available || opened.scope !== scope)) setOpened(null);
  const open = (source: string) => setOpened({ source, scope });
  return (
    <TranslateSelection
      value={available ? { open, google: translation?.useGoogleCloud === true } : null}
    >
      {children}
      {opened && opened.scope === scope && thread && translation && available && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setOpened(null);
          }}
        >
          <TranslationPopup
            key={opened.source}
            scope={scope}
            thread={thread}
            source={opened.source}
            defaultLanguage={translation.targetLanguage}
            destination={destination}
            google={translation.useGoogleCloud}
          />
        </Dialog>
      )}
    </TranslateSelection>
  );
}

export function TranslateMessageButton({ text }: { text: string }) {
  const translate = use(TranslateSelection);
  const gt = useGT();
  if (!translate || !text.trim()) return null;
  const label = translate.google
    ? gt("Translate entire reply with Google")
    : gt("Translate entire reply");
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-label={label}
          onClick={() => translate.open(text)}
        />
      }
    >
      <LanguagesIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

type PopupProps = {
  scope: string;
  thread: ScopedThreadRef;
  source: string;
  defaultLanguage: string;
  destination: string | null;
  google: boolean;
};

function TranslationPopup({
  scope,
  thread,
  source,
  defaultLanguage,
  destination,
  google,
}: PopupProps) {
  const gt = useGT();
  const [target, setTarget] = useState(defaultLanguage);
  return (
    <DialogPopup className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>{gt("Chat translation")}</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        {!destination ? (
          <p>
            {google
              ? gt("Set the Google Cloud API key in chat translation settings.")
              : gt("Choose a translation model in Settings → Providers.")}{" "}
            <Link
              className="underline"
              to="/settings/providers"
              search={{ environmentId: thread.environmentId }}
              hash="chat-translation"
            >
              {gt("Open settings")}
            </Link>
          </p>
        ) : source.length > MAX_TRANSLATION_LENGTH ? (
          <p role="alert">{gt("Select a shorter passage to translate.")}</p>
        ) : (
          <>
            <TargetLanguageField target={target} onChange={setTarget} google={google} />
            <TranslationResult
              key={target}
              scope={scope}
              source={source}
              target={target}
              destination={destination}
              environmentId={thread.environmentId}
            />
          </>
        )}
      </DialogPanel>
    </DialogPopup>
  );
}

function TargetLanguageField({
  google,
  target,
  onChange,
}: {
  target: string;
  google: boolean;
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  const [language, setLanguage] = useState(target);
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (language.trim()) onChange(language.trim());
      }}
    >
      <Label className="flex-1">
        {gt("Target language")}
        <Input
          value={language}
          maxLength={80}
          onChange={(event) => setLanguage(event.target.value)}
        />
      </Label>
      {language.trim() !== target && (
        <Button type="submit" size="sm" disabled={!language.trim()}>
          {google ? gt("Translate with Google") : gt("Translate")}
        </Button>
      )}
    </form>
  );
}

type ResultProps = {
  scope: string;
  source: string;
  target: string;
  environmentId: ScopedThreadRef["environmentId"];
  destination: string;
};

function useTranslation({ scope, source, target, environmentId, destination }: ResultProps) {
  const registry = use(RegistryContext);
  const key = JSON.stringify([scope, source, target]);
  const [text, setText] = useState(() => cachedTranslation(key));
  const [pending, setPending] = useState(!text);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  async function translate() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    const result = await runAtomCommand(
      registry,
      translateChatText,
      {
        environmentId,
        input: { text: source, targetLanguage: target, destination },
      },
      { signal: controller.signal, reportFailure: false },
    );
    if (controller.signal.aborted) return;
    if (result._tag === "Success") {
      saveTranslation(key, result.value);
      setText(result.value);
    } else setError(formatEnvironmentQueryError(result.cause));
    setPending(false);
  }
  const load = useEffectEvent(() => {
    if (!text) void translate();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the translation RPC for this keyed popup and cancels it on dismissal
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) load();
    });
    return () => {
      active = false;
      request.current?.abort();
    };
  }, []);
  return { text, error, pending, translate };
}

function TranslationResult(props: ResultProps) {
  const gt = useGT();
  const { text, error, pending, translate } = useTranslation(props);
  return (
    <>
      {text && (
        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed" dir="auto">
          {text}
        </div>
      )}
      {text && props.destination === GOOGLE_TRANSLATION_DESTINATION && (
        <a
          href="https://translate.google.com/"
          target="_blank"
          rel="noreferrer"
          className="inline-block rounded bg-white p-1"
        >
          <img
            src={googleBadge}
            alt={gt("Powered by Google Translate")}
            height={16}
            className="h-4 w-auto"
          />
        </a>
      )}
      {pending && <p role="status">{gt("Translating…")}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button size="sm" variant="outline" disabled={pending} onClick={() => void translate()}>
        {props.destination === GOOGLE_TRANSLATION_DESTINATION
          ? gt("Retranslate with Google")
          : gt("Retranslate")}
      </Button>
    </>
  );
}
