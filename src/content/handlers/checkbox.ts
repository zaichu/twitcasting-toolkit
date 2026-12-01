import type { CheckboxActionResult, ExtensionMessage } from "../../extensionTypes";
import { getCheckboxState, runCheckboxAction } from "../../features/checkbox/checkboxTools";
import { getCheckboxRule } from "../../storage";
import type { ContentMessageHandler, ContentSendResponse } from "./types";

export const applyCheckboxRule = async (): Promise<CheckboxActionResult> => {
  const rule = await getCheckboxRule(window.location.host);

  if (!rule?.autoApply) {
    return {
      ...getCheckboxState(),
      changed: 0
    };
  }

  return runCheckboxAction(rule.action);
};

export const applyCheckboxRuleOnLoad = async (): Promise<void> => {
  const rule = await getCheckboxRule(window.location.host);

  if (!rule?.autoApply) {
    return;
  }

  runCheckboxAction(rule.action);
};

type CheckboxRunMessage = Extract<ExtensionMessage, { feature: "checkbox"; type: "run" }>;

export const handleCheckboxGetState: ContentMessageHandler = (_message, _sender, sendResponse) => {
  sendResponse(getCheckboxState());
  return false;
};

export const handleCheckboxRun = (
  message: CheckboxRunMessage,
  _sender: chrome.runtime.MessageSender,
  sendResponse: ContentSendResponse
): boolean => {
  sendResponse(runCheckboxAction(message.action));
  return false;
};

export const handleCheckboxApplyRule: ContentMessageHandler = (_message, _sender, sendResponse) => {
  applyCheckboxRule().then(sendResponse);
  return true;
};
