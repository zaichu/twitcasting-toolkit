import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  POINT_RECOVERY_FEATURE,
  POINT_RECOVERY_OBSERVED_MESSAGE_TYPE,
  POINT_RECOVERY_OBSERVED_TYPE,
  PointRecoveryObservedMessage
} from "./features/pointRecovery/pointRecoveryNotifier";
import { POINT_RECOVERY_SNAPSHOT_KEY, PointRecoverySnapshot } from "./extensionTypes";

const chromeMock = {
  runtime: {
    onMessage: { addListener: vi.fn() },
    onInstalled: { addListener: vi.fn() },
    onStartup: { addListener: vi.fn() },
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`)
  },
  alarms: {
    onAlarm: { addListener: vi.fn() },
    create: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(undefined)
  },
  storage: {
    local: {
      get: vi.fn(),
      set: vi.fn().mockResolvedValue(undefined)
    },
    sync: {
      get: vi.fn().mockResolvedValue({})
    }
  },
  action: {
    setBadgeText: vi.fn().mockResolvedValue(undefined),
    setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    setTitle: vi.fn().mockResolvedValue(undefined)
  },
  notifications: {
    create: vi.fn().mockResolvedValue(undefined)
  }
};

vi.stubGlobal("chrome", chromeMock);

let onMessageHandler: (message: unknown) => void;

const previousSnapshot: PointRecoverySnapshot = { hasPendingRecovery: true, availablePoints: 50 };
const currentSnapshot: PointRecoverySnapshot = { hasPendingRecovery: false, availablePoints: 100 };

const dispatchRecoveryObserved = async (): Promise<void> => {
  const message: PointRecoveryObservedMessage = {
    feature: POINT_RECOVERY_FEATURE,
    type: POINT_RECOVERY_OBSERVED_TYPE,
    snapshot: currentSnapshot
  };

  onMessageHandler(message);

  await vi.waitFor(() => expect(chromeMock.storage.local.set).toHaveBeenCalled());
};

describe("background: 無料コイン回復バッジ", () => {
  beforeAll(async () => {
    await import("./background");
    onMessageHandler = chromeMock.runtime.onMessage.addListener.mock.calls[0][0];
  });

  beforeEach(() => {
    // restoreMocks はスパイのみを対象にするため、chromeMock 側のプレーンな vi.fn() は
    // 呼び出し履歴・キュー済みの reject 設定が残る。テスト間で漏れないよう明示的にリセットする。
    chromeMock.storage.local.get.mockReset().mockResolvedValue({
      [POINT_RECOVERY_SNAPSHOT_KEY]: previousSnapshot
    });
    chromeMock.storage.local.set.mockReset().mockResolvedValue(undefined);
    chromeMock.storage.sync.get.mockReset().mockResolvedValue({});
    chromeMock.action.setBadgeText.mockReset().mockResolvedValue(undefined);
    chromeMock.action.setBadgeBackgroundColor.mockReset().mockResolvedValue(undefined);
    chromeMock.action.setTitle.mockReset().mockResolvedValue(undefined);
    chromeMock.notifications.create.mockReset().mockResolvedValue(undefined);
    chromeMock.alarms.create.mockReset().mockResolvedValue(undefined);
    chromeMock.alarms.get.mockReset().mockResolvedValue(undefined);
  });

  it("回復完了時にバッジ表示と通知保存を行う", async () => {
    await dispatchRecoveryObserved();

    expect(chromeMock.action.setBadgeText).toHaveBeenCalledTimes(1);
    expect(chromeMock.action.setBadgeText).toHaveBeenCalledWith({
      text: expect.stringMatching(/\S/)
    });
    expect(chromeMock.action.setBadgeBackgroundColor).toHaveBeenCalledTimes(1);
    expect(chromeMock.action.setTitle).toHaveBeenCalledTimes(1);
    expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1);
    expect(chromeMock.storage.local.set).toHaveBeenCalledTimes(1);
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
      [POINT_RECOVERY_SNAPSHOT_KEY]: currentSnapshot
    });
  });

  it("同時観測が重なっても通知は1件だけ", async () => {
    let stored: PointRecoverySnapshot | undefined = previousSnapshot;
    chromeMock.storage.local.get.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { [POINT_RECOVERY_SNAPSHOT_KEY]: stored };
    });
    chromeMock.storage.local.set.mockImplementation(async (storedValue) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      stored = (storedValue as Record<string, PointRecoverySnapshot>)[POINT_RECOVERY_SNAPSHOT_KEY];
    });

    const message: PointRecoveryObservedMessage = {
      feature: POINT_RECOVERY_FEATURE,
      type: POINT_RECOVERY_OBSERVED_TYPE,
      snapshot: currentSnapshot
    };

    onMessageHandler(message);
    onMessageHandler(message);

    await vi.waitFor(
      () => expect(chromeMock.storage.local.set).toHaveBeenCalledTimes(2),
      { timeout: 2000, interval: 10 }
    );
    expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1);
  });

  it("1回の評価が失敗しても次の評価は実行される", async () => {
    let stored: PointRecoverySnapshot | undefined = previousSnapshot;
    let getCalls = 0;
    chromeMock.storage.local.get.mockImplementation(async () => {
      getCalls += 1;
      if (getCalls === 1) {
        throw new Error("snapshot read failed");
      }
      return { [POINT_RECOVERY_SNAPSHOT_KEY]: stored };
    });
    chromeMock.storage.local.set.mockImplementation(async (storedValue) => {
      stored = (storedValue as Record<string, PointRecoverySnapshot>)[POINT_RECOVERY_SNAPSHOT_KEY];
    });

    const message: PointRecoveryObservedMessage = {
      feature: POINT_RECOVERY_FEATURE,
      type: POINT_RECOVERY_OBSERVED_TYPE,
      snapshot: currentSnapshot
    };

    onMessageHandler(message);
    onMessageHandler(message);

    await vi.waitFor(() => expect(getCalls).toBeGreaterThanOrEqual(2), {
      timeout: 2000,
      interval: 10
    });
    await vi.waitFor(
      () => expect(chromeMock.storage.local.set).toHaveBeenCalledTimes(1),
      { timeout: 2000, interval: 10 }
    );
    expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1);
  });

  it("action APIが失敗しても通知作成とスナップショット保存は継続する", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    chromeMock.action.setBadgeText.mockRejectedValueOnce(new Error("badge text failed"));
    chromeMock.action.setBadgeBackgroundColor.mockRejectedValueOnce(new Error("badge color failed"));
    chromeMock.action.setTitle.mockRejectedValueOnce(new Error("title failed"));

    await dispatchRecoveryObserved();

    expect(chromeMock.notifications.create).toHaveBeenCalled();
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
      [POINT_RECOVERY_SNAPSHOT_KEY]: currentSnapshot
    });
    expect(consoleErrorSpy).toHaveBeenCalledTimes(3);
  });

  it("未知のメッセージは無視し通知も保存もしない", async () => {
    onMessageHandler({ feature: "checkbox", type: "run", action: "check" });
    onMessageHandler({ feature: "unknown", type: "unknown" });
    onMessageHandler({ __type: "unknown-message-type" });

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
    expect(chromeMock.alarms.create).not.toHaveBeenCalled();
  });

  it("旧形式の __type 通知も受け付ける", async () => {
    onMessageHandler({
      __type: POINT_RECOVERY_OBSERVED_MESSAGE_TYPE,
      snapshot: currentSnapshot
    });

    await vi.waitFor(() => expect(chromeMock.storage.local.set).toHaveBeenCalled());
    expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1);
  });
});
