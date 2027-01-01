import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CheckboxActionResult,
  CheckboxState,
  ExtensionMessage,
  ItemCandidateListResult
} from "../../extensionTypes";
import type { ContentResponse, ContentSendResponse } from "./types";
import { getCheckboxState, runCheckboxAction } from "../../features/checkbox/checkboxTools";
import {
  getAccountPointStatus,
  getLoggedInUserId,
  getPointStatus,
  listItemCandidates
} from "../../features/itemSender/itemSender";
import { handleMessage } from "./router";
import { setBroadcasterMeta } from "../../features/itemSender/itemSenderTestHelpers";

vi.mock("../../features/checkbox/checkboxTools", () => ({
  getCheckboxState: vi.fn(),
  runCheckboxAction: vi.fn()
}));

vi.mock("../../features/itemSender/itemSender", () => ({
  getAccountPointStatus: vi.fn(),
  getLoggedInUserId: vi.fn(),
  getPointStatus: vi.fn(),
  listItemCandidates: vi.fn()
}));

const chromeMock = {
  storage: {
    sync: {
      get: vi.fn()
    },
    local: {
      get: vi.fn(),
      set: vi.fn()
    }
  },
  runtime: {
    sendMessage: vi.fn()
  }
};

vi.stubGlobal("chrome", chromeMock);

const sender = {} as chrome.runtime.MessageSender;

const checkboxState: CheckboxState = {
  total: 2,
  checked: 1,
  disabled: 0
};

const checkboxActionResult: CheckboxActionResult = { ...checkboxState, changed: 1 };

const ajaxPointStatus = { availablePoints: 10 };
const aggregatedPointStatus = { availablePoints: 100 };

const listResult: ItemCandidateListResult = {
  candidates: [],
  pointStatus: aggregatedPointStatus
};

const candidateResult = {
  candidates: listResult.candidates,
  ajaxPointStatus
};

