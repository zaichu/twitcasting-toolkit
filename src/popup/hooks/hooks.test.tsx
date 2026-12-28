import { describe, expect, it, vi, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useActiveTab } from "./useActiveTab";
import { useCheckbox } from "./useCheckbox";
import { useItemSender } from "./useItemSender";

const setupChrome = (options?: {
  queryResult?: unknown[];
  sendMessage?: (tabId: number, message: unknown) => Promise<unknown>;
  syncSet?: (value: unknown) => Promise<void>;
}) => {
  const query = vi.fn(async () => options?.queryResult ?? []);
  const sendMessage = vi.fn(
    options?.sendMessage ?? (async () => ({ total: 0, checked: 0, disabled: 0 }))
  );
  const syncSet = vi.fn(options?.syncSet ?? (async () => undefined));
  vi.stubGlobal("chrome", {
    tabs: { query, sendMessage },
    scripting: { executeScript: vi.fn(async () => [{ result: { requested: 1, sent: 1 } }]) },
    storage: {
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      sync: { get: vi.fn(async () => ({})), set: syncSet }
    }
  });
  return { query, sendMessage, syncSet };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("popup hooks", () => {
  it("useActiveTab は取得したタブを返す", async () => {
    setupChrome({
      queryResult: [{ id: 7, url: "https://twitcasting.tv/caster1" }]
    });
    const { result } = renderHook(() => useActiveTab());

    let active;
    await act(async () => {
      active = await result.current.refreshTab();
    });

    expect(active).toEqual({ id: 7, host: "twitcasting.tv" });
    expect(result.current.tab).toEqual({ id: 7, host: "twitcasting.tv" });
  });

  it("useCheckbox は取得失敗を未取得と区別し、他のツールのエラーには影響しない", async () => {
    setupChrome({
      sendMessage: async () => {
        throw new Error("no receiver");
      }
    });
    const setError = vi.fn();
    const tab = { id: 1, host: "twitcasting.tv" };
    const { result } = renderHook(() => useCheckbox({ tab, setError }));

    await act(async () => {
      await result.current.loadCheckboxState(tab);
    });

    expect(result.current.checkboxState).toBeNull();
    expect(setError).not.toHaveBeenCalled();
    act(() => result.current.clearCheckboxState());
    expect(result.current.checkboxState).toBeUndefined();
  });

  it("useCheckbox は実行失敗時に busy を戻して案内する", async () => {
    setupChrome({
      sendMessage: async () => {
        throw new Error("run failed");
      }
    });
    const setError = vi.fn();
    const tab = { id: 1, host: "twitcasting.tv" };
    const { result } = renderHook(() => useCheckbox({ tab, setError }));

    await act(async () => {
      await result.current.runCheckboxAction("check");
    });

    expect(result.current.checkboxBusy).toBe(false);
    expect(setError).toHaveBeenCalledWith("チェックボックス操作に失敗しました。");
  });

  it("useItemSender は読み込み失敗時に候補と状態を空にする", async () => {
    let calls = 0;
    setupChrome({
      sendMessage: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            candidates: [{ index: 0, label: "お茶" }],
            pointStatus: { availablePoints: 100 }
          };
        }
        throw new Error("list failed");
      }
    });
    const setError = vi.fn();
    const tab = { id: 1, host: "twitcasting.tv" };
    const { result } = renderHook(() => useItemSender({ tab, setError }));

    await act(async () => {
      await result.current.loadItemCandidates(tab);
    });
    expect(result.current.itemCandidates).toHaveLength(1);

    await act(async () => {
      await result.current.loadItemCandidates(tab);
    });

    expect(result.current.itemCandidates).toEqual([]);
    expect(result.current.selectedItemIndex).toBeUndefined();
    expect(setError).toHaveBeenCalledWith(
      expect.stringContaining("アイテム候補の取得に失敗しました")
    );
  });

  it("再描画前に送信処理を続けて呼んでも一度だけ実行する", async () => {
    setupChrome({
      sendMessage: async () => ({
        candidates: [{ index: 0, label: "お茶", userId: "caster", itemId: "tea" }]
      })
    });
    const tab = { id: 1, host: "twitcasting.tv" };
    const setError = vi.fn();
    const { result } = renderHook(() => useItemSender({ tab, setError }));
    await act(() => result.current.loadItemCandidates());
    await act(async () => {
      await Promise.all([result.current.sendItem(), result.current.sendItem()]);
    });
    expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
  });

  it("useItemSender は通知設定の保存失敗時に元に戻す", async () => {
    setupChrome({
      syncSet: async () => {
        throw new Error("quota exceeded");
      }
    });
    const setError = vi.fn();
    const tab = { id: 1, host: "twitcasting.tv" };
    const { result } = renderHook(() => useItemSender({ tab, setError }));

    await act(async () => {
      await result.current.updatePointRecoveryNotificationEnabled(false);
    });

    expect(result.current.pointRecoveryNotificationEnabled).toBe(true);
    expect(setError).toHaveBeenCalledWith("通知設定の保存に失敗しました。");
  });
});
