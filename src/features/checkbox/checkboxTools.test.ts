import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCheckboxState, runCheckboxAction, setCheckboxValue } from "./checkboxTools";

describe("checkboxTools", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    window.history.replaceState({}, "", "/example");
  });

  it("counts checkbox state", () => {
    document.body.innerHTML = `
      <input type="checkbox" checked />
      <input type="checkbox" />
      <input type="checkbox" disabled />
      <input type="text" />
    `;

    expect(getCheckboxState()).toMatchObject({
      total: 3,
      checked: 1,
      disabled: 1
    });
  });

  it("無効な fieldset の中は無効として数え、変更しない", () => {
    document.body.innerHTML = '<fieldset disabled><input type="checkbox" /></fieldset>';
    const checkbox = document.querySelector<HTMLInputElement>("input")!;
    const onChange = vi.fn();
    checkbox.addEventListener("change", onChange);

    expect(runCheckboxAction("check")).toEqual({ total: 1, checked: 0, disabled: 1, changed: 0 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(["check", "uncheck", "invert"] as const)("%s で aria-disabled の欄を数えて変更しない", (action) => {
    document.body.innerHTML = '<input type="checkbox" aria-disabled="true">';
    const checkbox = document.querySelector("input")!;
    const checked = action === "uncheck";
    checkbox.checked = checked;
    const onEvent = vi.fn();
    checkbox.addEventListener("input", onEvent);
    checkbox.addEventListener("change", onEvent);

    expect(runCheckboxAction(action)).toMatchObject({ disabled: 1, changed: 0 });
    expect(checkbox.checked).toBe(checked);
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("changes enabled checkboxes and emits input/change events", () => {
    document.body.innerHTML = '<input type="checkbox" />';
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]');

    if (!checkbox) {
      throw new Error("checkbox was not rendered");
    }

    const onInput = vi.fn();
    const onChange = vi.fn();
    checkbox.addEventListener("input", onInput);
    checkbox.addEventListener("change", onChange);

    expect(setCheckboxValue(checkbox, true)).toBe(true);
    expect(checkbox.checked).toBe(true);
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("does not change disabled checkboxes", () => {
    document.body.innerHTML = '<input type="checkbox" disabled />';
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]');

    if (!checkbox) {
      throw new Error("checkbox was not rendered");
    }

    expect(setCheckboxValue(checkbox, true)).toBe(false);
    expect(checkbox.checked).toBe(false);
  });

  it("すべて選択に子2件が連動しても開始時の値から反転する", () => {
    document.body.innerHTML = '<input type="checkbox">'.repeat(3);
    const [parent, ...children] = document.querySelectorAll("input");
    parent.addEventListener("change", () => {
      children.forEach(child => { child.checked = parent.checked; });
    });
    children.forEach(child => child.addEventListener("change", () => {
      parent.checked = children.every(input => input.checked);
    }));

    expect(runCheckboxAction("invert")).toMatchObject({ changed: 3, checked: 3 });
    expect(runCheckboxAction("invert")).toMatchObject({ changed: 3, checked: 0 });
  });

  it("一部選択の親が子の後にあっても反転した子の選択を上書きしない", () => {
    document.body.innerHTML = `
      <input type="checkbox" id="a" checked>
      <input type="checkbox" id="b">
      <input type="checkbox" aria-controls="a b">
    `;
    const [a, b, parent] = document.querySelectorAll("input");
    parent.indeterminate = true;
    parent.addEventListener("change", () => {
      a.checked = b.checked = parent.checked;
    });
    for (const child of [a, b]) {
      child.addEventListener("change", () => {
        parent.checked = a.checked && b.checked;
        parent.indeterminate = a.checked !== b.checked;
      });
    }

    expect(runCheckboxAction("invert")).toMatchObject({ changed: 2, checked: 1 });
    expect([a.checked, b.checked]).toEqual([false, true]);
    expect(parent.indeterminate).toBe(true);
  });

  it("ページ側が変更を戻したチェック欄は変更件数に含めない", () => {
    document.body.innerHTML = '<input type="checkbox">';
    const checkbox = document.querySelector("input")!;
    checkbox.addEventListener("change", () => { checkbox.checked = false; });

    expect(runCheckboxAction("invert")).toMatchObject({ changed: 0, checked: 0 });
  });

  it("runs bulk checkbox actions", () => {
    document.body.innerHTML = `
      <input type="checkbox" checked />
      <input type="checkbox" />
      <input type="checkbox" disabled />
    `;

    expect(runCheckboxAction("invert")).toMatchObject({
      total: 3,
      checked: 1,
      disabled: 1,
      changed: 2
    });

    expect(runCheckboxAction("check")).toMatchObject({
      total: 3,
      checked: 2,
      disabled: 1,
      changed: 1
    });
  });
});
