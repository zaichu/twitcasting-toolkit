import type { ExtensionMessage, ExtensionMessageResponseMap } from "../extensionTypes";
import type { ActiveTab } from "./popupHelpers";

const twitCastingUrlPattern = /^https:\/\/([^.]+\.)?twitcasting\.tv\//;

const DEFAULT_ACTION_TITLE = "TwitCasting Toolkit";

// popup を開いた = 回復通知に気づいたとみなし、ツールバーバッジと action titleを
// 既定状態に戻す。一方のaction APIがrejectしても他方の実行や
// 未処理Promise rejectionの発生を妨げないよう、Promise.allSettledでまとめる。
export const resetRecoveryIndicator = async (): Promise<void> => {
  const results = await Promise.allSettled([
    chrome.action.setBadgeText({ text: "" }),
    chrome.action.setTitle({
      title: chrome.runtime.getManifest().action?.default_title ?? DEFAULT_ACTION_TITLE
    })
  ]);

  for (const result of results) {
    if (result.status === "rejected") {
      console.error("[TwitCasting Toolkit] 回復通知インジケーターのリセットに失敗しました", result.reason);
    }
  }
};

export const getActiveTab = async (): Promise<ActiveTab | undefined> => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.id || !tab.url || !twitCastingUrlPattern.test(tab.url)) {
    return undefined;
  }

  return {
    id: tab.id,
    host: new URL(tab.url).host
  };
};

const isMissingReceiver = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("Could not establish connection") ||
    message.includes("Receiving end does not exist")
  );
};

const pendingInjections = new Map<number, Promise<chrome.scripting.InjectionResult[]>>();

export const sendToTab = async <M extends ExtensionMessage>(
  tabId: number,
  message: M
): Promise<ExtensionMessageResponseMap[M["type"]]> => {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    if (!isMissingReceiver(error)) {
      throw error;
    }
    let injection = pendingInjections.get(tabId);
    if (!injection) {
      injection = chrome.scripting.executeScript({
        target: { tabId },
        files: ["assets/receiver.js"]
      }).finally(() => pendingInjections.delete(tabId));
      pendingInjections.set(tabId, injection);
    }
    await injection;

    return chrome.tabs.sendMessage(tabId, message);
  }
};
