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

beforeAll(async () => {
  ({ saveLoggedInUserIdIfPresent } = await import("./content"));
});

describe("saveLoggedInUserIdIfPresent", () => {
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
