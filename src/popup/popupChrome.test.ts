import { afterEach, describe, expect, it, vi } from "vitest";
import { getActiveTab, sendToTab } from "./popupChrome";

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
      files: ["assets/receiver.js"]
    });
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
  });

  it("同じタブの並行した復旧では1回だけ注入して各メッセージを再送する", async () => {
    const { sendMessageMock, executeScriptMock } = setupChrome(async (_tabId, message) => message);
    const missing = new Error("Receiving end does not exist.");
    sendMessageMock.mockRejectedValueOnce(missing).mockRejectedValueOnce(missing);
    const list = { feature: "item-sender", type: "list" } as const;

    const results = await Promise.all([sendToTab(123, MESSAGE), sendToTab(123, list)]);

    expect(executeScriptMock).toHaveBeenCalledTimes(1);
    expect(results).toEqual([MESSAGE, list]);
  });

  it("別タブへの注入は共有せず、失敗したタブでも次の操作で復旧できる", async () => {
    const { sendMessageMock, executeScriptMock } = setupChrome(async () => ({ ok: true }));
    const missing = new Error("Receiving end does not exist.");
    sendMessageMock.mockRejectedValueOnce(missing).mockRejectedValueOnce(missing);
    const failure = new Error("Injection failed");
    executeScriptMock.mockRejectedValueOnce(failure);

    const results = await Promise.allSettled([sendToTab(123, MESSAGE), sendToTab(456, MESSAGE)]);
    expect(results[0]).toEqual({ status: "rejected", reason: failure });
    expect(results[1].status).toBe("fulfilled");

    sendMessageMock.mockRejectedValueOnce(missing);
    await expect(sendToTab(123, MESSAGE)).resolves.toEqual({ ok: true });
    expect(executeScriptMock).toHaveBeenCalledTimes(3);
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

describe("getActiveTab", () => {
  const setupQuery = (tabs: unknown[]) => {
    const queryMock = vi.fn(async () => tabs);
    vi.stubGlobal("chrome", { tabs: { query: queryMock } });
    return queryMock;
  };

  it("タブが無ければ undefined を返す", async () => {
    setupQuery([]);
    await expect(getActiveTab()).resolves.toBeUndefined();
  });

  it("id が無ければ undefined を返す", async () => {
    setupQuery([{ url: "https://twitcasting.tv/caster123", active: true }]);
    await expect(getActiveTab()).resolves.toBeUndefined();
  });

  it("url が無ければ undefined を返す", async () => {
    setupQuery([{ id: 7, active: true }]);
    await expect(getActiveTab()).resolves.toBeUndefined();
  });

  it("TwitCasting 以外では undefined を返す", async () => {
    setupQuery([{ id: 7, url: "https://example.com/live", active: true }]);
    await expect(getActiveTab()).resolves.toBeUndefined();
  });

  it("https 以外では undefined を返す", async () => {
    setupQuery([{ id: 7, url: "http://twitcasting.tv/caster123", active: true }]);
    await expect(getActiveTab()).resolves.toBeUndefined();
  });

  it("TwitCasting のタブでは id と host を返す", async () => {
    setupQuery([{ id: 123, url: "https://twitcasting.tv/caster123", active: true }]);
    await expect(getActiveTab()).resolves.toEqual({ id: 123, host: "twitcasting.tv" });
  });

  it("サブドメイン付きでも id と host を返す", async () => {
    setupQuery([{ id: 9, url: "https://live.twitcasting.tv/caster123", active: true }]);
    await expect(getActiveTab()).resolves.toEqual({ id: 9, host: "live.twitcasting.tv" });
  });
});
