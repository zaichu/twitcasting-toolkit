import { getLoggedInUserId } from "./features/itemSender/itemSender";
import { applyCheckboxRuleOnLoad } from "./content/handlers/checkbox";
import "./receiver";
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

const page = window as Window & { twitCastingToolkitLoaded?: boolean };
if (!page.twitCastingToolkitLoaded) {
  page.twitCastingToolkitLoaded = true;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", runOnLoad, { once: true });
  } else {
    runOnLoad();
  }
}
