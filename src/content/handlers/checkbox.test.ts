import { beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_KEY } from "../../extensionTypes";
import { applyCheckboxRuleOnLoad } from "./checkbox";

const chromeMock = {
  storage: {
    sync: {
      get: vi.fn()
    }
  }
};

vi.stubGlobal("chrome", chromeMock);

describe("applyCheckboxRuleOnLoad", () => {
  beforeEach(() => {
    chromeMock.storage.sync.get.mockReset().mockResolvedValue({});
    document.body.innerHTML = "";
  });

  it("ルールが無ければチェックボックスに触れない", async () => {
    document.body.innerHTML = '<input type="checkbox">';
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]');

    await applyCheckboxRuleOnLoad();

    expect(checkbox?.checked).toBe(false);
    expect(chromeMock.storage.sync.get).toHaveBeenCalled();
  });

  it("自動適用が無効ならチェックボックスに触れない", async () => {
    chromeMock.storage.sync.get.mockResolvedValue({
      [SETTINGS_KEY]: {
        checkboxRules: { "twitcasting.tv": { autoApply: false, action: "check" } }
      }
    });
    document.body.innerHTML = '<input type="checkbox">';
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]');

    await applyCheckboxRuleOnLoad();

    expect(checkbox?.checked).toBe(false);
  });

  it("自動適用が有効ならルールを適用する", async () => {
    chromeMock.storage.sync.get.mockResolvedValue({
      [SETTINGS_KEY]: {
        checkboxRules: { "twitcasting.tv": { autoApply: true, action: "check" } }
      }
    });
    document.body.innerHTML = '<input type="checkbox">';
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]');

    await applyCheckboxRuleOnLoad();

    expect(checkbox?.checked).toBe(true);
  });
});
