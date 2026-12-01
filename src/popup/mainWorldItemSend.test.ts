import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runItemSendInMainWorld } from "./mainWorldItemSend";
import type { ItemSendRequest } from "../extensionTypes";

const TAB_ID = 123;

const setupScripting = (implementation?: (options: {
  func: (request: ItemSendRequest) => Promise<unknown>;
  args: [ItemSendRequest];
}) => Promise<unknown>) => {
  const executeScript = vi.fn(async (options: {
    func: (request: ItemSendRequest) => Promise<unknown>;
    args: [ItemSendRequest];
  }) => [{ result: implementation ? await implementation(options) : { requested: 1, sent: 1 } }]);
  vi.stubGlobal("chrome", { scripting: { executeScript } });
  return executeScript;
};

const stubGiftItem = () => {
  (window as unknown as { giftItem?: unknown }).giftItem = vi.fn();
};

const placeSendButton = () => {
  document.body.innerHTML =
    '<div id="gift_form"><button id="messagelink" type="button">送る</button></div>';
  const button = document.querySelector<HTMLElement>("#messagelink");

  if (button) {
    Object.defineProperty(button, "getBoundingClientRect", {
      value: () =>
        ({
          width: 100,
          height: 20,
          top: 0,
          left: 0,
          bottom: 20,
          right: 100,
          x: 0,
          y: 0
        }) as DOMRect,
      configurable: true
    });
  }
};

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
  delete (window as unknown as { giftItem?: unknown }).giftItem;
  vi.unstubAllGlobals();
});

describe("runItemSendInMainWorld", () => {
  it("送信要求を MAIN world に渡して結果を返す", async () => {
    stubGiftItem();
    placeSendButton();
    const executeScript = setupScripting((options) => options.func(options.args[0]));
    const request: ItemSendRequest = { userId: "caster", itemId: "item1", count: 2 };

    const result = await runItemSendInMainWorld(TAB_ID, request);

    expect(executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: TAB_ID },
        world: "MAIN",
        args: [request]
      })
    );
    expect(result).toEqual({ requested: 2, sent: 2, stoppedReason: undefined });
  });

  it("結果が無いときは投げる", async () => {
    const executeScript = vi.fn(async () => [{}]);
    vi.stubGlobal("chrome", { scripting: { executeScript } });

    await expect(
      runItemSendInMainWorld(TAB_ID, { userId: "caster", itemId: "item1", count: 1 })
    ).rejects.toThrow("MAIN world のアイテム送信結果を取得できませんでした");
  });

  it("送信画面を開けないときは送信せず理由を返す", async () => {
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, {
      userId: "caster",
      itemId: "item1",
      count: 1
    });

    expect(result).toEqual({
      requested: 1,
      sent: 0,
      stoppedReason: "giftItem が見つからず、アイテム送信画面を開けませんでした"
    });
  });

  it("不足文言があるときは送信せず不足理由を返す", async () => {
    stubGiftItem();
    document.body.innerHTML =
      '<div class="tw-snackbar">必要なポイントが不足しています。</div>';
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, {
      userId: "caster",
      itemId: "item1",
      count: 1
    });

    expect(result).toEqual({
      requested: 1,
      sent: 0,
      stoppedReason: "必要なポイントが不足しています。"
    });
  });

  it("ボタンが出ないまま制限時間を過ぎるとタイムアウト理由を返す", async () => {
    vi.useFakeTimers();

    try {
      stubGiftItem();
      setupScripting((options) => options.func(options.args[0]));

      const pending = runItemSendInMainWorld(TAB_ID, {
        userId: "caster",
        itemId: "item1",
        count: 1
      });
      await vi.advanceTimersByTimeAsync(11_000);

      await expect(pending).resolves.toEqual({
        requested: 1,
        sent: 0,
        stoppedReason: "ポイント送信ボタンが表示されませんでした"
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("途中で開けなくなったら送れた分だけ数えて止まった理由を返す", async () => {
    (window as unknown as { giftItem?: unknown }).giftItem = vi.fn(() => {
      delete (window as unknown as { giftItem?: unknown }).giftItem;
    });
    placeSendButton();
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, {
      userId: "caster",
      itemId: "item1",
      count: 2
    });

    expect(result).toEqual({
      requested: 2,
      sent: 1,
      stoppedReason: "giftItem が見つからず、アイテム送信画面を開けませんでした"
    });
  });
});
