import { useState, type Dispatch, type SetStateAction } from "react";
import type {
  CheckboxAction,
  CheckboxActionResult,
  CheckboxRule,
  CheckboxState,
  ExtensionSettings
} from "../../extensionTypes";
import { saveCheckboxRule } from "../../storage";
import { sendToTab } from "../popupChrome";
import type { ActiveTab } from "../popupHelpers";

type UseCheckboxOptions = {
  tab: ActiveTab | undefined;
  setError: Dispatch<SetStateAction<string | undefined>>;
};

export const useCheckbox = ({ tab, setError }: UseCheckboxOptions) => {
  const [checkboxBusy, setCheckboxBusy] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [checkboxState, setCheckboxState] = useState<CheckboxState | CheckboxActionResult | null>();
  const [checkboxRule, setCheckboxRule] = useState<CheckboxRule>({
    autoApply: false,
    action: "check"
  });

  const loadCheckboxState = async (activeTab: ActiveTab) => {
    try {
      const state = await sendToTab(activeTab.id, {
        feature: "checkbox",
        type: "get-state"
      });
      setCheckboxState(state ?? null);
    } catch {
      setCheckboxState(null);
    }
  };

  const clearCheckboxState = () => {
    setCheckboxState(undefined);
  };

  const syncRuleFromSettings = (settings: ExtensionSettings, host: string) => {
    setCheckboxRule(settings.checkboxRules[host] ?? { autoApply: false, action: "check" });
  };

  const runCheckboxAction = async (action: CheckboxAction) => {
    if (!tab) {
      return;
    }

    setCheckboxBusy(true);
    setError(undefined);

    try {
      const result = await sendToTab(tab.id, {
        feature: "checkbox",
        type: "run",
        action
      });
      setCheckboxState(result);
    } catch {
      setError("チェックボックス操作に失敗しました。");
    } finally {
      setCheckboxBusy(false);
    }
  };

  const updateCheckboxRule = async (nextRule: CheckboxRule) => {
    if (!tab || savingRule) {
      return;
    }

    const previousRule = checkboxRule;
    setSavingRule(true);
    setError(undefined);
    setCheckboxRule(nextRule);

    try {
      await saveCheckboxRule(tab.host, nextRule);
    } catch {
      setCheckboxRule(previousRule);
      setError("自動適用の設定の保存に失敗しました。");
      return;
    } finally {
      setSavingRule(false);
    }

    if (nextRule.autoApply) {
      try {
        const result = await sendToTab(tab.id, {
          feature: "checkbox",
          type: "apply-rule"
        });
        setCheckboxState(result);
      } catch {
        setError("自動適用の保存後、現在ページへの反映に失敗しました。");
      }
    }
  };

  return {
    checkboxState,
    checkboxRule,
    savingRule,
    checkboxBusy,
    checkboxDisabled: !tab || checkboxBusy,
    loadCheckboxState,
    clearCheckboxState,
    syncRuleFromSettings,
    runCheckboxAction,
    updateCheckboxRule
  };
};
