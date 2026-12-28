import type { CheckboxAction, CheckboxActionResult, CheckboxState } from "../../extensionTypes";

const getCheckboxes = (): HTMLInputElement[] => {
  return Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
};

const emitCheckboxEvents = (checkbox: HTMLInputElement) => {
  checkbox.dispatchEvent(new Event("input", { bubbles: true }));
  checkbox.dispatchEvent(new Event("change", { bubbles: true }));
};

// 親の fieldset が無効なときは disabled 属性だけでは分からない。
const isDisabled = (checkbox: HTMLInputElement): boolean => checkbox.matches(":disabled");

export const getCheckboxState = (): CheckboxState => {
  const checkboxes = getCheckboxes();
  const checked = checkboxes.filter((checkbox) => checkbox.checked).length;
  const disabled = checkboxes.filter(isDisabled).length;

  return {
    total: checkboxes.length,
    checked,
    disabled
  };
};

export const setCheckboxValue = (checkbox: HTMLInputElement, checked: boolean): boolean => {
  if (isDisabled(checkbox) || checkbox.checked === checked) {
    return false;
  }

  checkbox.checked = checked;
  emitCheckboxEvents(checkbox);
  return true;
};

export const runCheckboxAction = (action: CheckboxAction): CheckboxActionResult => {
  const initial = getCheckboxes().map(checkbox => ({ checkbox, checked: checkbox.checked }));

  initial.forEach(({ checkbox, checked }) => {
    setCheckboxValue(checkbox, action === "invert" ? !checked : action === "check");
  });

  return {
    ...getCheckboxState(),
    changed: initial.filter(({ checkbox, checked }) => checkbox.checked !== checked).length
  };
};
