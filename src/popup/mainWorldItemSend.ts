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
      const resultTimeoutMs = 10000;
      const targetError = "配信者が変わったか、表示中の配信者を確認できません";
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

      const matchesBroadcaster = (): boolean => {
        const content = document.querySelector<HTMLMetaElement>('meta[name="tc-page-variables"]')?.content;
        try {
          const headers = document.querySelectorAll<HTMLElement>(".tw-user-header[data-user-id]");
          const userId = (content && JSON.parse(content)?.broadcaster_id) ?? headers[0]?.dataset.userId;
          const target = document.querySelector<HTMLElement>("#tw-item-window")?.dataset.targetUserId;
          return userId === sendRequest.userId &&
            (target === undefined || target === userId) &&
            Array.from(headers).every(header => header.dataset.userId === userId);
        } catch {
          return false;
        }
      };

      let cancelled = false;
      const getStopReason = (): string | undefined => {
        if (cancelled) {
          return "送信を中止しました。直前のアイテムは送信済みの可能性があります";
        }
        if (!matchesBroadcaster()) {
          return targetError;
        }
        const notices = document.querySelectorAll<HTMLElement>("#tw-item-window-data, .tw-snackbar, [role=alert]");
        for (const notice of notices) {
          if (!isVisibleElement(notice)) {
            continue;
          }
          const text = (notice.innerText ?? notice.textContent ?? "").trim();
          if (/必要なポイントが不足しています(?:[。！!]|\s*$)/m.test(text) || /^ポイントが不足しています。$/m.test(text)) {
            return insufficientPointsMessage;
          }
          if (/^通信に失敗しました。$/m.test(text)) {
            return "通信に失敗しました。直前のアイテムは送信済みの可能性があります";
          }
          if (/(?:配信|ライブ)[がは]終了しました(?:[。！!]|\s*$)/m.test(text)) {
            return "配信が終了しました。";
          }
        }
        return undefined;
      };

      const waitForSendButton = async (): Promise<HTMLElement | string> => {
        const startedAt = Date.now();
        while (Date.now() - startedAt <= sendButtonTimeoutMs) {
          const reason = getStopReason();
          if (reason) {
            return reason;
          }
          const button = getPointSendButton();
          if (button) {
            return button;
          }
          await wait(sendButtonPollMs);
        }
        return "ポイント送信ボタンが表示されませんでした";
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
        if (!itemAnchor || !prepareClick(itemAnchor, () => matchesItemAnchor(itemAnchor) && !getStopReason())) {
          return false;
        }
        itemAnchor.click();
        return true;
      };

      const onCancel = (event: Event) => {
        const target = event.target;
        if (!event.isTrusted || !(target instanceof Element)) return;
        if (event.type === "click") {
          const control = target.closest("button, a, input, [role=button]");
          if (!control) return;
          const labels = [
            control.getAttribute("aria-label"),
            control.getAttribute("title"),
            control instanceof HTMLInputElement ? control.value : control.textContent
          ];
          if (!labels.some(label => /^(閉じる|中止|キャンセル|送信を中止)$/.test(label?.trim() ?? ""))) return;
        } else if (!(target instanceof HTMLDialogElement)) {
          return;
        }
        const scope = target.closest("#gift_form, .tw-item-send-post, dialog, [role=dialog], #tw-item-window-data");
        const button = scope?.querySelector<HTMLElement>("#messagelink");
        if (button && matchesSendForm(button)) cancelled = true;
      };

      type ClickedButton = { button: HTMLElement; wasDisabled: boolean };

      const waitForResult = async (
        { button, wasDisabled }: ClickedButton,
        attempt: number
      ): Promise<string | undefined> => {
        const start = performance.now();
        const sendWindow = button.closest(".tw-item-send-post, dialog, [role=dialog], #tw-item-window-data");
        let wake: () => void;
        const observer = new MutationObserver(() => wake());
        const observeButton = () => {
          observer.disconnect();
          observer.observe(button, { attributeFilter: ["aria-disabled", "disabled"] });
          // フォームごとの差し替えも拾い、配信ページ全体の更新は監視しない。
          for (let parent = button.parentNode; parent; parent = parent.parentNode) {
            observer.observe(parent, { childList: true });
          }
        };
        try {
          observeButton();
          while (true) {
            const reason = getStopReason();
            if (reason) {
              return reason;
            }
            const elapsed = performance.now() - start;
            if (!button.isConnected) {
              const next = document.querySelector<HTMLElement>("#gift_form #messagelink");
              if (next && !matchesSendForm(next)) {
                return "送信先またはアイテムが変更されました";
              }
              if (next && isDisabledElement(next)) {
                button = next;
                observeButton();
              }
            }
            // 同じ画面での再有効化は失敗。画面ごと新しくなった場合は次の送信の準備完了。
            if (button.isConnected && isDisabledElement(button)) {
              wasDisabled = true;
            } else if (!button.isConnected || (sendWindow && !sendWindow.isConnected)) {
              if (attempt === sendRequest.count || elapsed >= sendDelayMs) {
                return undefined;
              }
            } else if (wasDisabled) {
              return `${attempt}回目の通信に失敗しました`;
            }
            if (elapsed >= resultTimeoutMs) {
              return `${attempt}回目の送信結果を確認できませんでした。送信済みの可能性があります`;
            }
            const remaining = (button.isConnected ? resultTimeoutMs : sendDelayMs) - elapsed;
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, Math.min(50, Math.ceil(remaining)));
              wake = () => {
                window.clearTimeout(timer);
                resolve();
              };
            });
          }
        } finally {
          observer.disconnect();
        }
      };

      const sendSingleItem = async (attempt: number): Promise<ClickedButton | string> => {
        const reason = getStopReason();
        if (reason) {
          return reason;
        }
        if (!openGiftWindow()) {
          return getStopReason() ?? "選択した送信先とアイテムに一致する送信画面を開けませんでした";
        }

        const button = await waitForSendButton();
        if (typeof button === "string") {
          return button;
        }
        const priceIncreased = () => {
          if (typeof sendRequest.point !== "number") return false;
          const amount = button.closest("#gift_form")?.querySelector<HTMLElement>(".tw-item-list-item-amount");
          if (!amount || !isVisibleElement(amount)) return false;
          const price = (amount.innerText ?? amount.textContent ?? "").replace(/,/g, "").match(/\d+/);
          return !!price && Number(price[0]) > sendRequest.point;
        };
        const canSend = () =>
          isVisibleElement(button) &&
          matchesSendForm(button) &&
          !priceIncreased() &&
          !button.closest('[data-sendable="false"]') &&
          !getStopReason();
        if (!prepareClick(button, canSend)) {
          if (priceIncreased()) {
            return "選択時より単価が上がったため停止しました";
          }
          return getStopReason() ?? (button.closest('[data-sendable="false"]')
            ? "現在このアイテムは送信できません"
            : "送信画面の送信先とアイテムが選択内容に一致することを確認できませんでした");
        }
        try {
          button.click();
        } catch {
          return `${attempt}回目の操作中にエラーが発生しました。送信ボタンが押された可能性があります`;
        }
        return { button, wasDisabled: isDisabledElement(button) };
      };

      const sendAllItems = async (): Promise<ItemSendResult> => {
        const count = sendRequest.count;
        let sent = 0;
        let stoppedReason: string | undefined;
        while (sent < count) {
          try {
            const clicked = await sendSingleItem(sent + 1);
            if (typeof clicked === "string") {
              stoppedReason = clicked;
              break;
            }
            sent += 1;
            stoppedReason = await waitForResult(clicked, sent);
            if (stoppedReason) {
              break;
            }
          } catch {
            stoppedReason = "送信操作中にエラーが発生しました";
            break;
          }
        }
        return { requested: count, sent, stoppedReason };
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
      document.addEventListener("click", onCancel, true);
      document.addEventListener("cancel", onCancel, true);
      try {
        return await sendAllItems();
      } finally {
        document.removeEventListener("click", onCancel, true);
        document.removeEventListener("cancel", onCancel, true);
        delete page.twitCastingToolkitSending;
      }
    }
  });

  if (!result?.result) {
    throw new Error("MAIN world のアイテム送信結果を取得できませんでした");
  }

  return result.result;
};
