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
      // アイテム特定: 候補側 parseGiftItemCall と同じ引数を照合し、単独の呼び出しだけ許可する
      const sendButtonTimeoutMs = 10000;
      const sendButtonPollMs = 100;
      const sendDelayMs = 300;
      const insufficientPointsMessage = "必要なポイントが不足しています。";

      type GiftItemWindow = Window & {
        giftItem?: (userId: string, itemId?: string, usePoint?: boolean) => unknown;
        twitCastingToolkitSending?: boolean;
      };

      const wait = (ms: number): Promise<void> => {
        return new Promise((resolve) => window.setTimeout(resolve, ms));
      };

      const isDisabledElement = (element: Element): boolean => {
        return element.matches(":disabled") || element.getAttribute("aria-disabled") === "true";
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

      const prepareClick = (element: HTMLElement, matchesTarget: () => boolean): boolean => {
        if (!matchesTarget()) {
          return false;
        }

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
        return element.isConnected && !isDisabledElement(element) && matchesTarget();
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
        const notices = document.querySelectorAll<HTMLElement>("#tw-item-window-data, .tw-snackbar");
        return Array.from(notices).some((element) =>
          isVisibleElement(element) &&
          (element.innerText ?? element.textContent)?.includes(insufficientPointsMessage)
        );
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

      const matchesItemAnchor = (anchor: HTMLAnchorElement): boolean => {
        const match = anchor.getAttribute("href")?.match(
          /^javascript:giftItem\(\s*(['"])([^'"\\]+)\1\s*,\s*(['"])([^'"\\]+)\3\s*,\s*(?:true|false)\s*\)\s*;?\s*$/
        );
        return !!match && match[2] === sendRequest.userId && match[4] === sendRequest.itemId;
      };

      const matchesSendForm = (button: HTMLElement): boolean => {
        const form = button instanceof HTMLButtonElement || button instanceof HTMLInputElement
          ? button.form
          : button.closest("form");
        if (!form || form.id !== "gift_form") {
          return false;
        }

        const actions = new FormData(form).getAll("action");
        if (actions.length !== 1 || typeof actions[0] !== "string") {
          return false;
        }

        try {
          const action = JSON.parse(actions[0])?.action;
          return (
            action?.type === "send_gift" &&
            action.broadcaster_id === sendRequest.userId &&
            action.item_id === sendRequest.itemId
          );
        } catch {
          return false;
        }
      };

      const openGiftWindow = (): boolean => {
        if (!sendRequest.userId?.trim() || !sendRequest.itemId?.trim()) {
          return false;
        }

        const giftItem = (window as GiftItemWindow).giftItem;
        if (typeof giftItem === "function") {
          giftItem(sendRequest.userId, sendRequest.itemId, true);
          return true;
        }

        const links = document.querySelectorAll<HTMLAnchorElement>('a[href^="javascript:giftItem("]');
        const itemAnchor = Array.from(links).find(
          (link) => !isDisabledElement(link) && matchesItemAnchor(link)
        );
        if (!itemAnchor || !prepareClick(itemAnchor, () => matchesItemAnchor(itemAnchor))) {
          return false;
        }
        itemAnchor.click();
        return true;
      };

      const sendSingleItem = async (attempt: number): Promise<string | undefined> => {
        if (!openGiftWindow()) {
          return "選択した送信先とアイテムに一致する送信画面を開けませんでした";
        }

        const sendReadyState = await waitForSendReadyState();

        if (sendReadyState.type === "insufficient-points") {
          return insufficientPointsMessage;
        }

        if (sendReadyState.type === "timeout") {
          return "ポイント送信ボタンが表示されませんでした";
        }

        const { button } = sendReadyState;
        const canSend = () =>
          matchesSendForm(button) &&
          !button.closest('[data-sendable="false"]') &&
          !hasInsufficientPointsMessage();
        if (!prepareClick(button, canSend)) {
          if (hasInsufficientPointsMessage()) {
            return insufficientPointsMessage;
          }
          if (button.closest('[data-sendable="false"]')) {
            return "現在このアイテムは送信できません";
          }
          return "送信画面の送信先とアイテムが選択内容に一致することを確認できませんでした";
        }

        try {
          button.click();
        } catch {
          return `${attempt}回目の操作中にエラーが発生しました。送信ボタンが押された可能性があります`;
        }

        return undefined;
      };

      // sendItem 側で clampItemSendCount 済みの値を前提とする。
      const sendAllItems = async (): Promise<ItemSendResult> => {
        const count = sendRequest.count;
        let sent = 0;
        let stoppedReason: string | undefined;

        while (sent < count) {
          try {
            if (sent > 0) {
              await wait(sendDelayMs);
            }
            stoppedReason = await sendSingleItem(sent + 1);
            if (stoppedReason !== undefined) {
              break;
            }
            sent += 1;
          } catch {
            stoppedReason = `${sent + 1}回目の送信準備中にエラーが発生しました`;
            break;
          }
        }

        return {
          requested: count,
          sent,
          stoppedReason
        };
      };

      const page = window as GiftItemWindow;
      if (page.twitCastingToolkitSending) {
        return { requested: sendRequest.count, sent: 0, stoppedReason: "前の送信が続いています" };
      }
      if (document.documentElement.dataset.twitCastingToolkitSendGuard !== "true") {
        return {
          requested: sendRequest.count,
          sent: 0,
          stoppedReason: "前の送信が終わってからページを再読み込みしてください"
        };
      }

      page.twitCastingToolkitSending = true;
      try {
        return await sendAllItems();
      } finally {
        delete page.twitCastingToolkitSending;
      }
    }
  });

  if (!result?.result) {
    throw new Error("MAIN world のアイテム送信結果を取得できませんでした");
  }

  return result.result;
};
