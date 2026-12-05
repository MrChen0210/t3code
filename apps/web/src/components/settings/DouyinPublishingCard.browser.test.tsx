import type { DouyinStatus } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  install: vi.fn(),
  loginBegin: vi.fn(),
  loginComplete: vi.fn(),
  logout: vi.fn(),
  upload: vi.fn(),
  publish: vi.fn(),
}));

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly label?: string }) => {
    const label = command.label ?? "";
    if (label.endsWith("douyin:install")) return mocks.install;
    if (label.endsWith("douyin:login-begin")) return mocks.loginBegin;
    if (label.endsWith("douyin:login-complete")) return mocks.loginComplete;
    if (label.endsWith("douyin:logout")) return mocks.logout;
    if (label.endsWith("douyin:upload")) return mocks.upload;
    if (label.endsWith("douyin:publish")) return mocks.publish;
    return mocks.status;
  },
}));
vi.mock("~/state/session", async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
}));

import { DouyinPublishingCard } from "./DouyinPublishingCard";

const notInstalled: DouyinStatus = { install: "notInstalled", login: "signedOut", installLog: [] };
const signedOut: DouyinStatus = {
  install: "installed",
  login: "signedOut",
  cliVersion: "1.0.1",
  cliPath: "C:\\Users\\demo\\AppData\\Local\\douyin-open-cli\\bin\\douyin-open-cli.exe",
  installLog: [],
};
const signedIn: DouyinStatus = {
  ...signedOut,
  login: "signedIn",
  accountId: "account-1",
  expiresAt: "2026-12-05T00:00:00.000Z",
};

const success = (value: unknown) => ({ _tag: "Success", value });

async function check(label: string) {
  const element = document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  expect(element, label).not.toBeNull();
  await userEvent.click(element!);
}

function card() {
  return <DouyinPublishingCard environmentId={"local" as never} environmentLabel="This device" />;
}

it("offers a one-click install, then exposes the sign-in action", async () => {
  mocks.status.mockResolvedValue(success(notInstalled));
  mocks.install.mockResolvedValue(success(signedOut));
  await using _app = await render(card());
  const installButton = page.getByRole("button", { name: /Download and install/ });
  await expect.element(installButton).toBeVisible();
  await expect
    .element(page.getByTestId("douyin-card"))
    .toHaveAttribute("data-douyin-install", "notInstalled");
  await userEvent.click(installButton);
  expect(mocks.install).toHaveBeenCalledTimes(1);
  await expect.element(page.getByRole("button", { name: /Sign in with Douyin/ })).toBeVisible();
  await expect.element(page.getByTestId("douyin-version")).toHaveTextContent("1.0.1");
});

it("shows an install failure without exposing credentials", async () => {
  mocks.status.mockResolvedValue(success(notInstalled));
  mocks.install.mockResolvedValue(
    success({
      install: "installFailed",
      login: "signedOut",
      message: "Installer failed",
      installLog: ["HTTP 403"],
    }),
  );
  await using _app = await render(card());
  await userEvent.click(page.getByRole("button", { name: /Download and install/ }));
  await expect.element(page.getByRole("button", { name: /Retry installation/ })).toBeVisible();
  await expect.element(page.getByText("Installer failed")).toBeVisible();
});

it("shows the QR flow and blocks publishing until upload is confirmed", async () => {
  mocks.status.mockResolvedValue(success(signedIn));
  mocks.loginBegin.mockResolvedValue(
    success({
      state: "waitingForScan",
      qrImageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      retryAfterSeconds: 30,
    }),
  );
  mocks.upload.mockResolvedValue(
    success({ draftId: "douyin-1", state: "uploaded", videoId: "media-1", videoBytes: 1024 }),
  );
  mocks.publish.mockResolvedValue(
    success({ draftId: "douyin-1", state: "published", videoId: "item-1" }),
  );
  await using _app = await render(card());
  await userEvent.click(page.getByRole("button", { name: "Publish a video" }));
  await expect.element(page.getByText("Publish to Douyin")).toBeVisible();

  await userEvent.fill(
    page.getByRole("textbox", { name: "Video file absolute path" }),
    "C:\\media\\clip.mp4",
  );
  await userEvent.fill(page.getByRole("textbox", { name: "Douyin title" }), "Travel clip");
  await check("Confirm content rights");
  await check("Accept platform rules");
  const uploadButton = page.getByRole("button", { name: "Upload video" });
  await expect.element(uploadButton).toBeEnabled();
  await userEvent.click(uploadButton);

  await expect.element(page.getByRole("button", { name: "Confirm and publish" })).toBeVisible();
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  expect(mocks.publish).not.toHaveBeenCalled();
  await expect.element(page.getByText(/uploaded but not published/)).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Confirm and publish" }));
  expect(mocks.publish).toHaveBeenCalledTimes(1);
  await expect.element(page.getByText("published")).toBeVisible();
});

it("blocks upload when a declaration has no CLI support", async () => {
  mocks.status.mockResolvedValue(success(signedIn));
  await using _app = await render(card());
  await userEvent.click(page.getByRole("button", { name: "Publish a video" }));
  await userEvent.fill(
    page.getByRole("textbox", { name: "Video file absolute path" }),
    "C:\\media\\clip.mp4",
  );
  await userEvent.fill(page.getByRole("textbox", { name: "Douyin title" }), "Travel clip");
  await check("Confirm content rights");
  await check("Accept platform rules");
  const uploadButton = page.getByRole("button", { name: "Upload video" });
  await expect.element(uploadButton).toBeEnabled();
  await check("Declare AI-generated content");
  await expect.element(uploadButton).toBeDisabled();
  await expect.element(page.getByText(/no declaration parameters/)).toBeVisible();
  expect(mocks.upload).not.toHaveBeenCalled();
});
