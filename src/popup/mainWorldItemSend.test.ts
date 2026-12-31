import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import { runItemSendInMainWorld } from "./mainWorldItemSend";
import type { ItemSendRequest } from "../extensionTypes";
import { setBroadcasterMeta } from "../features/itemSender/itemSenderTestHelpers";

const TAB_ID = 123;

const setupScripting = (implementation?: (options: {
  func: (request: ItemSendRequest) => Promise<unknown>;
  args: [ItemSendRequest];
}) => Promise<unknown>) => {
  const executeScript = vi.fn(async (options: {
    func: (request: ItemSendRequest) => Promise<unknown>;
    args: [ItemSendRequest];
  }) => [{ result: implementation ? await implementation(options) : { requested: 1, sent: 1 } }]);
  vi.stubGlobal("chrome", { scripting: { executeScript } });
  return executeScript;
};

const stubGiftItem = () => {
  let form: HTMLFormElement | null;
  vi.stubGlobal("giftItem", vi.fn(() => {
    form = document.querySelector<HTMLFormElement>("#gift_form") ?? form;
    if (form && !form.isConnected) {
      form.querySelector("#messagelink")?.setAttribute("aria-disabled", "false");
      document.body.append(form);
    }
  }));
};

const request = { userId: "caster", itemId: "item1", count: 1 };

const runRepeatedSend = async (count = 2, point?: number) => {
  vi.useFakeTimers();
  try {
    const pending = runItemSendInMainWorld(TAB_ID, { ...request, count, point });
    await vi.runAllTimersAsync();
    return await pending;
  } finally {
    vi.useRealTimers();
  }
};

const showNotice = (text = "必要なポイントが不足しています。") => {
  const notice = document.createElement("div");
  notice.className = "tw-snackbar";
  notice.textContent = text;
  document.body.append(notice);
  vi.spyOn(notice, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20));
  return notice;
};

const giftAction = (broadcaster_id = "caster", item_id = "item1", type = "send_gift") =>
  JSON.stringify({ action: { type, broadcaster_id, item_id } });

const placeSendButton = (action = giftAction(), closeOnClick = true) => {
  document.body.insertAdjacentHTML("beforeend", `
    <form id="gift_form">
      <input type="hidden" name="action">
      <button id="messagelink" type="button" aria-disabled="false">送る</button>
    </form>`);
  const input = document.querySelector<HTMLInputElement>('[name="action"]')!;
  input.value = action;
  const button = document.querySelector<HTMLButtonElement>("#messagelink")!;
  const click = vi.fn();
  button.addEventListener("click", click);
  button.addEventListener("click", () => {
    button.setAttribute("aria-disabled", "true");
    if (closeOnClick) button.form!.remove();
  });

  vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20));
  return { button, input, click };
};

const placePrice = (button: HTMLButtonElement, price: number) => {
  const amount = document.createElement("span");
  amount.className = "tw-item-list-item-amount";
  amount.textContent = String(price);
  button.before(amount);
  vi.spyOn(amount, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 50, 20));
  return amount;
};

const setupSendPage = (onSend: (button: HTMLButtonElement, attempt: number) => void) => {
  const opened: number[] = [];
  const clicked: number[] = [];
  vi.stubGlobal("giftItem", () => {
    opened.push(performance.now());
    document.getElementById("gift_form")?.remove();
    const { button } = placeSendButton(giftAction(), false);
    button.addEventListener("click", () => {
      clicked.push(performance.now());
      onSend(button, clicked.length);
    });
  });
  setupScripting((options) => options.func(options.args[0]));
  return { opened, clicked };
};

beforeEach(() => {
  setBroadcasterMeta("caster");
  document.body.innerHTML = "";
  document.documentElement.dataset.twitCastingToolkitSendGuard = "true";
});

afterEach(() => {
  vi.useRealTimers();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  delete document.documentElement.dataset.twitCastingToolkitSendGuard;
  delete (window as unknown as { giftItem?: unknown }).giftItem;
  vi.unstubAllGlobals();
});