describe("content router", () => {
  beforeEach(() => {
    chromeMock.storage.sync.get.mockReset().mockResolvedValue({});
    chromeMock.storage.local.get.mockReset().mockResolvedValue({});
    chromeMock.storage.local.set.mockReset().mockResolvedValue(undefined);
    chromeMock.runtime.sendMessage.mockReset().mockResolvedValue(undefined);
    vi.mocked(getCheckboxState).mockReset().mockReturnValue(checkboxState);
    vi.mocked(runCheckboxAction).mockReset().mockReturnValue(checkboxActionResult);
    vi.mocked(listItemCandidates).mockReset().mockResolvedValue(candidateResult);
    vi.mocked(getLoggedInUserId).mockReset().mockReturnValue("viewer1");
    vi.mocked(getAccountPointStatus).mockReset().mockResolvedValue({ availablePoints: 80 });
    vi.mocked(getPointStatus).mockReset().mockResolvedValue(listResult.pointStatus);
  });

  it("checkbox:get-state を同期で応答し false を返す", () => {
    const sendResponse = vi.fn();
    const message: ExtensionMessage = { feature: "checkbox", type: "get-state" };

    expect(handleMessage(message, sender, sendResponse)).toBe(false);
    expect(getCheckboxState).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledWith(checkboxState);
  });

  it("checkbox:run を同期で応答し false を返す", () => {
    const sendResponse = vi.fn();
    const message: ExtensionMessage = { feature: "checkbox", type: "run", action: "check" };

    expect(handleMessage(message, sender, sendResponse)).toBe(false);
    expect(runCheckboxAction).toHaveBeenCalledWith("check");
    expect(sendResponse).toHaveBeenCalledWith(checkboxActionResult);
  });

  it("checkbox:apply-rule が autoApply ルールを実行し true を返す", async () => {
    chromeMock.storage.sync.get.mockResolvedValue({
      twitCastingToolkitSettings: {
        checkboxRules: { "twitcasting.tv": { autoApply: true, action: "check" } }
      }
    });
    const sendResponse = vi.fn();
    const message: ExtensionMessage = { feature: "checkbox", type: "apply-rule" };

    expect(handleMessage(message, sender, sendResponse)).toBe(true);
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith(checkboxActionResult));
    expect(runCheckboxAction).toHaveBeenCalledWith("check");
  });

  it("checkbox:apply-rule はルールが無い場合に状態をそのまま返し true を返す", async () => {
    const sendResponse = vi.fn();
    const message: ExtensionMessage = { feature: "checkbox", type: "apply-rule" };

    expect(handleMessage(message, sender, sendResponse)).toBe(true);
    await vi.waitFor(() =>
      expect(sendResponse).toHaveBeenCalledWith({ ...checkboxState, changed: 0 })
    );
    expect(runCheckboxAction).not.toHaveBeenCalled();
  });

  const requestList = () => {
    let reply!: ContentSendResponse;
    const response = new Promise<ContentResponse>((resolve) => {
      reply = resolve;
    });
    expect(handleMessage({ feature: "item-sender", type: "list" }, sender, reply)).toBe(true);
    return response;
  };

  it("item-sender:list を非同期で応答し background へ通知して true を返す", async () => {
    expect(await requestList()).toEqual({
      ...listResult, viewerId: "viewer1", observedAt: expect.any(Number)
    });
    expect(listItemCandidates).toHaveBeenCalledTimes(1);
    expect(getPointStatus).toHaveBeenCalledTimes(1);
    expect(getPointStatus).toHaveBeenCalledWith(ajaxPointStatus, expect.any(Promise));
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: "point-recovery",
        type: "observed",
        snapshot: expect.objectContaining({ userId: "viewer1", availablePoints: 80 })
      })
    );
  });

  it.each([undefined, aggregatedPointStatus])(
    "ポイントページが取得できなければ表示用の値が %j でも観測結果を送らない",
    async (pointStatus) => {
      vi.mocked(getAccountPointStatus).mockResolvedValueOnce(undefined);
      vi.mocked(getPointStatus).mockResolvedValueOnce(pointStatus);
      expect(await requestList()).toMatchObject({ candidates: [], pointStatus });
      expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalled();
    }
  );

  it("回復表示を読み取れない場合は残高を表示しても背景に完了を伝えない", async () => {
    vi.mocked(getAccountPointStatus).mockResolvedValueOnce({ availablePoints: 20, pointRecovery: null });
    await requestList();
    expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it("残り時間だけでも取得開始時の利用者と時刻で回復待ちを伝える", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1000);
    vi.mocked(getAccountPointStatus).mockResolvedValueOnce({
      ownedPoints: 2,
      pointRecovery: { remainingText: "あと5分で", recoveredPoints: 100 }
    });
    const result = requestList();
    vi.mocked(getLoggedInUserId).mockReturnValue("viewer2");
    vi.mocked(Date.now).mockReturnValue(2000);

    expect(await result).toMatchObject({ viewerId: "viewer1", observedAt: 1000 });
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        snapshot: expect.objectContaining({
          userId: "viewer1",
          observedAt: 1000,
          ownedPoints: 2,
          hasPendingRecovery: true
        })
      })
    );
  });

  it("item-sender:list は list の解決を待たずにポイント取得を開始する", async () => {
    let resolveList!: (value: typeof candidateResult) => void;
    vi.mocked(listItemCandidates).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveList = resolve;
      })
    );
    const sendResponse = vi.fn();
    const message: ExtensionMessage = { feature: "item-sender", type: "list" };

    expect(handleMessage(message, sender, sendResponse)).toBe(true);
    expect(getAccountPointStatus).toHaveBeenCalledTimes(1);
    expect(sendResponse).not.toHaveBeenCalled();

    resolveList(candidateResult);
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining(listResult)));
  });

  it("一覧の時間切れと取得できたポイントを一緒に返す", async () => {
    vi.mocked(listItemCandidates).mockResolvedValueOnce({ candidates: [], fetchError: "時間切れ" });
    expect(await requestList()).toMatchObject({
      candidates: [], fetchError: "時間切れ", pointStatus: aggregatedPointStatus
    });
  });

  it("残高の取得中に配信者が変わったら古い候補を popup に返さない", async () => {
    setBroadcasterMeta("caster");
    vi.mocked(listItemCandidates).mockResolvedValueOnce({
      candidates: [{ index: 0, label: "コイン", userId: "caster", itemId: "coin" }]
    });
    vi.mocked(getPointStatus).mockImplementationOnce(async () => {
      setBroadcasterMeta("other");
      return aggregatedPointStatus;
    });
    expect(await requestList()).toEqual({ candidates: [], error: expect.stringMatching(/配信者/) });
    document.head.innerHTML = "";
  });

  it.each([
    ["一覧", listItemCandidates],
    ["ポイント", getPointStatus]
  ] as const)("%sの取得が失敗しても空で応答する", async (_, load) => {
    vi.mocked(load).mockRejectedValueOnce(new Error("failed"));
    expect(await requestList()).toEqual({
      candidates: [],
      pointStatus: undefined,
      error: "一覧の取得に失敗しました"
    });
    expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalled();
  });

  const snapshot = { hasPendingRecovery: false, availablePoints: 100 };
  it.each([
    { feature: "unknown", type: "unknown" },
    { feature: "checkbox", type: "unknown" },
    { feature: "item-sender", type: "run", action: "uncheck" },
    { feature: "item-sender", type: "unknown" },
    { feature: "point-recovery", type: "observed", snapshot },
    { __type: "twitcasting-toolkit:point-recovery-observed", snapshot }
  ])("対象外の %j に応答も操作もしない", (message) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sendResponse = vi.fn();

    expect(handleMessage(message as unknown as ExtensionMessage, sender, sendResponse)).toBe(false);
    expect(sendResponse).not.toHaveBeenCalled();
    expect(runCheckboxAction).not.toHaveBeenCalled();
    expect(getCheckboxState).not.toHaveBeenCalled();
    expect(listItemCandidates).not.toHaveBeenCalled();
    expect(getAccountPointStatus).not.toHaveBeenCalled();
    expect(getPointStatus).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
