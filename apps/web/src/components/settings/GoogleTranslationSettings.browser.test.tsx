import { DEFAULT_SERVER_SETTINGS, EnvironmentId, type ServerSettings } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { GoogleTranslationSettings } from "./GoogleTranslationSettings";

const save = vi.hoisted(() => vi.fn());
vi.mock("~/hooks/useSettings", async (original) => ({
  ...(await original<typeof import("~/hooks/useSettings")>()),
  useEnvironmentSettings: (_id: EnvironmentId, select: (settings: ServerSettings) => unknown) =>
    select({
      ...DEFAULT_SERVER_SETTINGS,
      chatTranslation: {
        ...DEFAULT_SERVER_SETTINGS.chatTranslation,
        googleApiKey: "••••••",
        useGoogleCloud: true,
      },
    }),
  useUpdateEnvironmentSettings: () => save,
}));

it("saves a replacement key on commit, clears the stored key, and keeps read-only clients from editing", async () => {
  save.mockReset();
  const environmentId = EnvironmentId.make("google");
  await using screen = await render(
    <GoogleTranslationSettings environmentId={environmentId} readOnly={false} />,
  );
  const input = screen.getByLabelText("Google Cloud API key", { exact: true });
  await expect.element(input).toHaveValue("");
  await expect.element(input).toHaveAttribute("type", "password");
  await userEvent.type(input, "fixture-key");
  expect(save).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  expect(save).toHaveBeenLastCalledWith({ chatTranslation: { googleApiKey: "fixture-key" } });
  await expect.element(input).toHaveValue("");
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(save).toHaveBeenLastCalledWith({ chatTranslation: { googleApiKey: "" } });
  await userEvent.click(screen.getByRole("switch", { name: "Google Translate" }));
  expect(save).toHaveBeenLastCalledWith({ chatTranslation: { useGoogleCloud: false } });
  await screen.rerender(<GoogleTranslationSettings environmentId={environmentId} readOnly />);
  await expect.element(screen.getByRole("switch", { name: "Google Translate" })).toBeDisabled();
  await expect.element(input).not.toBeInTheDocument();
});
