import { handleMessage } from "./content/handlers/router";

// 拡張機能の更新で受信先が変わった場合は、同じページでも登録し直す。
const page = window as Window & { twitCastingToolkitReceiver?: typeof chrome.runtime.onMessage };
if (page.twitCastingToolkitReceiver !== chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener(handleMessage);
  page.twitCastingToolkitReceiver = chrome.runtime.onMessage;
}
