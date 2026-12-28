import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeText } from "../point/pointText";
import { parsePointRecoverySnapshotFromHtml } from "../pointRecovery/pointRecoveryNotifier";
import {
  getAccountPointStatus,
  getElementLabel,
  getPointStatus,
  listItemCandidates,
  parseGiftItemCall
} from "./itemSender";
import {
  COIN_ITEM,
  embeddedItemBoxScript,
  resetItemSenderTestState,
  setBroadcasterMeta,
  setEmbeddedItemBox,
  stubFetchResponse
} from "./itemSenderTestHelpers";

describe("itemSender", () => {
  beforeEach(() => {
    resetItemSenderTestState();
  });

  const listWithPoints = async () => {
    const { candidates, ajaxPointStatus } = await listItemCandidates();
    const pointStatus = await getPointStatus(ajaxPointStatus);
    return { candidates, pointStatus };
  };

  const coinLink = (userId: string) => `
    <a class="tw-item-list-item" href="javascript:giftItem('${userId}', 'coin', true)">
      <span class="tw-item-list-item-name">コイン</span>
    </a>`;

  it("正常な0件と一覧取得の失敗を区別する", async () => {
    setBroadcasterMeta();
    stubFetchResponse("");
    const empty = await listItemCandidates();
    expect(empty.candidates).toEqual([]);
    expect(empty.fetchError).toBeUndefined();

    stubFetchResponse("", 503);
    expect((await listItemCandidates()).fetchError).toMatch(/失敗/);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect((await listItemCandidates()).fetchError).toMatch(/失敗/);
  });

  it("一覧が5秒で時間切れになり、ページ内にも候補がなければ理由を返す", async () => {
    setBroadcasterMeta();
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (_url: string, { signal }: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        setTimeout(() => resolve(new Response("")), 6000);
        signal?.addEventListener("abort", () => reject(signal.reason));
      })
    );
    try {
      const pending = listItemCandidates();
      await vi.advanceTimersByTimeAsync(5000);
      expect((await pending).fetchError).toMatch(/時間切れ/);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["一覧", "ページ", "埋め込み"])("%sの同名候補から表示中の配信者だけを選ぶ", async (source) => {
    setBroadcasterMeta("caster");
    const links = coinLink("other") + coinLink("caster");
    stubFetchResponse(links, source === "一覧" ? 200 : 503);
    if (source === "ページ") {
      document.body.innerHTML = links;
    } else if (source === "埋め込み") {
      document.body.innerHTML = coinLink("other") +
        embeddedItemBoxScript({ items: [COIN_ITEM] }, "other") +
        embeddedItemBoxScript({ items: [COIN_ITEM] }, "caster");
    }

    const result = await listItemCandidates();
    expect(result.fetchError).toBeUndefined();
    expect(result.candidates).toMatchObject([
      { index: 0, userId: "caster", itemId: "coin" }
    ]);
  });

  it("配信者を特定できないときはページ上の候補を使わず理由を返す", async () => {
    document.body.innerHTML = coinLink("other");
    expect(await listItemCandidates()).toMatchObject({ candidates: [], error: expect.stringMatching(/配信者/) });
  });

  it("別の配信者宛てしかないときは候補を出さず理由を返す", async () => {
    setBroadcasterMeta("caster");
    stubFetchResponse(coinLink("other"));
    expect(await listItemCandidates()).toMatchObject({ candidates: [], error: expect.stringMatching(/送信先/) });
  });

  it("送信ウィンドウの宛先だけで表示中の配信者を決めない", async () => {
    document.body.innerHTML = '<div id="tw-item-window" data-target-user-id="other"></div>' + coinLink("other");
    const fetchMock = stubFetchResponse("", 503);
    expect(await listItemCandidates()).toMatchObject({ candidates: [], error: expect.stringMatching(/配信者/) });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("取得中に配信者が変わったら古い一覧を使わない", async () => {
    setBroadcasterMeta("caster");
    stubFetchResponse(coinLink("caster"));
    const pending = listItemCandidates();
    setBroadcasterMeta("other");
    expect(await pending).toMatchObject({ candidates: [], error: expect.stringMatching(/配信者/) });
  });

  it("normalizes labels", () => {
    expect(normalizeText("  お茶\n  送信  ")).toBe("お茶 送信");
  });

  it("builds labels from TwitCasting item DOM", () => {
    document.body.innerHTML = `
      <a href="javascript:giftItem('c:studying777', 'coin', true);" class="tw-item-list-item">
        <img class="tw-item-list-item-icon" src="/img/item_coin.png" alt="コンティニューコイン" />
        <span class="tw-item-list-item-name">コンティニューコイン</span>
        <span class="tw-item-list-item-amount"><img src="/img/icon_point.png" alt="" /> 50</span>
      </a>
    `;

    const item = document.querySelector<HTMLElement>(".tw-item-list-item");

    if (!item) {
      throw new Error("item was not rendered");
    }

    expect(getElementLabel(item)).toBe("コンティニューコイン 50");
  });

  it("does not list sidebar or unrelated interactive elements", async () => {
    document.body.innerHTML = `
      <button>サイドバー</button>
      <a href="/search">検索する</a>
      <div role="button">通知リスト</div>
    `;

    expect(await listWithPoints()).toMatchObject({
      candidates: []
    });
  });

  it("lists selectable TwitCasting item candidates without text input", async () => {
    setBroadcasterMeta();
    stubFetchResponse("", 503);
    document.body.innerHTML = `
      <div class="tw-item-list">
        <a href="javascript:giftItem('c:studying777', 'coin', true);" class="tw-item-list-item">
          <div class="tw-item-list-item-icon-container">
            <img class="tw-item-list-item-icon" src="/img/item_coin.png" alt="コンティニューコイン" />
          </div>
          <span class="tw-item-list-item-name">コンティニューコイン</span>
          <span class="tw-item-list-item-amount"><img src="/img/icon_point.png" alt="" /> 50</span>
        </a>
        <a href="javascript:giftItem('c:studying777', 'coin_baku5', true);" class="tw-item-list-item">
          <span class="tw-item-list-item-name">コンティニューコイン爆</span>
          <span class="tw-item-list-item-amount">250</span>
        </a>
      </div>
    `;

    expect(await listWithPoints()).toMatchObject({
      candidates: [
        { index: 0, label: "コンティニューコイン 50" },
        { index: 1, label: "コンティニューコイン爆 250" }
      ]
    });
  });

  it("lists embedded TwitCasting items before the page item list is opened", async () => {
    setBroadcasterMeta();
    stubFetchResponse("", 503);
    setEmbeddedItemBox({
      items: [
        COIN_ITEM,
        {
          item_id: "tea.baku",
          name: "お茶ｘ10",
          point: 100,
          image_url: "/img/item_tea_10.summer.png"
        }
      ],
      paid_gifts: []
    });

    expect(await listWithPoints()).toMatchObject({
      candidates: [
        {
          index: 0,
          label: "コンティニューコイン 50",
          userId: "c:studying777",
          itemId: "coin",
          point: 50,
          imageUrl: "https://twitcasting.tv/img/item_coin.png"
        },
        {
          index: 1,
          label: "お茶ｘ10 100",
          userId: "c:studying777",
          itemId: "tea.baku",
          point: 100,
          imageUrl: "https://twitcasting.tv/img/item_tea_10.summer.png"
        }
      ]
    });
  });

  it("loads the hidden TwitCasting item list from gearajax before falling back to embedded items", async () => {
    setBroadcasterMeta();
    setEmbeddedItemBox({ items: [COIN_ITEM], paid_gifts: [] });
    const fetchMock = stubFetchResponse(`
          <div class="tw-item-list">
            <a href="javascript:giftItem('c:studying777', 'clap', true);" class="tw-item-list-item">
              <img class="tw-item-list-item-icon" src="/img/item_clap.png" alt="拍手">
              <span class="tw-item-list-item-name">拍手</span>
              <span class="tw-item-list-item-amount">15</span>
            </a>
            <a href="javascript:giftItem('c:studying777', 'coin_baku5', true);" class="tw-item-list-item">
              <img class="tw-item-list-item-icon" src="/img/item_coin_baku5.png" alt="コンティニューコイン爆">
              <span class="tw-item-list-item-name">コンティニューコイン爆</span>
              <span class="tw-item-list-item-amount">250</span>
            </a>
          </div>
        `);

    await expect(listWithPoints()).resolves.toMatchObject({
      candidates: [
        {
          index: 0,
          label: "拍手 15",
          userId: "c:studying777",
          itemId: "clap",
          point: 15,
          imageUrl: "https://twitcasting.tv/img/item_clap.png"
        },
        {
          index: 1,
          label: "コンティニューコイン爆 250",
          userId: "c:studying777",
          itemId: "coin_baku5",
          point: 250,
          imageUrl: "https://twitcasting.tv/img/item_coin_baku5.png"
        }
      ]
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/gearajax.php?c=sendgift&tuser=c%3Astudying777",
      expect.objectContaining({
        credentials: "include",
        headers: {
          "X-Requested-With": "XMLHttpRequest"
        },
        signal: expect.any(AbortSignal)
      })
    );
  });

  it("取得した一覧と表示中の候補に有効なIDがなければ埋め込み候補を使う", async () => {
    setBroadcasterMeta("caster");
    setEmbeddedItemBox({ items: [COIN_ITEM] }, "caster");
    document.body.insertAdjacentHTML("beforeend", `
      <a href="javascript:giftItem('caster', ' ', true)" class="tw-item-list-item">
        <span class="tw-item-list-item-name">お茶</span>
      </a>`);
    stubFetchResponse(`
      <div class="tw-item-list-item"><span class="tw-item-list-item-name">ケーキ</span></div>
      <a href="javascript:giftItem('', 'tea', true)" class="tw-item-list-item">
        <span class="tw-item-list-item-name">お茶</span>
      </a>`);

    const { candidates } = await listItemCandidates();
    expect(candidates).toMatchObject([{ userId: "caster", itemId: COIN_ITEM.item_id }]);
  });

  it("埋め込みデータの空白IDや送信先のない呼び出しを候補にしない", async () => {
    setBroadcasterMeta("caster");
    stubFetchResponse("", 503);
    document.body.innerHTML =
      embeddedItemBoxScript({ items: [COIN_ITEM] }, " ") +
      embeddedItemBoxScript({ items: [{ ...COIN_ITEM, item_id: " " }] }, "caster") +
      `<script>initItemBoxWebUI(null, {"items":[{"name":"お茶","item_id":"tea"}]})</script>`;

    expect((await listItemCandidates()).candidates).toEqual([]);
  });

  it.each([50, 0])("一覧取得が失敗したら初期残高よりポイントページの %i pt を優先する", async (points) => {
    setBroadcasterMeta("caster");
    document.body.innerHTML = `
      <nav class="tw-global-header" data-user-id="viewer"></nav>
      ${embeddedItemBoxScript({ items: [COIN_ITEM], available_point: 500 }, "caster")}`;
    vi.stubGlobal("fetch", async (url: string) => url === "/viewer/points"
      ? new Response(`<p>利用可能ポイント ${points} pt</p>`)
      : new Response("", { status: 503 }));

    expect((await listWithPoints()).pointStatus?.availablePoints).toBe(points);
  });

  it("利用可能ポイントは一覧、ポイントページ、表示中のページ、初期値の順で使う", async () => {
    document.body.innerHTML = `
      <div id="tw-item-window-data">利用可能ポイント 200 pt</div>
      ${embeddedItemBoxScript({ items: [], available_point: 500 }, "caster")}`;
    const account = Promise.resolve({ availablePoints: 50 });

    expect((await getPointStatus({ availablePoints: 0 }, account))?.availablePoints).toBe(0);
    expect((await getPointStatus(undefined, account))?.availablePoints).toBe(50);
    expect((await getPointStatus())?.availablePoints).toBe(200);
  });

  it("returns available points from the TwitCasting item window", async () => {
    setBroadcasterMeta();
    const fetchMock = stubFetchResponse(`
          <div id="tw-item-window-data">
            <p class="tw-item-point-status">利用可能ポイント 340 pt</p>
            <div class="tw-item-list">
              <a href="javascript:giftItem('c:studying777', 'coin', true);" class="tw-item-list-item">
                <span class="tw-item-list-item-name">コンティニューコイン</span>
                <span class="tw-item-list-item-amount">50</span>
              </a>
            </div>
          </div>
        `);

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: { availablePoints: 340 },
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
  });

  it("returns available points from the TwitCasting point purchase heading", async () => {
    setBroadcasterMeta();
    const fetchMock = stubFetchResponse(`
          <div id="tw-item-window-data">
            <div class="tw-item-owned-point">
              <span>32</span>
              <a href="/indexgift.php">ポイント購入</a>
            </div>
            <div class="tw-item-list">
              <a href="javascript:giftItem('c:studying777', 'clap', true);" class="tw-item-list-item">
                <span class="tw-item-list-item-name">拍手</span>
                <span class="tw-item-list-item-amount">15</span>
              </a>
              <a href="javascript:giftItem('c:studying777', 'coin', true);" class="tw-item-list-item">
                <span class="tw-item-list-item-name">コンティニューコイン</span>
                <span class="tw-item-list-item-amount">50</span>
              </a>
            </div>
          </div>
        `);

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: { availablePoints: 32 },
      candidates: [
        {
          label: "拍手 15",
          point: 15
        },
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
  });

  it("prefers the item window when reading fallback point purchase text", async () => {
    setBroadcasterMeta();
    stubFetchResponse("", 503);
    document.body.innerHTML = `
      <aside>999 ポイント購入</aside>
      <div id="tw-item-window-data">
        <div class="tw-item-owned-point">
          <span>32</span>
          <a href="/indexgift.php">ポイント購入</a>
        </div>
        <div class="tw-item-list">
          <a href="javascript:giftItem('c:studying777', 'clap', true);" class="tw-item-list-item">
            <span class="tw-item-list-item-name">拍手</span>
            <span class="tw-item-list-item-amount">15</span>
          </a>
        </div>
      </div>
    `;

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: { availablePoints: 32 },
      candidates: [
        {
          label: "拍手 15",
          point: 15
        }
      ]
    });
  });

  it("returns point recovery from the TwitCasting item window", async () => {
    setBroadcasterMeta();
    const fetchMock = stubFetchResponse(`
          <div id="tw-item-window-data">
            <section>
              <h3>所持中</h3>
              <p>ポイント</p>
              <p>有料ポイント 0 含む</p>
              <p>あと1時間50分で</p>
              <p>132ptに回復</p>
            </section>
            <div class="tw-item-list">
              <a href="javascript:giftItem('c:studying777', 'coin', true);" class="tw-item-list-item">
                <span class="tw-item-list-item-name">コンティニューコイン</span>
                <span class="tw-item-list-item-amount">50</span>
              </a>
            </div>
          </div>
        `);

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: {
        pointRecovery: {
          remainingText: "あと1時間50分で",
          recoveredPoints: 132
        }
      },
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
  });

  it("keeps available points from gearajax when item candidates fall back to embedded data", async () => {
    setBroadcasterMeta();
    setEmbeddedItemBox({ items: [COIN_ITEM], paid_gifts: [] });
    stubFetchResponse(`
          <div id="tw-item-window-data">
            <p class="tw-item-point-status">利用可能ポイント 340 pt</p>
          </div>
        `);

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: { availablePoints: 340 },
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
  });

  it("uses gearajax embedded available_point as available points", async () => {
    setBroadcasterMeta();
    setEmbeddedItemBox({ items: [COIN_ITEM], paid_gifts: [] });
    stubFetchResponse(`
          <div id="tw-item-window-data">
            <section>
              <h3>所持中</h3>
              <p>ポイント</p>
              <p>有料ポイント 0 含む</p>
              <p>あと1時間50分で</p>
              <p>132ptに回復</p>
            </section>
            ${embeddedItemBoxScript({
              point: 132,
              available_point: 32,
              items: [],
              paid_gifts: []
            })}
          </div>
        `);

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: {
        availablePoints: 32,
        pointRecovery: {
          remainingText: "あと1時間50分で",
          recoveredPoints: 132
        }
      },
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
  });

  it("keeps point recovery from gearajax when item candidates fall back to embedded data", async () => {
    setBroadcasterMeta();
    setEmbeddedItemBox({ items: [COIN_ITEM], paid_gifts: [] });
    stubFetchResponse(`
          <div id="tw-item-window-data">
            <p>あと1時間50分で</p>
            <p>132ptに回復</p>
          </div>
        `);

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: {
        pointRecovery: {
          remainingText: "あと1時間50分で",
          recoveredPoints: 132
        }
      },
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
  });

  it("ポイントページで先行する本文を含めず、画面と背景で同じ回復待ちを読む", async () => {
    const html = "<p>あとで見る viewer@example.invalid</p><p>利用可能ポイント 20 pt</p><p>あと5分で100&thinsp;ptに回復</p>";
    stubFetchResponse(html);
    const status = await getAccountPointStatus("viewer1");
    expect(status?.pointRecovery).toEqual({ remainingText: "あと5分で", recoveredPoints: 100 });
    expect(parsePointRecoverySnapshotFromHtml(html, "viewer1", 1)?.remainingText)
      .toBe(status?.pointRecovery?.remainingText);
  });

  it("読めない回復表示と回復待ちなしを区別する", async () => {
    stubFetchResponse("<p>利用可能ポイント 20 pt</p><p>あと数分で100ptに回復</p>");
    await expect(getAccountPointStatus("viewer1")).resolves.toEqual({ availablePoints: 20, pointRecovery: null });
  });

  it.each(["script", "style"])("ポイントページの%s内の回復待ちは取得時も通知時も無視する", async (tag) => {
    const html = `<p>利用可能ポイント 100 pt</p><${tag}>あと30分で100ptに回復</${tag}>`;
    stubFetchResponse(html);

    await expect(getAccountPointStatus("viewer1")).resolves.toEqual({ availablePoints: 100 });
    expect(parsePointRecoverySnapshotFromHtml(html, "viewer1", 1000)).toMatchObject({
      availablePoints: 100,
      hasPendingRecovery: false
    });
  });

  it("loads point status from the logged-in user's points page", async () => {
    setBroadcasterMeta();
    document.body.innerHTML = `
      <nav class="tw-global-header" data-user-id="zaichu6"></nav>
      ${embeddedItemBoxScript({
        available_point: 32,
        items: [COIN_ITEM],
        paid_gifts: []
      })}
    `;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/zaichu6/points") {
        return new Response(
          `
            <ul class="tw-point-having-props-display">
              <li>
                <span>
                  <span class="tw-point-having-props-display__name">
                    <span>ポイント</span>
                    <span class="tw-point-having-props-display__desc">
                      <img src="/img/icon_point_paid.png" alt=""> 有料ポイント 0 含む
                    </span>
                  </span>
                  <span class="tw-point-having-props-display__amount">2</span>
                </span>
              </li>
            </ul>
            <div class="tw-paragraph-secondary">
              あと<strong>11時間28分</strong>で<br><strong>102</strong>ptに回復
            </div>
          `,
          { status: 200 }
        );
      }

      return new Response("", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: {
        availablePoints: 32,
        ownedPoints: 2,
        paidPoints: 0,
        pointRecovery: {
          remainingText: "あと11時間28分で",
          recoveredPoints: 102
        }
      },
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/zaichu6/points",
      expect.objectContaining({
        credentials: "include",
        signal: expect.any(AbortSignal)
      })
    );
  });

  it("returns item candidates when the logged-in user's points page times out", async () => {
    setBroadcasterMeta();
    vi.useFakeTimers();
    document.body.innerHTML = `
      <nav class="tw-global-header" data-user-id="zaichu6"></nav>
      ${embeddedItemBoxScript({
        available_point: 32,
        items: [COIN_ITEM],
        paid_gifts: []
      })}
    `;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === "/zaichu6/points") {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true }
          );
        });
      }

      return Promise.resolve(new Response("", { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const resultPromise = listWithPoints();

      await vi.advanceTimersByTimeAsync(5000);

      await expect(resultPromise).resolves.toMatchObject({
        pointStatus: {
          availablePoints: 32
        },
        candidates: [
          {
            label: "コンティニューコイン 50",
            point: 50
          }
        ]
      });
      expect(fetchMock).toHaveBeenCalledWith(
        "/zaichu6/points",
        expect.objectContaining({
          credentials: "include",
          signal: expect.any(AbortSignal)
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to embedded candidates when the item list fetch hangs", async () => {
    vi.useFakeTimers();
    setBroadcasterMeta();
    setEmbeddedItemBox({
      available_point: 32,
      items: [COIN_ITEM],
      paid_gifts: []
    });
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.startsWith("/gearajax.php")) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true }
          );
        });
      }

      return Promise.resolve(new Response("", { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const resultPromise = listWithPoints();

      await vi.advanceTimersByTimeAsync(5000);

      await expect(resultPromise).resolves.toMatchObject({
        pointStatus: {
          availablePoints: 32
        },
        candidates: [
          {
            label: "コンティニューコイン 50",
            point: 50
          }
        ]
      });
      expect(fetchMock).toHaveBeenCalledWith(
        "/gearajax.php?c=sendgift&tuser=c%3Astudying777",
        expect.objectContaining({
          credentials: "include",
          signal: expect.any(AbortSignal)
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not load a points page from unrelated data-user-id attributes", async () => {
    document.body.innerHTML = `
      <div class="tw-user-header" data-user-id="c:studying777"></div>
      ${embeddedItemBoxScript({
        available_point: 32,
        items: [COIN_ITEM],
        paid_gifts: []
      })}
    `;
    const fetchMock = stubFetchResponse("", 404);

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: {
        availablePoints: 32
      },
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
    expect(fetchMock).not.toHaveBeenCalledWith("/c%3Astudying777/points", expect.anything());
  });

  it("does not use embedded top-level point as available points", async () => {
    setBroadcasterMeta();
    stubFetchResponse("", 503);
    setEmbeddedItemBox({
      point: 132,
      items: [COIN_ITEM],
      paid_gifts: []
    });

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: undefined,
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
  });

  it("uses embedded available_point as available points", async () => {
    setBroadcasterMeta();
    stubFetchResponse("", 503);
    setEmbeddedItemBox({
      point: 132,
      available_point: 32,
      items: [COIN_ITEM],
      paid_gifts: []
    });

    await expect(listWithPoints()).resolves.toMatchObject({
      pointStatus: { availablePoints: 32 },
      candidates: [
        {
          label: "コンティニューコイン 50",
          point: 50
        }
      ]
    });
  });

  it("ignores broken embedded JSON without throwing", async () => {
    setBroadcasterMeta();
    stubFetchResponse("", 503);
    document.body.innerHTML = `
      <script>
        window.TwScripts.ItemBoxWebUI.initItemBoxWebUI(
          "c:studying777",
          null,
          "https://frontendapi.twitcasting.tv",
          {"items": [{"item_id": }
        );
      </script>
    `;

    await expect(listWithPoints()).resolves.toMatchObject({ candidates: [] });
  });

  it("ignores embedded calls without items without throwing", async () => {
    setBroadcasterMeta();
    stubFetchResponse("", 503);
    document.body.innerHTML = `
      <script>
        window.TwScripts.ItemBoxWebUI.initItemBoxWebUI(
          "c:studying777",
          null,
          "https://frontendapi.twitcasting.tv",
          {"no_items": []},
          false,
          false,
          false
        );
      </script>
    `;

    await expect(listWithPoints()).resolves.toMatchObject({ candidates: [] });
  });

  it("keeps embedded items with their own recipient across calls in one script", async () => {
    setBroadcasterMeta("beta");
    stubFetchResponse("", 503);
    document.body.innerHTML = String.raw`
      <script>
        initItemBoxWebUI("alpha", null, "(", {"no_items":[]});
        initItemBoxWebUI("beta", getOptions(), "text \")", {"items":[{"item_id":"tea","name":"お茶"}]});
      </script>
    `;

    await expect(listItemCandidates()).resolves.toMatchObject({
      candidates: [{ userId: "beta", itemId: "tea" }]
    });
  });

  it("prefers ajax available points over document and embedded data", async () => {
    document.body.innerHTML = `
      <div id="tw-item-window-data">
        <p class="tw-item-point-status">利用可能ポイント 32 pt</p>
      </div>
      ${embeddedItemBoxScript({
        available_point: 99,
        items: [],
        paid_gifts: []
      })}
    `;

    await expect(getPointStatus({ availablePoints: 340 })).resolves.toMatchObject({
      availablePoints: 340
    });
  });

  it("prefers account point details over ajax and document data", async () => {
    document.body.innerHTML = `
      <nav class="tw-global-header" data-user-id="zaichu6"></nav>
      <div id="tw-item-window-data">
        <ul class="tw-point-having-props-display">
          <li>
            <span>
              <span class="tw-point-having-props-display__name">
                <span>ポイント</span>
                <span class="tw-point-having-props-display__desc">
                  有料ポイント 20 含む
                </span>
              </span>
              <span class="tw-point-having-props-display__amount">20</span>
            </span>
          </li>
        </ul>
      </div>
    `;
    const fetchMock = stubFetchResponse(`
          <ul class="tw-point-having-props-display">
            <li>
              <span>
                <span class="tw-point-having-props-display__name">
                  <span>ポイント</span>
                  <span class="tw-point-having-props-display__desc">
                    有料ポイント 0 含む
                  </span>
                </span>
                <span class="tw-point-having-props-display__amount">2</span>
              </span>
            </li>
          </ul>
        `);

    await expect(
      getPointStatus({ availablePoints: 340, ownedPoints: 10, paidPoints: 10 })
    ).resolves.toMatchObject({
      availablePoints: 340,
      ownedPoints: 2,
      paidPoints: 0
    });
  });

  it("parses TwitCasting giftItem href", () => {
    document.body.innerHTML = `
      <a href="javascript:giftItem('c:studying777', 'coin', true);" class="tw-item-list-item">
        <span class="tw-item-list-item-name">コンティニューコイン</span>
      </a>
    `;
    const item = document.querySelector<HTMLElement>(".tw-item-list-item");

    if (!item) {
      throw new Error("item was not rendered");
    }

    expect(parseGiftItemCall(item)).toEqual({
      userId: "c:studying777",
      itemId: "coin"
    });
  });
});