describe("runItemSendInMainWorld", () => {
  it.each(["不明", "送信画面にしか記載されていない", "切り替え済み", "押下中に変更", "ヘッダーと異なる"])("配信者が%sなら押さない", async (state) => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    if (state === "不明") document.head.innerHTML = "";
    if (state === "切り替え済み") setBroadcasterMeta("other");
    if (state === "押下中に変更") button.addEventListener("mouseup", () => setBroadcasterMeta("other"));
    if (state === "ヘッダーと異なる") {
      document.body.insertAdjacentHTML("beforeend", '<div class="tw-user-header" data-user-id="other"></div>');
    }
    if (state === "送信画面にしか記載されていない") {
      document.head.innerHTML = "";
      document.body.insertAdjacentHTML("beforeend", '<div id="tw-item-window" data-target-user-id="caster"></div>');
    }
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend(1);
    expect(click).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    expect(result.stoppedReason).toMatch(/配信者/);
  });

  it("次の送信を待つ間に配信者が変わったら古いフォームを開き直さない", async () => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    button.addEventListener("click", () => setTimeout(() => setBroadcasterMeta("other"), 150));
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend();
    expect(click).toHaveBeenCalledOnce();
    expect(result.stoppedReason).toMatch(/配信者/);
  });

  it.each(["caster", "other"])("再描画されたフォームの宛先が %s なら照合結果に従う", async (userId) => {
    stubGiftItem();
    const { button } = placeSendButton(giftAction(), false);
    const secondClick = vi.fn();
    button.addEventListener("click", () => {
      button.form!.remove();
      placeSendButton(giftAction(userId)).button.addEventListener("click", secondClick);
    });
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend();
    expect(secondClick).toHaveBeenCalledTimes(userId === "caster" ? 1 : 0);
    expect(result.sent).toBe(userId === "caster" ? 2 : 1);
    if (userId === "other") expect(result.stoppedReason).toMatch(/送信先/);
  });

  it.each([
    [2, 550, "必要なポイントが不足しています。", /不足/],
    [2, 550, "必要なポイントが不足しています", /不足/],
    [2, 550, "ライブが終了しました", /終了/],
    [3, 100, "配信は終了しました。", /終了/],
    [1, 550, "必要なポイントが不足しています。", /不足/]
  ] as const)("%i回指定で最初のクリックから%i ms後に%sと出たら止まる", async (count, delay, notice, reason) => {
    stubGiftItem();
    const { button, click } = placeSendButton(giftAction(), false);
    button.addEventListener("click", () => setTimeout(() => showNotice(notice), delay));
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend(count);
    expect(click).toHaveBeenCalledOnce();
    expect(result.sent).toBe(1);
    expect(result.stoppedReason).toMatch(reason);
  });

  it.each([
    "配信終了後もご利用いただけます。",
    "ポイントが不足している場合は購入してください。",
    "配信が終了しましたら一覧へ戻ります。"
  ])("商品説明「%s」を停止の知らせとして扱わない", async (description) => {
    stubGiftItem();
    const notice = showNotice(description);
    notice.className = "";
    notice.id = "tw-item-window-data";
    const { click } = placeSendButton();
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend();
    expect(click).toHaveBeenCalledTimes(2);
    expect(result.stoppedReason).toBeUndefined();
  });

  it.each([100, 300, 575, 3000])("%i ms後の応答と最短間隔を待って次の送信画面を開く", async (delay) => {
    const { opened, clicked } = setupSendPage((button) => {
      setTimeout(() => button.replaceWith("応答"), delay);
    });

    const result = await runRepeatedSend(3);
    const interval = Math.max(300, delay);
    expect(opened).toEqual([0, interval, 2 * interval]);
    expect(clicked).toEqual(opened);
    expect(result).toEqual({ requested: 3, sent: 3, stoppedReason: undefined });
  });

  it.each([
    ["通信に失敗しました。", /通信/],
    ["ポイントが不足しています。", /不足/]
  ] as const)("2回目に「%s」と出てフォームが閉じたら次を開かない", async (notice, reason) => {
    const { opened, clicked } = setupSendPage((button, attempt) => {
      setTimeout(() => {
        if (attempt === 2) showNotice(notice);
        button.form!.remove();
      }, 180);
    });

    const result = await runRepeatedSend(3);
    expect(opened).toHaveLength(2);
    expect(clicked).toHaveLength(2);
    expect(result.sent).toBe(2);
    expect(result.stoppedReason).toMatch(reason);
  });

  it("押下直後に通信が失敗しても無効から有効への変化を見逃さない", async () => {
    const { opened } = setupSendPage((button) => {
      queueMicrotask(() => button.setAttribute("aria-disabled", "false"));
    });

    const result = await runRepeatedSend();
    expect(opened).toHaveLength(1);
    expect(result.stoppedReason).toMatch(/通信/);
  });

  it.each([
    ["ボタン", 2, 140],
    ["フォーム", 2, 100],
    ["ボタン", 1, 700],
    ["ボタン", 2, null],
    ["フォーム", 2, null]
  ] as const)("%sを差し替えても%d回指定の最初の応答を待つ（再有効化 %s ms）", async (part, count, delay) => {
    vi.useFakeTimers();
    const { opened, clicked } = setupSendPage((button) => {
      const element = part === "フォーム" ? button.form : button;
      assert(element);
      setTimeout(() => element.replaceWith(element.cloneNode(true)), 100);
      if (delay !== null) {
        setTimeout(() => document.getElementById("messagelink")?.setAttribute("aria-disabled", "false"), delay);
      }
    });

    const pending = runItemSendInMainWorld(TAB_ID, { ...request, count });
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(opened).toHaveLength(1);
    expect(clicked).toHaveLength(1);
    expect(result.sent).toBe(1);
    expect(result.stoppedReason).toMatch(delay === null ? /送信済み/ : /通信/);
    if (delay === null) expect(performance.now()).toBe(10_000);
  });

  it("応答待ちにボタンを作り直しても9秒後の成功を待って指定回数だけ送る", async () => {
    const { clicked } = setupSendPage((button) => {
      const form = button.form;
      assert(form);
      setTimeout(() => button.replaceWith(button.cloneNode(true)), 30);
      setTimeout(() => form.remove(), 9000);
    });

    const result = await runRepeatedSend();
    expect(clicked).toEqual([0, 9000]);
    expect(result.stoppedReason).toBeUndefined();
  });

  it.each(["画面", "フォーム", "ボタン", "一時的に無効な画面"])("成功時に%sを作り直しても次の送信を止めない", async (part) => {
    const { clicked } = setupSendPage((button) => {
      const box = document.createElement("div");
      box.className = "tw-item-send-post";
      const form = button.form;
      assert(form);
      form.replaceWith(box);
      box.append(form);
      const element = part === "ボタン" ? button : part === "フォーム" ? form : box;
      const replacement = element.cloneNode(true) as HTMLElement;
      const next = part === "ボタン" ? replacement : replacement.querySelector("#messagelink");
      assert(next);
      if (part === "一時的に無効な画面") {
        setTimeout(() => next.setAttribute("aria-disabled", "false"), 450);
      } else {
        next.setAttribute("aria-disabled", "false");
      }
      setTimeout(() => element.replaceWith(replacement), 80);
    });

    const result = await runRepeatedSend(3);
    expect(clicked).toEqual(part === "一時的に無効な画面" ? [0, 450, 900] : [0, 300, 600]);
    expect(result.stoppedReason).toBeUndefined();
  });

  it("新しく開いた送信画面のボタンが一時的に無効なら有効になるまで待つ", async () => {
    const clicks = vi.fn();
    vi.stubGlobal("giftItem", () => {
      const { button } = placeSendButton();
      button.disabled = true;
      setTimeout(() => { button.disabled = false; }, 400);
      button.addEventListener("click", clicks);
    });
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend(3);
    expect(clicks).toHaveBeenCalledTimes(3);
    expect(result.stoppedReason).toBeUndefined();
  });

  it.each([
    "閉じる", "中止", "キャンセル", "送信を中止", "補足付き", "フォームの隣", "画面外"
  ])("%sの操作は送信画面内だけで中止として扱う", async (label) => {
    const listeners = vi.spyOn(document, "addEventListener");
    const { clicked } = setupSendPage((button, attempt) => {
      const form = button.form;
      assert(form);
      if (attempt !== 2) return form.remove();
      const close = document.createElement("button");
      if (label === "フォームの隣") {
        const panel = document.createElement("div");
        panel.id = "tw-item-window-data";
        form.replaceWith(panel);
        close.textContent = "キャンセル";
        panel.append(form, close);
      } else if (label === "補足付き") {
        close.title = "入力を破棄";
        close.textContent = "キャンセル";
        form.append(close);
      } else {
        close.setAttribute("aria-label", label === "画面外" ? "閉じる" : label);
        (label === "画面外" ? document.body : form).append(close);
      }
      setTimeout(() => {
        // jsdom の click() では利用者由来のイベントを作れない。
        const listener = listeners.mock.calls.find(([type]) => type === "click")?.[1];
        if (typeof listener === "function") {
          listener.call(document, { type: "click", target: close, isTrusted: true } as unknown as MouseEvent);
        }
        form.remove();
      }, 120);
    });

    const result = await runRepeatedSend(3);
    expect(clicked).toHaveLength(label === "画面外" ? 3 : 2);
    expect(result.sent).toBe(clicked.length);
    if (label === "画面外") expect(result.stoppedReason).toBeUndefined();
    else expect(result.stoppedReason).toMatch(/送信を中止/);
  });

  it.each([1, 2, 3])("%i回目で同じボタンが再び有効になったら通信失敗で止まる", async (attempt) => {
    const { opened, clicked } = setupSendPage((button, current) => {
      if (current === attempt) {
        setTimeout(() => button.setAttribute("aria-disabled", "false"), 700);
      } else {
        button.form!.remove();
      }
    });

    const result = await runRepeatedSend(3);
    expect(opened).toHaveLength(attempt);
    expect(clicked).toHaveLength(attempt);
    expect(result.sent).toBe(attempt);
    expect(result.stoppedReason).toContain(`${attempt}回目`);
    expect(result.stoppedReason).toMatch(/通信/);
  });

  it.each([1, 2, 3])("%i回目で応答がなければ10秒で止まり送信済みの可能性を伝える", async (attempt) => {
    vi.useFakeTimers();
    const { opened, clicked } = setupSendPage((button, current) => {
      if (current !== attempt) button.form!.remove();
    });
    const pending = runItemSendInMainWorld(TAB_ID, { ...request, count: 3 });
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(opened).toHaveLength(attempt);
    expect(clicked).toHaveLength(attempt);
    expect(performance.now() - clicked[attempt - 1]).toBe(10_000);
    expect(result.sent).toBe(attempt);
    expect(result.stoppedReason).toContain(`${attempt}回目`);
    expect(result.stoppedReason).toMatch(/送信.*可能性/);
  });

  it("旧版で開かれたページでは送信画面を開かずに再読み込みを案内する", async () => {
    delete document.documentElement.dataset.twitCastingToolkitSendGuard;
    const open = vi.fn();
    vi.stubGlobal("giftItem", open);
    const { click } = placeSendButton();
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, request);

    expect(open).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    expect(result.stoppedReason).toContain("再読み込み");
  });

  it("連続送信の待機中に別のポップアップから実行しても二重に送らない", async () => {
    vi.useFakeTimers();
    try {
      stubGiftItem();
      const { click } = placeSendButton();
      setupScripting((options) => options.func(options.args[0]));
      const first = runItemSendInMainWorld(TAB_ID, { ...request, count: 2 });
      await vi.advanceTimersByTimeAsync(0);
      expect(click).toHaveBeenCalledOnce();

      const second = await runItemSendInMainWorld(TAB_ID, request);
      await vi.advanceTimersByTimeAsync(299);
      expect(click).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(click).toHaveBeenCalledTimes(2);

      expect((await first).sent).toBe(2);
      expect(second).toMatchObject({ requested: 1, sent: 0, stoppedReason: expect.any(String) });
      expect((await runItemSendInMainWorld(TAB_ID, request)).sent).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("同じアイテムのリンクから送信先も一致するものだけを開く", async () => {
    document.body.innerHTML = `
      <a href="javascript:giftItem('other', 'item1', true);"></a>
      <a href='javascript:giftItem("caster", "item1", true);'></a>`;
    const opened = Array.from(document.links, (link) => {
      const click = vi.fn((event: Event) => event.preventDefault());
      link.addEventListener("click", click);
      return click;
    });
    const { click } = placeSendButton();
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, request);

    expect(opened[0]).not.toHaveBeenCalled();
    expect(opened[1]).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(result.sent).toBe(1);
  });

  it.each([
    ["送信先が違う", "javascript:giftItem('other','item1',true)", request],
    ["引数が逆の", "javascript:giftItem('item1','caster',true)", request],
    ["送信先が不明な", "javascript:giftItem('caster','item1',true)", { itemId: "item1", count: 1 }],
    ["別の処理が続く", "javascript:giftItem('caster','item1',true);other()", request]
  ] as const)("%s場合はリンクを開かない", async (_, href, target) => {
    const link = document.createElement("a");
    link.href = href;
    document.body.append(link);
    const open = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener("click", open);
    const { click } = placeSendButton();
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, target);

    expect(open).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    expect(result.stoppedReason).toBeTruthy();
  });

  it.each([
    ["別の送信先", giftAction("other")],
    ["別のアイテム", giftAction("caster", "item2")],
    ["別の操作", giftAction("caster", "item1", "open_url")],
    ["対象なし", "{}"],
    ["解析できない値", "invalid"]
  ])("送信フォームが%sなら送らずに中断する", async (_, action) => {
    stubGiftItem();
    const { click } = placeSendButton(action);
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, request);

    expect(click).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    expect(result.stoppedReason).toBeTruthy();
  });

  it("フォームに複数の操作が指定されていたら送信しない", async () => {
    stubGiftItem();
    const { input, click } = placeSendButton();
    input.after(input.cloneNode());
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, request);

    expect(click).not.toHaveBeenCalled();
    expect(result.stoppedReason).toBeTruthy();
  });

  it("送信中を示すボタンは対象が一致しても押さない", async () => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    button.addEventListener("mousedown", () => button.setAttribute("aria-disabled", "true"));
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, request);

    expect(click).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    expect(result.stoppedReason).toBeTruthy();
  });

  it("連続送信の途中で対象が変わったら一致した分だけ数える", async () => {
    stubGiftItem();
    const { input, click, button } = placeSendButton();
    button.addEventListener("click", () => {
      input.value = giftAction("other");
    });
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend();

    expect(click).toHaveBeenCalledOnce();
    expect(result.sent).toBe(1);
    expect(result.stoppedReason).toBeTruthy();
  });

  it.each(["フォーム表示時", "押下中"])("2回目の%sに単価が上がったら1回で止まる", async (timing) => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    const amount = placePrice(button, 50);
    button.addEventListener("click", () => {
      const raisePrice = () => { amount.textContent = "100"; };
      if (timing === "押下中") button.addEventListener("mouseup", raisePrice);
      else raisePrice();
    }, { once: true });
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend(3, 50);
    expect(click).toHaveBeenCalledOnce();
    expect(result.sent).toBe(1);
    expect(result.stoppedReason).toMatch(/単価/);
  });

  it.each([
    ["単価欄なし", 50, undefined],
    ["単価欄が非表示", 50, 100],
    ["選択時の単価不明", undefined, 100],
    ["値下がり", 50, 40]
  ] as const)("%sの場合は指定回数を送れる", async (state, point, price) => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    if (price !== undefined) {
      placePrice(button, price).hidden = state === "単価欄が非表示";
    }
    setupScripting((options) => options.func(options.args[0]));

    expect((await runRepeatedSend(3, point)).sent).toBe(3);
    expect(click).toHaveBeenCalledTimes(3);
  });

  it("押下中に送信先が変わった場合はクリックしない", async () => {
    stubGiftItem();
    const { button, input, click } = placeSendButton();
    button.addEventListener("mousedown", () => {
      input.value = giftAction("other");
    });
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, request);

    expect(click).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    expect(result.stoppedReason).toBeTruthy();
  });

  it("送信フォームの表示が遅れても一致すれば送信する", async () => {
    stubGiftItem();
    setupScripting((options) => options.func(options.args[0]));
    const pending = runItemSendInMainWorld(TAB_ID, request);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const { click } = placeSendButton();

    expect((await pending).sent).toBe(1);
    expect(click).toHaveBeenCalledOnce();
  });

  it("送信要求を MAIN world に渡して結果を返す", async () => {
    stubGiftItem();
    placeSendButton();
    const executeScript = setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend();

    expect(executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: TAB_ID },
        world: "MAIN",
        args: [{ ...request, count: 2 }]
      })
    );
    expect(result).toEqual({ requested: 2, sent: 2, stoppedReason: undefined });
  });

  it("結果が無いときは投げる", async () => {
    const executeScript = vi.fn(async () => [{}]);
    vi.stubGlobal("chrome", { scripting: { executeScript } });

    await expect(
      runItemSendInMainWorld(TAB_ID, { userId: "caster", itemId: "item1", count: 1 })
    ).rejects.toThrow("MAIN world のアイテム送信結果を取得できませんでした");
  });

  it("送信画面を開けないときは送信せず理由を返す", async () => {
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, {
      userId: "caster",
      itemId: "item1",
      count: 1
    });

    expect(result).toMatchObject({ requested: 1, sent: 0 });
    expect(result.stoppedReason).toBeTruthy();
  });

  it.each(["最初から", "押下中に"])("%s親要素が送信不可ならクリックしない", async (timing) => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    const parent = document.createElement("div");
    parent.className = "tw-item-send-post";
    parent.dataset.sendable = "true";
    document.body.append(parent);
    parent.append(button.form!);
    const disable = () => { parent.dataset.sendable = "false"; };
    if (timing === "最初から") {
      disable();
    } else {
      button.addEventListener("mousedown", disable);
    }
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, request);

    expect(click).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    expect(result.stoppedReason).toBeTruthy();
  });

  it("連続送信中に2件目の通知がポイント不足を示したら止まる", async () => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    showNotice("お知らせ");
    button.addEventListener("click", () => showNotice());
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend();

    expect(click).toHaveBeenCalledOnce();
    expect(result.sent).toBe(1);
    expect(result.stoppedReason).toBeTruthy();
  });

  it("押下中に不足通知が現れたらクリックしない", async () => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    button.addEventListener("mousedown", () => showNotice());
    setupScripting((options) => options.func(options.args[0]));

    expect((await runItemSendInMainWorld(TAB_ID, request)).sent).toBe(0);
    expect(click).not.toHaveBeenCalled();
  });

  it("非表示になった不足通知では止まらない", async () => {
    stubGiftItem();
    const { click } = placeSendButton();
    showNotice().hidden = true;
    setupScripting((options) => options.func(options.args[0]));

    expect((await runItemSendInMainWorld(TAB_ID, request)).sent).toBe(1);
    expect(click).toHaveBeenCalledOnce();
  });

  it("不足文言があるときは送信せず不足理由を返す", async () => {
    stubGiftItem();
    showNotice();
    setupScripting((options) => options.func(options.args[0]));

    const result = await runItemSendInMainWorld(TAB_ID, {
      userId: "caster",
      itemId: "item1",
      count: 1
    });

    expect(result).toEqual({
      requested: 1,
      sent: 0,
      stoppedReason: "必要なポイントが不足しています。"
    });
  });

  it("ボタンが出ないまま制限時間を過ぎるとタイムアウト理由を返す", async () => {
    vi.useFakeTimers();

    try {
      stubGiftItem();
      setupScripting((options) => options.func(options.args[0]));

      const pending = runItemSendInMainWorld(TAB_ID, {
        userId: "caster",
        itemId: "item1",
        count: 1
      });
      await vi.advanceTimersByTimeAsync(11_000);

      await expect(pending).resolves.toEqual({
        requested: 1,
        sent: 0,
        stoppedReason: "ポイント送信ボタンが表示されませんでした"
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("2回目の送信画面を開く処理で例外が起きても押下済みの回数を返す", async () => {
    const giftItem = vi.fn().mockReturnValueOnce(undefined).mockImplementationOnce(() => {
      throw new Error("page error");
    });
    vi.stubGlobal("giftItem", giftItem);
    const { click } = placeSendButton();
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend();

    expect(click).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ requested: 2, sent: 1 });
    expect(result.stoppedReason).toBeTruthy();
    expect(result.stoppedReason).not.toContain("page error");
    placeSendButton();
    expect((await runItemSendInMainWorld(TAB_ID, request)).sent).toBe(1);
  });

  it("クリック中の例外では押された可能性を伝え、再試行も次の送信もしない", async () => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    const press = button.click.bind(button);
    vi.spyOn(button, "click").mockImplementationOnce(press).mockImplementationOnce(() => {
      press();
      throw new Error("page error");
    });
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend(3);

    expect(click).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ requested: 3, sent: 1 });
    expect(result.stoppedReason).toMatch(/可能性|かもしれ/);
  });

  it("次の送信までの待機で例外が起きても直前の押下を数える", async () => {
    stubGiftItem();
    const { button, click } = placeSendButton();
    setupScripting((options) => options.func(options.args[0]));
    const timer = vi.spyOn(window, "setTimeout");
    button.addEventListener("click", () => {
      timer.mockImplementationOnce(() => { throw new Error("timer error"); });
    });
    try {
      const result = await runItemSendInMainWorld(TAB_ID, { ...request, count: 2 });

      expect(click).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ requested: 2, sent: 1 });
      expect(result.stoppedReason).toBeTruthy();
    } finally {
      timer.mockRestore();
    }
  });

  it("途中で開けなくなったら送れた分だけ数えて止まった理由を返す", async () => {
    (window as unknown as { giftItem?: unknown }).giftItem = vi.fn(() => {
      delete (window as unknown as { giftItem?: unknown }).giftItem;
    });
    placeSendButton();
    setupScripting((options) => options.func(options.args[0]));

    const result = await runRepeatedSend();

    expect(result).toMatchObject({ requested: 2, sent: 1 });
    expect(result.stoppedReason).toBeTruthy();
  });
});
