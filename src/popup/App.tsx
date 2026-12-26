import { useEffect, useState } from "react";
import { getSettings } from "../storage";
import { resetRecoveryIndicator } from "./popupChrome";
import type { ExtensionSettings } from "../extensionTypes";
import type { ActiveTab, Tool } from "./popupHelpers";
import { useActiveTab } from "./hooks/useActiveTab";
import { useCheckbox } from "./hooks/useCheckbox";
import { useItemSender } from "./hooks/useItemSender";
import { CheckboxPanel } from "./components/CheckboxPanel";
import { ItemSenderPanel } from "./components/ItemSenderPanel";

export const App = () => {
  const [activeTool, setActiveTool] = useState<Tool>("item-sender");
  const [error, setError] = useState<string>();
  const [settingsStatus, setSettingsStatus] = useState<"loading" | "ready" | "failed">("loading");
  const { tab, refreshTab } = useActiveTab();
  const checkbox = useCheckbox({ tab, setError });
  const itemSender = useItemSender({ tab, setError });

  const loadSettings = async (): Promise<ExtensionSettings | undefined> => {
    try {
      return await getSettings();
    } catch {
      setSettingsStatus("failed");
      return undefined;
    }
  };

  const refreshActiveTab = async () => refreshTab();

  const clearPopupState = () => {
    checkbox.clearCheckboxState();
    itemSender.clearItemState();
  };

  const syncSettings = (settings: ExtensionSettings, activeTab: ActiveTab | undefined) => {
    itemSender.syncNotificationSetting(settings.pointRecoveryNotificationEnabled);
    if (activeTab) {
      checkbox.syncRuleFromSettings(settings, activeTab.host);
    }
    setSettingsStatus("ready");
  };

  const refresh = async () => {
    setError(undefined);

    const settings = await loadSettings();
    const activeTab = await refreshActiveTab();

    if (settings) {
      syncSettings(settings, activeTab);
    }

    if (!activeTab) {
      clearPopupState();
      return;
    }

    await checkbox.loadCheckboxState(activeTab);
  };

  useEffect(() => {
    void refresh();
    void resetRecoveryIndicator();
  }, []);

  useEffect(() => {
    if (activeTool === "item-sender" && tab) {
      void itemSender.loadItemCandidates();
    }
  }, [activeTool, tab?.id]);

  return (
    <main className="popup-shell">
      <header className="header">
        <span className="brand-mark" aria-hidden="true" />
        <div>
          <h1>TwitCasting Toolkit</h1>
          <p>{tab?.host ?? "TwitCasting ページのみ対応"}</p>
        </div>
      </header>

      <nav className="tabs" aria-label="ツール">
        <button
          type="button"
          className={activeTool === "checkbox" ? "selected" : ""}
          onClick={() => setActiveTool("checkbox")}
        >
          チェック
        </button>
        <button
          type="button"
          className={activeTool === "item-sender" ? "selected" : ""}
          onClick={() => setActiveTool("item-sender")}
        >
          アイテム
        </button>
      </nav>

      {settingsStatus === "failed" && (
        <p className="status error">設定を読み込めませんでした。開き直してください。</p>
      )}
      {error && <p className="status error">{error}</p>}

      {activeTool === "checkbox" ? (
        <CheckboxPanel
          tab={tab}
          settingsReady={settingsStatus === "ready" && !checkbox.savingRule}
          checkboxDisabled={checkbox.checkboxDisabled}
          checkboxState={checkbox.checkboxState}
          checkboxRule={checkbox.checkboxRule}
          onRunAction={(action) => void checkbox.runCheckboxAction(action)}
          onUpdateRule={(nextRule) => void checkbox.updateCheckboxRule(nextRule)}
        />
      ) : (
        <ItemSenderPanel
          tab={tab}
          settingsReady={settingsStatus === "ready"}
          itemSender={itemSender}
        />
      )}
    </main>
  );
};
