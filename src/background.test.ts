import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  POINT_RECOVERY_FEATURE,
  POINT_RECOVERY_OBSERVED_MESSAGE_TYPE,
  POINT_RECOVERY_OBSERVED_TYPE,
  POINT_RECOVERY_RECHECK_ALARM_NAME,
  POINT_RECOVERY_WATCH_ALARM_NAME,
  POINT_RECOVERY_WATCH_INTERVAL_MINUTES,
  PointRecoveryObservedMessage
} from "./features/pointRecovery/pointRecoveryNotifier";
import {
  POINT_RECOVERY_LOGGED_IN_USER_ID_KEY,
  POINT_RECOVERY_SNAPSHOT_KEY,
  PointRecoverySnapshot,
  SETTINGS_KEY
} from "./extensionTypes";

const chromeMock = {
  runtime: {
    onMessage: { addListener: vi.fn() },
    onInstalled: { addListener: vi.fn() },
    onStartup: { addListener: vi.fn() },
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`)
  },
  alarms: {
    onAlarm: { addListener: vi.fn() },
    clear: vi.fn().mockResolvedValue(true),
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
let onAlarmHandler: (alarm: { name: string }) => void;
let onInstalledHandler: () => void;
let onStartupHandler: () => void;

const previousSnapshot: PointRecoverySnapshot = {
  userId: "viewer1",
  hasPendingRecovery: true,
  availablePoints: 50
};
const currentSnapshot: PointRecoverySnapshot = {
  userId: "viewer1",
  hasPendingRecovery: false,
  availablePoints: 100
};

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
    onAlarmHandler = chromeMock.alarms.onAlarm.addListener.mock.calls[0][0];
    onInstalledHandler = chromeMock.runtime.onInstalled.addListener.mock.calls[0][0];
    onStartupHandler = chromeMock.runtime.onStartup.addListener.mock.calls[0][0];
  });

  beforeEach(() => {
    // restoreMocks はスパイのみを対象にするため、chromeMock 側のプレーンな vi.fn() は
    // 呼び出し履歴・キュー済みの reject 設定が残る。テスト間で漏れないよう明示的にリセットする。
    chromeMock.storage.local.get.mockReset().mockResolvedValue({
      [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1",
      [POINT_RECOVERY_SNAPSHOT_KEY]: previousSnapshot
    });
    chromeMock.storage.local.set.mockReset().mockResolvedValue(undefined);
    chromeMock.storage.sync.get.mockReset().mockResolvedValue({});
    chromeMock.action.setBadgeText.mockReset().mockResolvedValue(undefined);
    chromeMock.action.setBadgeBackgroundColor.mockReset().mockResolvedValue(undefined);
    chromeMock.action.setTitle.mockReset().mockResolvedValue(undefined);
    chromeMock.notifications.create.mockReset().mockResolvedValue(undefined);
    chromeMock.alarms.create.mockReset().mockResolvedValue(undefined);
    chromeMock.alarms.clear.mockClear();
    chromeMock.alarms.get.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 }))
    );
  });

  it("細い空白を含む回復待ちを2回確認し、20→100ptの回復だけを1回通知する", async () => {
    const stored = { [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1" };
    chromeMock.storage.local.get.mockResolvedValue(stored);
    chromeMock.storage.local.set.mockImplementation(async (value) => {
      Object.assign(stored, value);
    });
    const waiting = "<p>利用可能ポイント 20 pt</p><p>あと5分で100&thinsp;ptに回復</p>";
    let html = waiting;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(html)));
    const check = async () => {
      const count = chromeMock.storage.local.set.mock.calls.length;
      onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });
      await vi.waitFor(() => expect(chromeMock.storage.local.set).toHaveBeenCalledTimes(count + 1));
    };
    for (let i = 0; i < 2; i++) {
      onMessageHandler({
        feature: POINT_RECOVERY_FEATURE,
        type: POINT_RECOVERY_OBSERVED_TYPE,
        snapshot: { ...previousSnapshot, observedAt: Date.now(), availablePoints: 20, remainingText: "あと5分で" }
      });
      await vi.waitFor(() => expect(chromeMock.storage.local.set).toHaveBeenCalledTimes(i * 2 + 1));
      await check();
    }
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.action.setBadgeText).not.toHaveBeenCalled();
    html = "<p>利用可能ポイント 100 pt</p><p>あと3人</p><p>無料コインは時間とともに回復します</p>";
    await check();
    await check();
    expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1);
    expect(stored).toMatchObject({ [POINT_RECOVERY_SNAPSHOT_KEY]: currentSnapshot });
  });

  it("待ち表示が消えても残高が同じなら待ちを維持し、増えてから通知する", async () => {
    onMessageHandler({
      feature: POINT_RECOVERY_FEATURE,
      type: POINT_RECOVERY_OBSERVED_TYPE,
      snapshot: { ...currentSnapshot, availablePoints: 50 }
    });
    await dispatchRecoveryObserved();
    expect(chromeMock.storage.local.set).toHaveBeenCalledExactlyOnceWith({
      [POINT_RECOVERY_SNAPSHOT_KEY]: currentSnapshot
    });
    expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1);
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

  it("通知が無効でもpopupで回復を確認したら単発予約だけを解除する", async () => {
    chromeMock.storage.sync.get.mockResolvedValue({
      [SETTINGS_KEY]: { pointRecoveryNotificationEnabled: false }
    });
    await dispatchRecoveryObserved();

    expect(chromeMock.alarms.clear).toHaveBeenCalledExactlyOnceWith(POINT_RECOVERY_RECHECK_ALARM_NAME);
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
  });

  it("別の利用者の回復待ちを引き継がず今回の状態から記録する", async () => {
    chromeMock.storage.local.get.mockResolvedValue({
      [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1",
      [POINT_RECOVERY_SNAPSHOT_KEY]: { ...previousSnapshot, userId: "viewer2" }
    });
    await dispatchRecoveryObserved();

    expect(chromeMock.alarms.clear).not.toHaveBeenCalled();
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
      [POINT_RECOVERY_SNAPSHOT_KEY]: currentSnapshot
    });
  });

  it("切り替え前の利用者から遅れて届いた観測と取得不能の観測は無視する", async () => {
    for (const snapshot of [
      { ...currentSnapshot, userId: "viewer2" },
      { userId: "viewer1", hasPendingRecovery: false }
    ]) {
      onMessageHandler({
        feature: POINT_RECOVERY_FEATURE,
        type: POINT_RECOVERY_OBSERVED_TYPE,
        snapshot
      });
    }
    await dispatchRecoveryObserved();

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
      return {
        [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1",
        [POINT_RECOVERY_SNAPSHOT_KEY]: stored
      };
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
      return {
        [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1",
        [POINT_RECOVERY_SNAPSHOT_KEY]: stored
      };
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

  it("ログインIDが無ければfetchも通知も保存もしない", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    chromeMock.storage.local.get.mockResolvedValue({});

    onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
  });

  it("応答がokでなければ通知も保存もしない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    chromeMock.storage.local.get.mockResolvedValue({
      [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1"
    });

    onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
  });

  it("fetch失敗時は通知も保存もしない", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      })
    );
    onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(chromeMock.alarms.clear).not.toHaveBeenCalled();
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
  });

  it("起動時に既存アラームが無ければ見守りを作成する", async () => {
    chromeMock.alarms.get.mockResolvedValue(undefined);
    chromeMock.storage.local.get.mockResolvedValue({});

    onInstalledHandler();
    await vi.waitFor(() =>
      expect(chromeMock.alarms.create).toHaveBeenCalledWith(
        POINT_RECOVERY_WATCH_ALARM_NAME,
        { periodInMinutes: POINT_RECOVERY_WATCH_INTERVAL_MINUTES }
      )
    );
  });

  it("起動時に既存アラームがあれば見守りを作り直さない", async () => {
    chromeMock.alarms.get.mockResolvedValue({ name: POINT_RECOVERY_WATCH_ALARM_NAME });
    chromeMock.storage.local.get.mockResolvedValue({});

    onStartupHandler();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(chromeMock.alarms.create).not.toHaveBeenCalledWith(
      POINT_RECOVERY_WATCH_ALARM_NAME,
      expect.anything()
    );
  });

  it("対象外のアラームでは何もしない", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    onAlarmHandler({ name: "unrelated-alarm" });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
  });

  it("通信中に利用者が切り替わった場合は通知も保存もしない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      chromeMock.storage.local.get.mockResolvedValue({
        [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer2",
        [POINT_RECOVERY_SNAPSHOT_KEY]: { ...previousSnapshot, userId: "viewer2" }
      });
      return new Response("<p>利用可能ポイント 100 pt</p>");
    }));

    onStartupHandler();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(chromeMock.alarms.clear).not.toHaveBeenCalled();
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
  });

  it("起動時にログイン画面が返っても回復待ちを維持し、次の満タンで通知する", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("<p>ログイン</p>"))
      .mockResolvedValueOnce(new Response("<p>利用可能ポイント 100 pt</p>"));
    vi.stubGlobal("fetch", fetchMock);
    onStartupHandler();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();

    onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });
    await vi.waitFor(() =>
      expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
        [POINT_RECOVERY_SNAPSHOT_KEY]: expect.objectContaining(currentSnapshot)
      })
    );
    expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1);
  });

  it("所有ポイントだけのページでも回復を通知する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(`
            <ul class="tw-point-having-props-display"><li>
              <span class="tw-point-having-props-display__name"><span>ポイント</span></span>
              <span class="tw-point-having-props-display__amount">102</span>
            </li></ul>
          `)
      )
    );

    onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });

    await vi.waitFor(() =>
      expect(chromeMock.notifications.create).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ message: expect.stringContaining("所有 102 pt") })
      )
    );
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
      [POINT_RECOVERY_SNAPSHOT_KEY]: expect.objectContaining({
        ownedPoints: 102,
        hasPendingRecovery: false
      })
    });
  });

  it("保存済みより前に取得を始めた結果は捨てる", async () => {
    chromeMock.storage.local.get.mockResolvedValue({
      [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1",
      [POINT_RECOVERY_SNAPSHOT_KEY]: { ...previousSnapshot, observedAt: 2000 }
    });
    const observe = (observedAt: number) =>
      onMessageHandler({
        feature: POINT_RECOVERY_FEATURE,
        type: POINT_RECOVERY_OBSERVED_TYPE,
        snapshot: { ...currentSnapshot, observedAt }
      });

    observe(1000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();

    observe(3000);
    await vi.waitFor(() => expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1));
  });

  it("定期確認の取得中に新しい観測を保存したら、遅れた結果を捨てる", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        chromeMock.storage.local.get.mockResolvedValue({
          [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1",
          [POINT_RECOVERY_SNAPSHOT_KEY]: { ...previousSnapshot, observedAt: Date.now() + 1000 }
        });
        return new Response("<p>利用可能ポイント 100 pt</p>");
      })
    );

    onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(fetch).toHaveBeenCalled();
    expect(chromeMock.notifications.create).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
  });

  it("起動時に満タンなら初回でも通知する", async () => {
    chromeMock.storage.local.get.mockResolvedValue({ [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<p>利用可能ポイント 100 pt</p>")));
    onStartupHandler();
    await vi.waitFor(() => expect(chromeMock.notifications.create).toHaveBeenCalledTimes(1));
  });

  it("定期チェックで回復完了なら通知と保存を行う", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<p>利用可能ポイント 100 pt</p>", { status: 200 }))
    );
    chromeMock.storage.local.get.mockResolvedValue({
      [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1",
      [POINT_RECOVERY_SNAPSHOT_KEY]: previousSnapshot
    });

    onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });

    await vi.waitFor(() => expect(chromeMock.notifications.create).toHaveBeenCalled());
    await vi.waitFor(() => expect(chromeMock.storage.local.set).toHaveBeenCalled());
    expect(chromeMock.alarms.clear).toHaveBeenCalledExactlyOnceWith(POINT_RECOVERY_RECHECK_ALARM_NAME);
  });

  it("回復待ちの取得では再チェックを予約する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<p>あと10分で 100ptに回復</p>", {
            status: 200
          })
      )
    );
    chromeMock.storage.local.get.mockResolvedValue({
      [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "viewer1",
      [POINT_RECOVERY_SNAPSHOT_KEY]: { hasPendingRecovery: false }
    });

    onAlarmHandler({ name: POINT_RECOVERY_WATCH_ALARM_NAME });

    await vi.waitFor(() =>
      expect(chromeMock.alarms.create).toHaveBeenCalledWith(
        POINT_RECOVERY_RECHECK_ALARM_NAME,
        expect.objectContaining({ when: expect.any(Number) })
      )
    );
  });
});
