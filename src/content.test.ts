import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POINT_RECOVERY_LOGGED_IN_USER_ID_KEY } from "./extensionTypes";

const chromeMock = {
  runtime: {
    onMessage: { addListener: vi.fn() },
    sendMessage: vi.fn()
  },
  storage: {
    sync: {
      get: vi.fn().mockResolvedValue({}),
      set: vi.fn().mockResolvedValue(undefined)
    },
    local: {
      get: vi.fn().mockResolvedValue({}),
      set: vi.fn().mockResolvedValue(undefined)
    }
  }
};

vi.stubGlobal("chrome", chromeMock);

let saveLoggedInUserIdIfPresent: () => Promise<void>;

it("同じページに再注入しても自動適用と反転操作は1回だけ実行する", async () => {
  await import("./content");
  vi.resetModules();
  await import("./content");

  document.body.innerHTML = '<input type="checkbox">';
  for (const [listener] of chromeMock.runtime.onMessage.addListener.mock.calls) {
    listener({ feature: "checkbox", type: "run", action: "invert" }, {}, vi.fn());
  }

  expect(document.querySelector("input")?.checked).toBe(true);
  expect(chromeMock.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
  expect(chromeMock.storage.sync.get).toHaveBeenCalledTimes(1);

  const newReceiver = { addListener: vi.fn() };
  chromeMock.runtime.onMessage = newReceiver;
  vi.resetModules();
  await import("./content");
  expect(newReceiver.addListener).toHaveBeenCalledTimes(1);
});

describe("saveLoggedInUserIdIfPresent", () => {
  beforeAll(async () => {
    ({ saveLoggedInUserIdIfPresent } = await import("./content"));
  });

  beforeEach(() => {
    chromeMock.storage.local.get.mockReset().mockResolvedValue({});
    chromeMock.storage.local.set.mockReset().mockResolvedValue(undefined);
    document.body.innerHTML = "";
  });

  it("ログイン表示が無ければ保存しない", async () => {
    await saveLoggedInUserIdIfPresent();

    expect(chromeMock.storage.local.get).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
  });

  it("保存済みと同じなら書き込まない", async () => {
    document.body.innerHTML = '<nav class="tw-global-header" data-user-id="viewer1"></nav>';
    chromeMock.storage.local.get.mockResolvedValue({
      [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1"
    });

    await saveLoggedInUserIdIfPresent();

    expect(chromeMock.storage.local.get).toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
  });

  it("未保存・変更時は保存する", async () => {
    document.body.innerHTML = '<nav class="tw-global-header" data-user-id="viewer2"></nav>';
    chromeMock.storage.local.get.mockResolvedValue({});

    await saveLoggedInUserIdIfPresent();

    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
      [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer2"
    });
  });
});
