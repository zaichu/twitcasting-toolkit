import type { ItemSendRequest, ItemSendResult } from "../extensionTypes";

export const runItemSendInMainWorld = async (
  tabId: number,
  request: ItemSendRequest
): Promise<ItemSendResult> => {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [request],
    func: async (sendRequest: ItemSendRequest): Promise<ItemSendResult> => {
      // NOTE: この func は MAIN world にシリアライズ注入されるため、外部モジュール
      // (domUtils.ts 等) を import 参照できない。以下の DOM 操作関数は意図的に
      // func 内に残している。count は呼び出し側 (sendItem) で事前に
      // クランプ済みの前提のため、ここでの clamp 再定義は不要。
      // セレクタ対応表 (ツイキャス側変更時は両方を直す。共有は技術的に不可):
      // 送信ボタン: ここ `#tw-item-window-data ... #messagelink` 系
      //   <=> 候補抽出 `src/features/itemSender/itemCandidates.ts` の
      //   `.tw-item-list*` / `a[href^="javascript:giftItem("]` (一覧側。送信画面ではない)
      // 不足文言の監視域: ここ `#tw-item-window-data` / `.tw-snackbar`
      //   <=> 候補側のポイント表示は `getPointStatusFromDocument` が別途読む
      // アイテム特定: ここ `a[href*="giftItem("]` + itemId 部分一致
      //   <=> 候補側 `parseGiftItemCall` の `giftItem('user','item',bool)` 完全一致
      // 無効判定: ここ `isDisabledElement` <=> `src/features/dom/domUtils.ts` の同名関数
      const sendButtonTimeoutMs = 10000;
      const sendButtonPollMs = 100;
      const sendDelayMs = 300;
      const insufficientPointsMessage = "必要なポイントが不足しています。";

      type GiftItemWindow = Window & {
        giftItem?: (userId: string, itemId?: string, usePoint?: boolean) => unknown;
      };

      const wait = (ms: number): Promise<void> => {
        return new Promise((resolve) => window.setTimeout(resolve, ms));
      };

      const isDisabledElement = (element: Element): boolean => {
        if (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) {
          return element.disabled;
        }

        return element.getAttribute("aria-disabled") === "true";
      };

      const isVisibleElement = (element: HTMLElement): boolean => {
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();

        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0
        );
      };

      const pressElement = (element: HTMLElement) => {
        element.scrollIntoView?.({ block: "center", inline: "center" });
        element.focus({ preventScroll: true });

        const pointerOptions = {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "mouse"
        };
        const mouseOptions = {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1
        };
        const PointerEventConstructor = globalThis.PointerEvent ?? MouseEvent;

        element.dispatchEvent(new PointerEventConstructor("pointerdown", pointerOptions));
        element.dispatchEvent(new MouseEvent("mousedown", mouseOptions));
        element.dispatchEvent(new PointerEventConstructor("pointerup", pointerOptions));
        element.dispatchEvent(new MouseEvent("mouseup", mouseOptions));
        element.click();
      };

      const getPointSendButton = (): HTMLElement | undefined => {
        const selectors = [
          '#tw-item-window-data .tw-item-send-post[data-sendable="true"] #messagelink',
          "#tw-item-window-data #gift_form #messagelink",
          "#gift_form #messagelink"
        ];

        return selectors
          .map((selector) => document.querySelector<HTMLElement>(selector))
          .find(
            (element): element is HTMLElement =>
              Boolean(element && !isDisabledElement(element) && isVisibleElement(element))
          );
      };

      const hasInsufficientPointsMessage = (): boolean => {
        const selectors = ["#tw-item-window-data", ".tw-snackbar"];

        return selectors.some((selector) => {
          const element = document.querySelector<HTMLElement>(selector);

          return Boolean(element && element.textContent?.includes(insufficientPointsMessage));
        });
      };

      const waitForSendReadyState = async (): Promise<
        | {
            type: "send-button";
            button: HTMLElement;
          }
        | {
            type: "insufficient-points";
          }
        | {
            type: "timeout";
          }
      > => {
        const startedAt = Date.now();

        while (Date.now() - startedAt <= sendButtonTimeoutMs) {
          if (hasInsufficientPointsMessage()) {
            return { type: "insufficient-points" };
          }

          const button = getPointSendButton();

          if (button) {
            return { type: "send-button", button };
          }

          await wait(sendButtonPollMs);
        }

        return { type: "timeout" };
      };

      const findItemAnchor = (): HTMLElement | undefined => {
        if (!sendRequest.itemId) {
          return undefined;
        }

        const escapedItemId = sendRequest.itemId.replace(/["\\]/g, "\\$&");
        const selectors = [
          `a[href*="'${escapedItemId}'"][href*="giftItem("]`,
          `a[href*="\\"${escapedItemId}\\""][href*="giftItem("]`
        ];

        return selectors
          .map((selector) => document.querySelector<HTMLElement>(selector))
          .find((element): element is HTMLElement =>
            Boolean(element && !isDisabledElement(element))
          );
      };

      const openGiftWindow = async (): Promise<boolean> => {
        if (sendRequest.userId && sendRequest.itemId) {
          const giftItem = (window as GiftItemWindow).giftItem;

          if (typeof giftItem === "function") {
            giftItem(sendRequest.userId, sendRequest.itemId, true);
            return true;
          }
        }

        const itemAnchor = findItemAnchor();

        if (itemAnchor) {
          pressElement(itemAnchor);
          return true;
        }

        return false;
      };

      const sendSingleItem = async (isLast: boolean): Promise<string | undefined> => {
        const opened = await openGiftWindow();

        if (!opened) {
          return "giftItem が見つからず、アイテム送信画面を開けませんでした";
        }

        const sendReadyState = await waitForSendReadyState();

        if (sendReadyState.type === "insufficient-points") {
          return insufficientPointsMessage;
        }

        if (sendReadyState.type === "timeout") {
          return "ポイント送信ボタンが表示されませんでした";
        }

        pressElement(sendReadyState.button);

        if (!isLast) {
          await wait(sendDelayMs);
        }

        return undefined;
      };

      // sendItem 側で clampItemSendCount 済みの値を前提とする。
      const sendAllItems = async (): Promise<ItemSendResult> => {
        const count = sendRequest.count;
        let sent = 0;
        let stoppedReason: string | undefined;

        for (let index = 0; index < count; index += 1) {
          const stopped = await sendSingleItem(index === count - 1);

          if (stopped !== undefined) {
            stoppedReason = stopped;
            break;
          }

          sent += 1;
        }

        return {
          requested: count,
          sent,
          stoppedReason
        };
      };

      return sendAllItems();
    }
  });

  if (!result?.result) {
    throw new Error("MAIN world のアイテム送信結果を取得できませんでした");
  }

  return result.result;
};
