import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ToolboxButton } from "./ToolboxButton";
import { ToolboxPanel } from "./ToolboxPanel";
import { useToolbox } from "./toolboxStore";

it("retains drafts across closes and discards passwords when leaving the tool", async () => {
  useToolbox.setState(useToolbox.getInitialState());
  await using screen = await render(
    <>
      <ToolboxButton />
      <ToolboxPanel overlay={false} />
    </>,
  );
  const toggle = screen.getByRole("button", { name: "Tools", exact: true });
  const choose = (name: string) => screen.getByRole("button", { name, exact: true }).click();
  await toggle.click();
  await screen.getByRole("textbox", { name: "Input" }).fill("工具");
  await screen.getByRole("button", { name: "Encode" }).click();
  await expect.element(screen.getByText("5bel5YW3")).toBeVisible();
  await screen.getByRole("button", { name: "Close tools" }).click();
  await toggle.click();
  await expect.element(screen.getByRole("textbox", { name: "Input" })).toHaveValue("工具");
  await choose("Password generator");
  const generate = screen.getByRole("button", { name: "Generate password" });
  await generate.click();
  using copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await screen.getByRole("button", { name: "Copy", exact: true }).click();
  await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(copy).toHaveBeenCalledTimes(1);
  await generate.click();
  await expect.element(screen.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
  await choose("UUID v7");
  await screen.getByRole("button", { name: "Generate UUID v7" }).click();
  await vi.waitFor(() =>
    expect(screen.container.querySelector("pre")?.textContent).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    ),
  );
  await choose("Password generator");
  await expect
    .element(screen.getByRole("button", { name: "Copy", exact: true }))
    .not.toBeInTheDocument();
  await generate.click();
  await toggle.click();
  await toggle.click();
  await expect
    .element(screen.getByRole("button", { name: "Copy", exact: true }))
    .not.toBeInTheDocument();
});

it("renders whitespace-only edits and clears the diff when either input changes", async () => {
  useToolbox.setState({ ...useToolbox.getInitialState(), open: true, tool: "diff" });
  await using screen = await render(<ToolboxPanel overlay={false} />);
  const before = screen.getByRole("textbox", { name: "Original text" });
  const after = screen.getByRole("textbox", { name: "Revised text" });
  const compare = screen.getByRole("button", { name: "Compare", exact: true });
  await before.fill("  config: true\n");
  await after.fill("    config: true\n");
  await compare.click();
  const viewer = screen.getByRole("region", { name: "Text diff" });
  await expect.element(viewer.getByText("config: true", { exact: true }).last()).toBeVisible();
  await vi.waitFor(() => {
    const diff = screen.container.querySelector("diffs-container")?.shadowRoot;
    expect(
      diff?.querySelector('[data-line][data-line-type="change-deletion"]')?.textContent,
    ).toContain("  config: true");
    expect(
      diff?.querySelector('[data-line][data-line-type="change-addition"]')?.textContent,
    ).toContain("    config: true");
  });
  await after.fill("  config: true\n");
  await compare.click();
  await expect.element(screen.getByRole("status")).toHaveTextContent("The texts are identical.");
});
