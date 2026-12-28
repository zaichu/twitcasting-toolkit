import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import { POINT_RECOVERY_SNAPSHOT_KEY, SETTINGS_KEY, type ExtensionSettings } from "../extensionTypes";
import { parsePointRecoverySnapshotFromHtml } from "../features/pointRecovery/pointRecoveryNotifier";

type ChromeMock = {
  tabs: { query: ReturnType<typeof vi.fn>; sendMessage: ReturnType<typeof vi.fn> };
  scripting: { executeScript: ReturnType<typeof vi.fn> };
  storage: {
    sync: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
    onChanged: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
  };
  action: { setBadgeText: ReturnType<typeof vi.fn>; setTitle: ReturnType<typeof vi.fn> };
  runtime: { getManifest: ReturnType<typeof vi.fn> };
};

const TWITCASTING_TAB = { id: 123, url: "https://twitcasting.tv/caster123", active: true };

const CHECKBOX_STATE = {
  total: 3,
  checked: 1,
  disabled: 0
};

const CANDIDATE_A = { index: 0, label: "お茶", point: 50, userId: "caster", itemId: "tea" };
const CANDIDATE_B = { index: 1, label: "ケーキ", point: 100, userId: "caster", itemId: "cake" };

const createChromeMock = (): ChromeMock => ({
  tabs: { query: vi.fn(), sendMessage: vi.fn() },
  scripting: { executeScript: vi.fn() },
  storage: {
    sync: { get: vi.fn(), set: vi.fn() },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() }
  },
  action: { setBadgeText: vi.fn(), setTitle: vi.fn() },
  runtime: { getManifest: vi.fn() }
});

let chromeMock: ChromeMock;

const setupPopup = (options?: {
  tab?: { id: number; url?: string } | null;
  settings?: ExtensionSettings;
  // biome-ignore lint/suspicious/noExplicitAny: テスト用モックの戻り値
  checkboxState?: any;
  // biome-ignore lint/suspicious/noExplicitAny: テスト用モックの戻り値
  listResult?: any;
  listImplementation?: (tabId: number, message: { feature: string; type: string }) => unknown;
  // biome-ignore lint/suspicious/noExplicitAny: テスト用モックの戻り値
  executeScriptResult?: any;
}) => {
  const tab = options?.tab === undefined ? TWITCASTING_TAB : options.tab;
  chromeMock.tabs.query.mockResolvedValue(tab ? [tab] : []);
  chromeMock.storage.sync.get.mockResolvedValue(
    options?.settings ? { [SETTINGS_KEY]: options.settings } : {}
  );
  chromeMock.storage.sync.set.mockResolvedValue(undefined);
  chromeMock.action.setBadgeText.mockResolvedValue(undefined);
  chromeMock.action.setTitle.mockResolvedValue(undefined);
  chromeMock.runtime.getManifest.mockReturnValue({
    action: { default_title: "TwitCasting Toolkit" }
  });
  const listResult = options?.listResult ?? {
    candidates: []
  };
  chromeMock.tabs.sendMessage.mockImplementation(async (_tabId, message) => {
    if (options?.listImplementation) {
      return options.listImplementation(
        _tabId as number,
        message as { feature: string; type: string }
      );
    }
    const typed = message as { feature: string; type: string };
    if (typed.feature === "checkbox" && typed.type === "get-state") {
      return options?.checkboxState ?? CHECKBOX_STATE;
    }
    if (typed.feature === "item-sender" && typed.type === "list") {
      return listResult;
    }
    throw new Error(`unexpected message: ${JSON.stringify(message)}`);
  });
  chromeMock.scripting.executeScript.mockResolvedValue(
    options?.executeScriptResult !== undefined
      ? [{ result: options.executeScriptResult }]
      : [{ result: { requested: 1, sent: 1 } }]
  );
  vi.stubGlobal("chrome", chromeMock as unknown as typeof chrome);
};

