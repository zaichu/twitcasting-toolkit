import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAllItemCandidates,
  getElementLabel,
  getLoggedInUserId,
  parseGiftItemCall
} from "./itemCandidates";
import {
  getElementLabel as getElementLabelFromSender,
  getLoggedInUserId as getLoggedInUserIdFromSender,
  getPointStatus,
  listItemCandidates,
  parseGiftItemCall as parseGiftItemCallFromSender
} from "./itemSender";
import { mergePointStatus } from "./pointStatus";

describe("itemSender split wiring", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    window.history.replaceState({}, "", "/example");
  });

  it("exposes the same candidate entry points from the split modules", () => {
    document.body.innerHTML = `
      <a href="javascript:giftItem('c:studying777', 'coin', true);" class="tw-item-list-item">
        <img class="tw-item-list-item-icon" src="/img/item_coin.png" alt="コンティニューコイン" />
        <span class="tw-item-list-item-name">コンティニューコイン</span>
        <span class="tw-item-list-item-amount">50</span>
      </a>
      <div class="tw-global-header" data-user-id="viewer123"></div>
    `;
    const item = document.querySelector<HTMLElement>(".tw-item-list-item");

    if (!item) {
      throw new Error("item was not rendered");
    }

    expect(getElementLabel(item)).toBe(getElementLabelFromSender(item));
    expect(parseGiftItemCall(item)).toEqual(parseGiftItemCallFromSender(item));
    expect(getLoggedInUserId()).toBe(getLoggedInUserIdFromSender());
    expect(getAllItemCandidates()).toMatchObject([
      { label: "コンティニューコイン 50", userId: "c:studying777", itemId: "coin" }
    ]);
  });

  it("falls back to embedded candidates when ajax returns no items", async () => {
    document.head.innerHTML = `
      <meta name="tc-page-variables" content="{&quot;broadcaster_id&quot;:&quot;c:studying777&quot;}">
    `;
    document.body.innerHTML = `
      <script>
        initItemBoxWebUI("c:studying777", {"items": [
          {"item_id": "coin", "name": "コンティニューコイン", "point": 50, "image_url": "/img/item_coin.png"}
        ], "available_point": 120});
      </script>
    `;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(`<div>no items here</div>`, { status: 200 }))
    );

    const { candidates, ajaxPointStatus } = await listItemCandidates();
    const pointStatus = await getPointStatus(ajaxPointStatus);

    expect(candidates).toMatchObject([
      { label: "コンティニューコイン 50", userId: "c:studying777", itemId: "coin" }
    ]);
    expect(pointStatus).toMatchObject({ availablePoints: 120 });
  });

  it("keeps ajax points ahead of the displayed document in the split aggregation", async () => {
    document.head.innerHTML = `
      <meta name="tc-page-variables" content="{&quot;broadcaster_id&quot;:&quot;c:studying777&quot;}">
    `;
    document.body.innerHTML = `
      <div id="tw-item-window-data">
        <p class="tw-item-point-status">利用可能ポイント 30 pt</p>
      </div>
    `;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(`<div>no items here</div>`, { status: 200 }))
    );

    const { ajaxPointStatus } = await listItemCandidates();
    const merged = mergePointStatus({ availablePoints: 340 }, ajaxPointStatus, undefined);

    expect(merged).toMatchObject({ availablePoints: 340 });
    await expect(getPointStatus({ availablePoints: 340 })).resolves.toMatchObject({
      availablePoints: 340
    });
  });
});
