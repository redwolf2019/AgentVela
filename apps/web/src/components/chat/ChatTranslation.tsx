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

import { isElectron } from "~/env";
import {
  translationSessionAtom,
  translateChatText,
  type TranslationRoute,
} from "~/state/chatTranslation";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import googleBadge from "~/assets/powered-by-google-translate.png";
import { cachedTranslation, saveTranslation } from "~/lib/translationCache";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { HiddenThreadContext } from "./backgroundThread";

export const TranslateSelection = createContext<{
  open: (text: string) => void;
  google: boolean;
} | null>(null);
function useTranslationAccess(thread: ScopedThreadRef | null) {
  const hidden = use(HiddenThreadContext);
  const source = thread?.environmentId ?? null;
  const host = useAtomValue(localEnvironmentIdAtom);
  const sourceSession = useAtomValue(translationSessionAtom(source));
  const hostSession = useAtomValue(translationSessionAtom(host));
  const settings = useAtomValue(
    serverEnvironment.configValueAtom(host),
    (config) => config?.settings,
  );
  const route =
    host && hostSession && source && sourceSession
      ? { host, hostSession, source, sourceSession }
      : null;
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
    sourceSession,
    route,
    destination,
    translation?.prompt,
    translation?.targetLanguage,
  ]);
  return {
    available: !hidden && sourceSession !== null,
    route,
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
  return isElectron ? (
    <DesktopChatTranslation thread={thread}>{children}</DesktopChatTranslation>
  ) : (
    children
  );
}

function DesktopChatTranslation({
  thread,
  children,
}: {
  thread: ScopedThreadRef | null;
  children: ReactNode;
}) {
  const { route, available, translation, scope, destination } = useTranslationAccess(thread);
  const [opened, setOpened] = useState<{ source: string; scope: string } | null>(null);
  if (opened && (!available || opened.scope !== scope)) setOpened(null);
  const open = (source: string) => setOpened({ source, scope });
  return (
    <TranslateSelection
      value={available ? { open, google: translation?.useGoogleCloud === true } : null}
    >
      {children}
      {opened && opened.scope === scope && available && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setOpened(null);
          }}
        >
          <TranslationPopup
            key={opened.source}
            scope={scope}
            route={route}
            source={opened.source}
            defaultLanguage={translation?.targetLanguage ?? ""}
            destination={destination}
            google={translation?.useGoogleCloud === true}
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
  route: TranslationRoute | null;
  source: string;
  defaultLanguage: string;
  destination: string | null;
  google: boolean;
};

function TranslationPopup({
  scope,
  route,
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
        {!route ? (
          <p role="alert">
            {gt("Translation is unavailable on this Desktop.")}{" "}
            <Link className="underline" to="/settings/translation">
              {gt("Open settings")}
            </Link>
          </p>
        ) : !destination ? (
          <p>
            {google
              ? gt("Set the Google Cloud API key in chat translation settings.")
              : gt("Choose a model in Settings → Translation.")}{" "}
            <Link className="underline" to="/settings/translation">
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
              route={route}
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
  route: TranslationRoute;
  destination: string;
};

function createProgressFlusher(signal: AbortSignal, flush: (text: string) => void) {
  let frame = 0;
  let latest: string | null = null;
  let emitted = false;
  const cancel = () => {
    signal.removeEventListener("abort", cancel);
    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    latest = null;
  };
  signal.addEventListener("abort", cancel, { once: true });
  return {
    push: (partial: string) => {
      if (signal.aborted) return;
      if (!emitted) {
        emitted = true;
        flush(partial);
        return;
      }
      latest = partial;
      if (!frame) {
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          if (!signal.aborted && latest !== null) {
            const next = latest;
            latest = null;
            flush(next);
          }
        });
      }
    },
    cancel,
  };
}

function useTranslation({ scope, source, target, route, destination }: ResultProps) {
  const registry = use(RegistryContext);
  const key = JSON.stringify([scope, source, target]);
  const [text, setText] = useState(() => cachedTranslation(key));
  const [streaming, setStreaming] = useState<string | null>(null);
  const [pending, setPending] = useState(!text);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  async function translate() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const progress = createProgressFlusher(controller.signal, setStreaming);
    setStreaming(null);
    setPending(true);
    setError("");
    const result = await runAtomCommand(
      registry,
      translateChatText,
      {
        environmentId: route.host,
        input: {
          text: source,
          targetLanguage: target,
          destination,
          route,
          onProgress: progress.push,
        },
      },
      { signal: controller.signal, reportFailure: false },
    );
    progress.cancel();
    if (controller.signal.aborted) return;
    setStreaming(null);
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
  return { text: streaming ?? text, error, pending, translate };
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