beforeEach(() => {
  chromeMock = createChromeMock();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("popup 表示の characterization", () => {
  it.each([
    { reason: "TwitCasting 以外の URL", tab: { id: 7, url: "https://example.com/live" } },
    { reason: "URL を取得できないタブ", tab: { id: 7 } }
  ])("$reason は対象外と表示し、ページを操作しない", async ({ tab }) => {
    setupPopup({ tab });
    render(<App />);

    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: /無料コイン回復通知/ })).toBeEnabled()
    );
    expect(screen.getByText(/TwitCasting ページのみ対応/)).toBeInTheDocument();
    const listbox = screen.getByRole("listbox", { name: "アイテム" });
    expect(within(listbox).queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "再試行" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /実行/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "最大" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "チェック" }));
    const bulkActions = screen.getByLabelText("一括操作");
    const actionButtons = within(bulkActions).getAllByRole("button");
    expect(actionButtons).toHaveLength(3);
    for (const button of actionButtons) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole("checkbox", { name: /このホストで自動適用/ })).toBeDisabled();
    expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
    expect(chromeMock.scripting.executeScript).not.toHaveBeenCalled();
  });

  it("TwitCasting のサブドメインでも現在のタブから状態と候補を取得し、同じタブに送信する", async () => {
    const tab = { id: 42, url: "https://live.twitcasting.tv/caster" };
    setupPopup({ tab, listResult: { candidates: [CANDIDATE_A] } });
    render(<App />);

    await screen.findByRole("option");
    expect(chromeMock.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(tab.id, {
      feature: "checkbox",
      type: "get-state"
    });
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(tab.id, {
      feature: "item-sender",
      type: "list"
    });

    const execute = screen.getByRole("button", { name: /実行/ });
    fireEvent.click(execute);
    await waitFor(() => expect(execute).toBeEnabled());
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: tab.id }, world: "MAIN" })
    );
  });

  it("2. 候補0件のとき一覧は空で再試行でき実行は押せない", async () => {
    setupPopup({
      listResult: { candidates: [] }
    });
    render(<App />);

    const listbox = await screen.findByRole("listbox", { name: "アイテム" });
    await screen.findByRole("button", { name: "再試行" });
    expect(within(listbox).queryAllByRole("option")).toHaveLength(0);
    expect(screen.queryByText(/取得に失敗/)).toBeNull();
    expect(screen.getByRole("button", { name: "再試行" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /実行/ })).toBeDisabled();
  });

  it.each(["取得に失敗", "時間切れ"])("一覧に%sの理由を表示し、再試行で候補に戻る", async (fetchError) => {
    setupPopup({ listResult: { candidates: [], fetchError } });
    render(<App />);
    const list = within(screen.getByRole("listbox"));
    await list.findByText(fetchError);
    expect(screen.queryByText(/0 件の候補/)).toBeNull();
    expect(screen.getByRole("button", { name: /実行/ })).toBeDisabled();

    chromeMock.tabs.sendMessage.mockResolvedValueOnce({ candidates: [CANDIDATE_A, CANDIDATE_B] });
    fireEvent.click(list.getByRole("button", { name: "再試行" }));
    expect(await list.findAllByRole("option")).toHaveLength(2);
    expect(screen.queryByText(fetchError)).toBeNull();
  });

  it("2b. 候補取得が失敗応答のときエラー表示し再試行できる", async () => {
    setupPopup({
      listResult: { candidates: [], error: "一覧の取得に失敗しました" }
    });
    render(<App />);

    expect(await within(screen.getByRole("listbox")).findByText(/取得に失敗/)).toBeInTheDocument();
    expect(screen.queryByText(/0 件の候補/)).toBeNull();
    expect(screen.getByRole("button", { name: "再試行" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /実行/ })).toBeDisabled();
  });

  it("3. 候補があるとき一覧表示され先頭が選択状態になる", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A, CANDIDATE_B],
        pointStatus: { availablePoints: 500 }
      }
    });
    render(<App />);

    // 読み込み完了(件数表示の更新)を待ってから一覧をassertする
    expect(await screen.findByText("2 件の候補を検出")).toBeInTheDocument();
    const listbox = screen.getByRole("listbox", { name: "アイテム" });
    const first = within(listbox).getByRole("option", { name: /お茶/ });
    const second = within(listbox).getByRole("option", { name: /ケーキ/ });
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(second).toHaveAttribute("aria-selected", "false");

    // 2件目を押すと選択が移る(選択配線が生きていることの裏付け)
    fireEvent.click(second);
    expect(first).toHaveAttribute("aria-selected", "false");
    expect(second).toHaveAttribute("aria-selected", "true");
  });

  it("一覧の順序が変わっても選んだ送信先とアイテムに指定回数を送る", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A, CANDIDATE_B],
        pointStatus: { availablePoints: 500 }
      }
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("option", { name: /ケーキ/ }));
    fireEvent.click(screen.getByRole("button", { name: "最大" }));
    fireEvent.click(screen.getByRole("button", { name: "チェック" }));
    chromeMock.tabs.sendMessage.mockResolvedValueOnce({
      candidates: [{ ...CANDIDATE_B, index: 0 }, { ...CANDIDATE_A, index: 1 }]
    });
    fireEvent.click(screen.getByRole("button", { name: "アイテム" }));
    const execute = screen.getByRole("button", { name: /実行/ });
    await waitFor(() => expect(execute).toBeEnabled());
    fireEvent.click(execute);
    await waitFor(() => expect(execute).toBeEnabled());
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ args: [{ userId: "caster", itemId: "cake", count: 5 }] })
    );
  });

  it.each([
    { ...CANDIDATE_A, userId: "other" },
    { ...CANDIDATE_B, index: 0 }
  ])("$userId / $itemId に置き換わったら選び直すまで送らない", async (replacement) => {
    setupPopup({ listResult: { candidates: [CANDIDATE_A], pointStatus: { availablePoints: 500 } } });
    render(<App />);
    await screen.findByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "最大" }));
    fireEvent.click(screen.getByRole("button", { name: "チェック" }));
    chromeMock.tabs.sendMessage.mockResolvedValue({ candidates: [replacement] });
    fireEvent.click(screen.getByRole("button", { name: "アイテム" }));
    await waitFor(() => expect(screen.getByRole("option")).toBeEnabled());
    const execute = screen.getByRole("button", { name: /実行/ });
    expect(screen.queryByRole("option", { selected: true })).toBeNull();
    expect(execute).toBeDisabled();
    fireEvent.click(execute);
    expect(chromeMock.scripting.executeScript).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("option"));
    expect(execute).toBeEnabled();
    expect(screen.getByRole("spinbutton")).toHaveValue(1);
  });

  it("4a. ポイントサマリーに所有ポイントと消費が反映される", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A],
        pointStatus: { availablePoints: 32, ownedPoints: 2, paidPoints: 0 }
      }
    });
    render(<App />);

    await screen.findByRole("option", { name: /お茶/ });
    const summary = screen.getByLabelText("ポイント情報");
    expect(within(summary).getByText("2 pt")).toBeInTheDocument();
    expect(within(summary).getByText("0 pt")).toBeInTheDocument();
    expect(within(summary).getByText("50 pt/回")).toBeInTheDocument();
  });

  it("4b. 所有ポイント不明時は利用可能/不明/-にフォールバックする", async () => {
    setupPopup({
      listResult: {
        candidates: [{ index: 0, label: "ポイントなしアイテム" }],
        pointStatus: { availablePoints: 32 }
      }
    });
    render(<App />);

    // ポイント反映(読み込み完了)を待ってからサマリーをassertする
    expect(await screen.findByText("32 pt")).toBeInTheDocument();
    const summary = screen.getByLabelText("ポイント情報");
    expect(within(summary).getByText("利用可能")).toBeInTheDocument();
    expect(within(summary).getByText("32 pt")).toBeInTheDocument();
    expect(within(summary).getByText("不明")).toBeInTheDocument();
    expect(within(summary).getByText("-")).toBeInTheDocument();
  });

  it("開いたまま同じ利用者の新しい残高だけで最大回数を更新する", async () => {
    setupPopup({
      listResult: {
        viewerId: "viewer1",
        observedAt: 1000,
        candidates: [CANDIDATE_A],
        pointStatus: {
          ownedPoints: 340, availablePoints: 340, paidPoints: 50,
          pointRecovery: { remainingText: "あと1分で", recoveredPoints: 500 }
        }
      }
    });
    const { unmount } = render(<App />);
    await screen.findByLabelText("ポイント回復予定");
    const requests = chromeMock.tabs.sendMessage.mock.calls.length;
    const listener = chromeMock.storage.onChanged.addListener.mock.calls.at(-1)?.[0];
    const update = (userId: string, observedAt: number, points: number, area = "local") => {
      const newValue = { userId, observedAt, ownedPoints: points, availablePoints: points, hasPendingRecovery: false };
      act(() => listener?.({ [POINT_RECOVERY_SNAPSHOT_KEY]: { newValue } }, area));
    };
    const maximum = () => {
      fireEvent.click(screen.getByRole("button", { name: "最大" }));
      return screen.getByRole("spinbutton");
    };
    update("caster", 2000, 900);
    update("viewer1", 2000, 900, "sync");
    update("viewer1", 1000, 900);
    expect(maximum()).toHaveValue(6);
    update("viewer1", 2000, 500);
    update("viewer1", 1500, 400);
    expect(maximum()).toHaveValue(10);
    expect(screen.getByLabelText("ポイント情報")).toHaveTextContent(/500 pt.*50 pt/);
    expect(screen.queryByLabelText("ポイント回復予定")).toBeNull();
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledTimes(requests);
    unmount();
    expect(chromeMock.storage.onChanged.removeListener).toHaveBeenCalledWith(listener);
  });

  it("満タンのページに人数と回復の説明があっても残高と最大回数を更新する", async () => {
    setupPopup({
      listResult: {
        viewerId: "viewer1", observedAt: 1000, candidates: [CANDIDATE_A],
        pointStatus: {
          availablePoints: 20,
          pointRecovery: { remainingText: "あと5分で", recoveredPoints: 100 }
        }
      }
    });
    render(<App />);
    await screen.findByLabelText("ポイント回復予定");
    const html = "<p>利用可能ポイント 100 pt</p><p>あと3人</p><p>無料コインは時間とともに回復します</p>";
    const newValue = parsePointRecoverySnapshotFromHtml(html, "viewer1", 2000);
    const listener = chromeMock.storage.onChanged.addListener.mock.calls.at(-1)?.[0];
    act(() => listener({ [POINT_RECOVERY_SNAPSHOT_KEY]: { newValue } }, "local"));
    expect(screen.getByLabelText("ポイント情報")).toHaveTextContent(/100 pt/);
    expect(screen.queryByLabelText("ポイント回復予定")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "最大" }));
    expect(screen.getByRole("spinbutton")).toHaveValue(2);
  });

  it("所有ポイントだけのページでも回復分を利用可能ポイントに反映して最大回数を更新する", async () => {
    setupPopup({
      listResult: {
        viewerId: "viewer1",
        observedAt: 1000,
        candidates: [{ ...CANDIDATE_A, point: 30 }],
        pointStatus: {
          ownedPoints: 2, availablePoints: 32,
          pointRecovery: { remainingText: "あと1分で", recoveredPoints: 102 }
        }
      }
    });
    render(<App />);
    await screen.findByLabelText("ポイント回復予定");
    const requests = chromeMock.tabs.sendMessage.mock.calls.length;
    const listener = chromeMock.storage.onChanged.addListener.mock.calls.at(-1)?.[0];
    const html = `<ul class="tw-point-having-props-display"><li>
      <span class="tw-point-having-props-display__name">ポイント</span>
      <span class="tw-point-having-props-display__amount">102</span>
    </li></ul>`;
    const newValue = parsePointRecoverySnapshotFromHtml(html, "viewer1", 2000);
    act(() => listener({ [POINT_RECOVERY_SNAPSHOT_KEY]: { newValue } }, "local"));
    expect(screen.getByLabelText("ポイント情報")).toHaveTextContent(/102 pt/);
    expect(screen.queryByLabelText("ポイント回復予定")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "最大" }));
    expect(screen.getByRole("spinbutton")).toHaveValue(4);
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledTimes(requests);
  });

  it("以前の所有ポイントが不明なら所有だけの更新後に古い最大回数を使わない", async () => {
    setupPopup({
      listResult: {
        viewerId: "viewer1", observedAt: 1000, candidates: [CANDIDATE_A],
        pointStatus: { availablePoints: 340 }
      }
    });
    render(<App />);
    await screen.findByRole("option");
    const listener = chromeMock.storage.onChanged.addListener.mock.calls.at(-1)?.[0];
    const newValue = { userId: "viewer1", observedAt: 2000, ownedPoints: 500, hasPendingRecovery: false };
    act(() => listener({ [POINT_RECOVERY_SNAPSHOT_KEY]: { newValue } }, "local"));
    expect(screen.getByRole("button", { name: "最大" })).toBeDisabled();
  });

  it("候補の取得中に保存された新しい利用可能ポイントを古い応答で戻さない", async () => {
    setupPopup({
      listImplementation: (_, message) => {
        if (message.type !== "list") {
          return CHECKBOX_STATE;
        }
        const listener = chromeMock.storage.onChanged.addListener.mock.calls.at(-1)?.[0];
        const newValue = { userId: "viewer1", observedAt: 2000, availablePoints: 500, hasPendingRecovery: false };
        listener({ [POINT_RECOVERY_SNAPSHOT_KEY]: { newValue } }, "local");
        return {
          viewerId: "viewer1", observedAt: 1000, candidates: [CANDIDATE_A],
          pointStatus: { availablePoints: 340, ownedPoints: 340 }
        };
      }
    });
    render(<App />);
    await screen.findByRole("option");
    expect(screen.getByLabelText("ポイント情報")).toHaveTextContent(/500 pt/);
    fireEvent.click(screen.getByRole("button", { name: "最大" }));
    expect(screen.getByRole("spinbutton")).toHaveValue(10);
  });

  it("5a. 回復予定がある場合のみ回復文言が表示される", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A],
        pointStatus: {
          availablePoints: 100,
          pointRecovery: { remainingText: "あと10分", recoveredPoints: 100 }
        }
      }
    });
    render(<App />);

    const recovery = await screen.findByLabelText("ポイント回復予定");
    expect(recovery).toHaveTextContent("あと10分 100 ptに回復");
  });

  it("5b. 回復予定がない場合は回復文言が表示されない", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A],
        pointStatus: { availablePoints: 100 }
      }
    });
    render(<App />);

    // 読み込み完了を待ってから「無いこと」をassertする(空振り防止)
    expect(await screen.findByText("1 件の候補を検出")).toBeInTheDocument();
    expect(screen.queryByLabelText("ポイント回復予定")).toBeNull();
  });

  it("6. 通知トグルの初期状態が設定値を反映し切り替えると保存される", async () => {
    setupPopup({
      settings: { checkboxRules: {}, pointRecoveryNotificationEnabled: false },
      listResult: { candidates: [] }
    });
    render(<App />);

    const toggle = (await screen.findByRole("checkbox", {
      name: /無料コイン回復通知/
    })) as HTMLInputElement;
    // 初期状態が設定値(false)を反映している(設定読み込み完了を待つ)
    await waitFor(() => expect(toggle.checked).toBe(false));

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(chromeMock.storage.sync.set).toHaveBeenCalledWith({
        [SETTINGS_KEY]: expect.objectContaining({ pointRecoveryNotificationEnabled: true })
      });
    });
    expect((screen.getByRole("checkbox", { name: /無料コイン回復通知/ }) as HTMLInputElement).checked).toBe(
      true
    );
  });

  it("設定を読み込み終わるまで通知と自動適用は操作できない", async () => {
    setupPopup();
    let resolveSettings: (value: unknown) => void = () => undefined;
    chromeMock.storage.sync.get.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSettings = resolve;
      })
    );
    render(<App />);

    const notification = () => screen.getByRole("checkbox", { name: /無料コイン回復通知/ });
    expect(notification()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "チェック" }));
    expect(screen.getByRole("checkbox", { name: /このホストで自動適用/ })).toBeDisabled();

    await act(async () =>
      resolveSettings({
        [SETTINGS_KEY]: { checkboxRules: {}, pointRecoveryNotificationEnabled: false }
      })
    );

    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: /このホストで自動適用/ })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "アイテム" }));
    expect(notification()).toBeEnabled();
    expect(notification()).not.toBeChecked();
  });

  it("設定を読み込めなくてもアイテムは使え、設定の操作だけ止めて知らせる", async () => {
    setupPopup({ listResult: { candidates: [CANDIDATE_A] } });
    chromeMock.storage.sync.get.mockRejectedValue(new Error("storage unavailable"));
    render(<App />);

    expect(await screen.findByRole("option", { name: /お茶/ })).toBeInTheDocument();
    expect(screen.getByText(/設定を読み込めませんでした/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /無料コイン回復通知/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /実行/ })).toBeEnabled();
  });

  it("6b. 通知トグルの保存に失敗するとエラー表示し元に戻る", async () => {
    setupPopup({
      settings: { checkboxRules: {}, pointRecoveryNotificationEnabled: false },
      listResult: { candidates: [] }
    });
    chromeMock.storage.sync.set.mockRejectedValue(new Error("quota exceeded"));
    render(<App />);

    const toggle = (await screen.findByRole("checkbox", {
      name: /無料コイン回復通知/
    })) as HTMLInputElement;
    await waitFor(() => expect(toggle.checked).toBe(false));

    fireEvent.click(toggle);

    expect(await screen.findByText("通知設定の保存に失敗しました。")).toBeInTheDocument();
    await waitFor(() => expect(toggle.checked).toBe(false));
  });

  it("自動適用の保存中はスイッチと動作選択を止め、失敗後は元の設定から変更できる", async () => {
    setupPopup({ listResult: { candidates: [CANDIDATE_A] } });
    let fail!: () => void;
    chromeMock.storage.sync.set.mockReturnValueOnce(new Promise<void>((_, reject) => {
      fail = () => reject(new Error("quota exceeded"));
    }));
    render(<App />);
    await screen.findByRole("option");
    fireEvent.click(screen.getByRole("button", { name: /チェック/ }));
    const rule = within(screen.getByLabelText(/サイト別自動適用/));
    const toggle = rule.getByRole("checkbox");
    const select = rule.getByRole("button", { name: /選択/ });
    const unselect = rule.getByRole("button", { name: /解除/ });

    fireEvent.click(toggle);
    await waitFor(() => expect(chromeMock.storage.sync.set).toHaveBeenCalledTimes(1));
    expect.soft(toggle).toBeDisabled();
    expect.soft(select).toBeDisabled();
    expect.soft(unselect).toBeDisabled();
    fireEvent.click(unselect);
    await act(async () => fail());
    expect(chromeMock.storage.sync.set).toHaveBeenCalledTimes(1);
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeEnabled();
    expect(select).toBeEnabled();
    expect(unselect).toBeEnabled();

    fireEvent.click(unselect);
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(chromeMock.storage.sync.set).toHaveBeenLastCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({
        checkboxRules: { "twitcasting.tv": { autoApply: false, action: "uncheck" } }
      })
    });
  });

  it("状態取得に失敗したら候補取得後も件数は不明で、操作成功後は実測の0件を表示する", async () => {
    setupPopup({
      listImplementation: (_, message) => {
        if (message.type === "get-state") throw new Error("no response");
        if (message.type === "list") return { candidates: [CANDIDATE_A] };
        return { total: 0, checked: 0, disabled: 0, changed: 0 };
      }
    });
    render(<App />);
    await screen.findByRole("option");
    fireEvent.click(screen.getByRole("button", { name: /チェック/ }));
    const counts = within(screen.getByLabelText(/チェックボックス状態/));
    expect(counts.getAllByText(/不明/)).toHaveLength(3);
    expect(screen.getByText(/取得.*失敗/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /全選択/ }));
    await waitFor(() => expect(counts.getAllByText(/^0$/)).toHaveLength(3));
    expect(screen.queryByText(/取得.*失敗/)).toBeNull();
  });

  it("9b. 自動適用トグルの保存に失敗するとエラー表示し元に戻る", async () => {
    setupPopup({
      settings: { checkboxRules: {}, pointRecoveryNotificationEnabled: true },
      listResult: { candidates: [] }
    });
    chromeMock.storage.sync.set.mockRejectedValue(new Error("quota exceeded"));
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "チェック" }));

    const rulePanel = await screen.findByLabelText("サイト別自動適用");
    const autoApply = within(rulePanel).getByRole("checkbox") as HTMLInputElement;
    expect(autoApply.checked).toBe(false);

    fireEvent.click(autoApply);

    expect(await screen.findByText("自動適用の設定の保存に失敗しました。")).toBeInTheDocument();
    await waitFor(() => expect(autoApply.checked).toBe(false));
  });

  it("7a. 回数の初期値は1で「最大」ボタンで所持ポイントから算出された回数が入る", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A],
        pointStatus: { availablePoints: 340 }
      }
    });
    render(<App />);

    expect(await screen.findByText("1 件の候補を検出")).toBeInTheDocument();
    const input = screen.getByLabelText("回数") as HTMLInputElement;
    expect(input.value).toBe("1");

    const maxButton = screen.getByRole("button", { name: "最大" });
    expect(maxButton).toBeEnabled();
    fireEvent.click(maxButton);
    // 340pt / 50pt = 6回
    expect(input.value).toBe("6");
  });

  it("7b. 「最大」で入った回数がそのまま送信回数に反映される", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A],
        pointStatus: { availablePoints: 340 }
      }
    });
    // 送信要求の count を結果にそのまま反映させる(要求値の透過確認用)
    chromeMock.scripting.executeScript.mockImplementation(async (options) => {
      const request = (options as { args: [{ count: number }] }).args[0];
      return [
        {
          result: {
            requested: request.count,
            sent: request.count
          }
        }
      ];
    });
    render(<App />);

    expect(await screen.findByText("1 件の候補を検出")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "最大" }));
    fireEvent.click(screen.getByRole("button", { name: /6回.*実行.*300\s*pt/ }));

    expect(await screen.findByText(/6 \/ 6 .*試行/)).toBeInTheDocument();
  });

  it("単価の分からない候補に切り替えると送信回数だけを示す", async () => {
    setupPopup({ listResult: { candidates: [CANDIDATE_A, { ...CANDIDATE_B, point: undefined }] } });
    render(<App />);
    fireEvent.click(await screen.findByRole("option", { name: /ケーキ/ }));
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "3" } });
    expect(screen.getByRole("button", { name: /3回.*実行/ })).not.toHaveTextContent(/pt/);
  });

  it("7c. 購入不可のとき「最大」ボタンは無効", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A],
        pointStatus: { availablePoints: 10 }
      }
    });
    render(<App />);

    await screen.findByRole("option", { name: /お茶/ });
    expect(screen.getByRole("button", { name: "最大" })).toBeDisabled();
  });

  it("7d. 回数欄へのキー入力でクランプされクラッシュしない", async () => {
    setupPopup({
      listResult: {
        candidates: [CANDIDATE_A],
        pointStatus: { availablePoints: 340 }
      }
    });
    render(<App />);

    expect(await screen.findByText("1 件の候補を検出")).toBeInTheDocument();
    const input = screen.getByLabelText("回数") as HTMLInputElement;
    expect(input.value).toBe("1");

    // 範囲内の値はそのまま反映される
    fireEvent.change(input, { target: { value: "5" } });
    expect(input.value).toBe("5");

    // 上限超過は 20 にクランプされる
    fireEvent.change(input, { target: { value: "99" } });
    expect(input.value).toBe("20");

    // 空文字では直前の値が維持される
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("20");

    // 非数値では直前の値が維持される
    fireEvent.change(input, { target: { value: "abc" } });
    expect(input.value).toBe("20");
  });

  it("8. 送信実行後ポイント情報が再取得され送信結果メッセージが消えない", async () => {
    let listCalls = 0;
    setupPopup({
      listImplementation: () => {
        listCalls += 1;
        // 初回は340pt、送信後の再取得では290pt(消費反映)を返す
        return {
          candidates: [CANDIDATE_A],
          pointStatus: { availablePoints: listCalls >= 2 ? 290 : 340 }
        };
      },
      executeScriptResult: { host: "twitcasting.tv", query: "お茶", requested: 1, sent: 1 }
    });
    render(<App />);

    await screen.findByRole("option", { name: /お茶/ });
    fireEvent.click(screen.getByRole("button", { name: /実行/ }));

    // 送信結果メッセージが表示される
    expect(await screen.findByText(/1 \/ 1 .*試行/)).toBeInTheDocument();

    // 再取得でポイント表示が更新されても結果メッセージは残る
    await waitFor(() => {
      expect(screen.getByText("290 pt")).toBeInTheDocument();
    });
    expect(listCalls).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/1 \/ 1 .*試行/)).toBeInTheDocument();
  });

  it("送信中にツールを切り替えて候補取得が終わっても再実行できない", async () => {
    setupPopup({ listResult: { candidates: [CANDIDATE_A] } });
    let finish!: () => void;
    chromeMock.scripting.executeScript.mockImplementationOnce(
      () => new Promise((resolve) => {
        finish = () => resolve([{ result: { requested: 1, sent: 1 } }]);
      })
    );
    render(<App />);

    await screen.findByRole("option", { name: /お茶/ });
    fireEvent.click(screen.getByRole("button", { name: /実行/ }));
    fireEvent.click(screen.getByRole("button", { name: "チェック" }));
    chromeMock.tabs.sendMessage.mockResolvedValueOnce({ candidates: [CANDIDATE_A, CANDIDATE_B] });
    fireEvent.click(screen.getByRole("button", { name: "アイテム" }));
    await screen.findByRole("option", { name: /ケーキ/ });

    const execute = screen.getByRole("button", { name: /実行/ });
    expect(execute).toBeDisabled();
    fireEvent.click(execute);
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(execute).toBeEnabled());
  });

  it("送信例外は候補の再取得後も残り、再試行で解消する", async () => {
    setupPopup({ listResult: { candidates: [CANDIDATE_A] } });
    chromeMock.scripting.executeScript.mockRejectedValueOnce(new Error("send failed"));
    render(<App />);
    await screen.findByRole("option", { name: /お茶/ });
    chromeMock.tabs.sendMessage.mockResolvedValueOnce({ candidates: [CANDIDATE_B] });
    const execute = screen.getByRole("button", { name: /実行/ });
    fireEvent.click(execute);
    await screen.findByRole("option", { name: /ケーキ/ });
    expect(screen.getByText(/send failed/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /ケーキ/ }));
    fireEvent.click(execute);
    await screen.findByRole("option", { name: /お茶/ });
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/send failed/)).toBeNull();
  });

  it("送信とその後の候補取得が両方失敗しても送信例外が残る", async () => {
    setupPopup({ listResult: { candidates: [CANDIDATE_A] } });
    chromeMock.scripting.executeScript.mockRejectedValueOnce(new Error("send failed"));
    render(<App />);
    await screen.findByRole("option", { name: /お茶/ });
    chromeMock.tabs.sendMessage.mockRejectedValueOnce(new Error("list failed"));
    fireEvent.click(screen.getByRole("button", { name: /実行/ }));
    await screen.findByRole("button", { name: "再試行" });
    expect(screen.getByText(/send failed/)).toBeInTheDocument();
    expect(within(screen.getByRole("listbox")).getByText(/取得に失敗/)).toBeInTheDocument();
    expect(screen.queryByText(/0 件の候補/)).toBeNull();
  });

  it("ツール切り替え時の候補取得が遅れて失敗しても送信例外と最新の候補を保つ", async () => {
    setupPopup({ listResult: { candidates: [CANDIDATE_A] } });
    chromeMock.scripting.executeScript.mockRejectedValueOnce(new Error("send failed"));
    render(<App />);
    await screen.findByRole("option", { name: /お茶/ });
    let fail!: () => void;
    chromeMock.tabs.sendMessage
      .mockImplementationOnce(() => new Promise((_, reject) => {
        fail = () => reject(new Error("list failed"));
      }))
      .mockResolvedValueOnce({ candidates: [CANDIDATE_B] });
    fireEvent.click(screen.getByRole("button", { name: /実行/ }));
    fireEvent.click(screen.getByRole("button", { name: "チェック" }));
    fireEvent.click(screen.getByRole("button", { name: "アイテム" }));
    await screen.findByRole("option", { name: /ケーキ/ });
    await act(async () => fail());

    expect(screen.getByText(/send failed/)).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /ケーキ/ })).toBeEnabled();
  });

  it("9. 初回表示で設定の同期とチェックボックスの同期が行われる", async () => {
    setupPopup({
      settings: {
        checkboxRules: { "twitcasting.tv": { autoApply: true, action: "uncheck" } },
        pointRecoveryNotificationEnabled: false
      },
      listResult: { candidates: [] }
    });
    render(<App />);

    const toggle = (await screen.findByRole("checkbox", {
      name: /無料コイン回復通知/
    })) as HTMLInputElement;
    await waitFor(() => expect(toggle.checked).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: "チェック" }));

    const rulePanel = await screen.findByLabelText("サイト別自動適用");
    const autoApply = within(rulePanel).getByRole("checkbox") as HTMLInputElement;
    await waitFor(() => expect(autoApply.checked).toBe(true));
    expect(within(rulePanel).getByText("読み込み時に全解除")).toBeInTheDocument();

    const status = screen.getByLabelText("チェックボックス状態");
    expect(within(status).getByText("3")).toBeInTheDocument();
    expect(within(status).getByText("1")).toBeInTheDocument();
  });
});
