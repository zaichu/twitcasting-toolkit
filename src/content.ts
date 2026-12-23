import { getLoggedInUserId } from "./features/itemSender/itemSender";
import { applyCheckboxRuleOnLoad } from "./content/handlers/checkbox";
import { handleMessage } from "./content/handlers/router";
import { getStoredLoggedInUserId, saveLoggedInUserId } from "./storage";

export const saveLoggedInUserIdIfPresent = async (): Promise<void> => {
  const userId = getLoggedInUserId();

  if (!userId) {
    return;
  }

  if ((await getStoredLoggedInUserId()) === userId) {
    return;
  }

  await saveLoggedInUserId(userId);
};

const runOnLoad = (): void => {
  void applyCheckboxRuleOnLoad();
  void saveLoggedInUserIdIfPresent();
};

// 拡張機能の更新で受信先が変わった場合は、同じページでも登録し直す。
const page = window as Window & { twitCastingToolkitReceiver?: typeof chrome.runtime.onMessage };
if (page.twitCastingToolkitReceiver !== chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener(handleMessage);
  page.twitCastingToolkitReceiver = chrome.runtime.onMessage;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", runOnLoad, { once: true });
  } else {
    runOnLoad();
  }
}
