import { vi } from "vitest";

export const COIN_ITEM = {
  item_id: "coin",
  name: "コンティニューコイン",
  point: 50,
  image_url: "/img/item_coin.png"
};

export function resetItemSenderTestState(): void {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  window.history.replaceState({}, "", "/example");
}

export function embeddedItemBoxScript(
  payload: Record<string, unknown>,
  userId = "c:studying777"
): string {
  return `<script>
        window.TwScripts.ItemBoxWebUI.initItemBoxWebUI(
          ${JSON.stringify(userId)},
          null,
          "https://frontendapi.twitcasting.tv",
          ${JSON.stringify(payload)},
          false,
          false,
          false
        );
      </script>`;
}

export function setEmbeddedItemBox(
  payload: Record<string, unknown>,
  userId = "c:studying777"
): void {
  document.body.innerHTML = embeddedItemBoxScript(payload, userId);
}

export function setBroadcasterMeta(userId = "c:studying777"): void {
  document.head.innerHTML = `<meta name="tc-page-variables" content="{&quot;broadcaster_id&quot;:&quot;${userId}&quot;}">`;
}

export function stubFetchResponse(body: string, status = 200): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async () => new Response(body, { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
