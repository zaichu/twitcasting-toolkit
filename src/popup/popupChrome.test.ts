import { afterEach, describe, expect, it, vi } from "vitest";
import { sendToTab } from "./popupChrome";

const MESSAGE = { feature: "checkbox", type: "get-state" } as const;

const setupChrome = (sendMessage: (...args: unknown[]) => Promise<unknown>) => {
  const sendMessageMock = vi.fn(sendMessage);
  const executeScriptMock = vi.fn(async () => []);
  vi.stubGlobal("chrome", {
    tabs: { sendMessage: sendMessageMock },
    scripting: { executeScript: executeScriptMock }
  });
  return { sendMessageMock, executeScriptMock };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sendToTab", () => {
  it("初回成功時は再注入しない", async () => {
    const { sendMessageMock, executeScriptMock } = setupChrome(async () => ({ ok: true }));
    const result = await sendToTab(123, MESSAGE);
    expect(result).toEqual({ ok: true });
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it.each([
    "Could not establish connection. Receiving end does not exist.",
    "Receiving end does not exist."
  ])("受信側不在(%s)では再注入して送り直す", async (message) => {
    const { sendMessageMock, executeScriptMock } = setupChrome(
      (() => {
        let calls = 0;
        return async () => {
          calls += 1;
          if (calls === 1) {
            throw new Error(message);
          }
          return { ok: true };
        };
      })()
    );
    const result = await sendToTab(123, MESSAGE);
    expect(result).toEqual({ ok: true });
    expect(executeScriptMock).toHaveBeenCalledWith({
      target: { tabId: 123 },
      files: ["assets/content.js"]
    });
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
  });

  it("受信側不在以外は再注入せず例外をそのまま返す", async () => {
    const failure = new Error("Permission denied");
    const { sendMessageMock, executeScriptMock } = setupChrome(async () => {
      throw failure;
    });
    await expect(sendToTab(123, MESSAGE)).rejects.toBe(failure);
    expect(executeScriptMock).not.toHaveBeenCalled();
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
  });

  it("相手側例外も再注入せずそのまま返す", async () => {
    const failure = new Error("Listener threw an exception");
    const { sendMessageMock, executeScriptMock } = setupChrome(async () => {
      throw failure;
    });
    await expect(sendToTab(123, MESSAGE)).rejects.toBe(failure);
    expect(executeScriptMock).not.toHaveBeenCalled();
  });
});
