import { resolve } from "node:path";
import { expect, test as base, type BrowserType, type Page, type Request } from "@playwright/test";

// ポップアップは Chromium の other ターゲット。更新後に page イベントが届かない場合は Playwright のこの非公開設定を確認する。
process.env.PW_CHROMIUM_ATTACH_TO_OTHER = "1";

const dist = resolve("dist");
const liveUrl = "https://twitcasting.tv/fixture_stream";
const listUrl = "https://twitcasting.tv/gearajax.php?c=sendgift&tuser=fixture_stream";
const itemList = `
  <a class="tw-item-list-item" href="javascript:giftItem('fixture_stream','fixture_star',true)">
    <span class="tw-item-list-item-name">架空の星</span>
  </a>`;

const liveHtml = `
  <!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
  <meta http-equiv="Content-Security-Policy" content="worker-src 'none'">
  <div class="tw-user-header" data-user-id="fixture_stream"></div>
  <template>
    <form id="gift_form">
      <input type="hidden" name="action">
      <button type="button" id="messagelink">送る</button>
      <button type="button" id="close">閉じる</button>
    </form>
  </template>
  <ol id="opened"></ol>
  <ol id="clicked"></ol>`;

function installGiftItem() {
  const record = (list: string, value: string) => {
    const entry = document.createElement("li");
    entry.textContent = value;
    document.querySelector(list)!.append(entry);
  };
  Object.assign(window, {
    giftItem(broadcaster_id: string, item_id: string, usePoint: boolean) {
      record("#opened", JSON.stringify([broadcaster_id, item_id, usePoint]));
      document.querySelector("#gift_form")?.remove();
      document.body.append(document.querySelector("template")!.content.cloneNode(true));
      const form = document.querySelector<HTMLFormElement>("#gift_form")!;
      const action = form.querySelector<HTMLInputElement>("[name=action]")!;
      action.value = JSON.stringify({ action: { type: "send_gift", broadcaster_id, item_id } });
      const send = form.querySelector<HTMLButtonElement>("#messagelink")!;
      send.onclick = () => {
        record("#clicked", action.value);
        send.disabled = true;
      };
      form.querySelector<HTMLButtonElement>("#close")!.onclick = (event) => {
        if (event.isTrusted) form.remove();
      };
    }
  });
}

const isFixture = (request: Request) =>
  !request.serviceWorker() && request.method() === "GET" &&
  (request.url() === liveUrl || request.url() === listUrl);

async function withExtension(chromium: BrowserType, use: (live: Page) => Promise<void>) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    offline: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--enable-unsafe-extension-debugging",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--proxy-server=http://127.0.0.1:1",
      "--disable-quic"
    ]
  });
  const unexpected: string[] = [];
  try {
    context.on("request", request => {
      if (/^https?:/.test(request.url()) && !isFixture(request)) {
        const source = request.serviceWorker() ? "Worker" : "Page";
        unexpected.push(`${source} ${request.method()} ${request.url()}`);
      }
    });
    context.on("response", response => {
      if (/^https?:/.test(response.url()) && !response.headers()["x-test-fixture"]) {
        unexpected.push(response.url());
      }
    });
    await context.route(/^https?:/, async (route) => {
      if (!isFixture(route.request())) return route.abort();
      await route.fulfill({
        headers: { "x-test-fixture": "1" },
        contentType: "text/html",
        body: route.request().url() === liveUrl ? liveHtml : itemList
      });
    });
    await context.routeWebSocket(/.*/, async (socket) => {
      unexpected.push(socket.url());
      await socket.close();
    });
    // 起動直後の要求も捕捉する。serviceWorkers: "block" は拡張 Worker の通信監視まで無効にする。
    const cdp = await context.browser()!.newBrowserCDPSession();
    await cdp.send("Extensions.loadUnpacked", { path: dist });
    const live = context.pages()[0];
    await live.goto(liveUrl);
    await live.locator("html[data-twit-casting-toolkit-send-guard]").waitFor();
    await live.evaluate(installGiftItem);
    await use(live);
  } finally {
    await context.close();
  }
  if (unexpected.length) {
    throw new Error(`模擬応答以外の通信を検出\n${unexpected.join("\n")}`);
  }
}

const test = base.extend<{ live: Page }>({
  live: async ({ playwright }, use) => withExtension(playwright.chromium, use)
});

function background(live: Page) {
  const context = live.context();
  return context.serviceWorkers()[0] ?? context.waitForEvent("serviceworker");
}

base("拡張の Worker が通信失敗を処理してもテストは失敗する", async ({ playwright }) => {
  const url = "https://worker.invalid/fixture";
  await expect(withExtension(playwright.chromium, async live => {
    const worker = await background(live);
    const blocked = await worker.evaluate(url => fetch(url).then(() => false, () => true), url);
    expect(blocked).toBe(true);
  })).rejects.toThrow(new Error(`模擬応答以外の通信を検出\nWorker GET ${url}`));
});

async function start(live: Page) {
  const worker = await background(live);
  const [popup] = await Promise.all([
    live.context().waitForEvent("page"),
    worker.evaluate(() => chrome.action.openPopup())
  ]);
  await popup.getByRole("spinbutton").fill("2");
  await popup.getByRole("button", { name: /実行/ }).click();
  return popup;
}

const clicks = (live: Page) => live.locator("#clicked li");
const opened = (live: Page) => live.locator("#opened li");
const finish = (live: Page) => live.locator("#gift_form").evaluate(form => form.remove());

test("MAIN world で選択した品を開き、応答を待ってから次を送る", async ({ live }) => {
  await live.clock.install();
  const popup = await start(live);
  await expect(clicks(live)).toHaveCount(1);
  await expect(opened(live)).toHaveText([JSON.stringify(["fixture_stream", "fixture_star", true])]);
  await live.clock.runFor(600);
  await expect(opened(live)).toHaveCount(1);
  await finish(live);
  await expect(clicks(live)).toHaveCount(2);
  await finish(live);
  await expect(popup.getByRole("status")).toContainText(/2\s*\/\s*2/);
  await expect(opened(live)).toHaveCount(2);
});

test("応答待ちに利用者が閉じると、それ以降クリックしない", async ({ live }) => {
  await live.clock.install();
  await start(live);
  await expect(clicks(live)).toHaveCount(1);
  await live.getByRole("button", { name: "閉じる" }).click();
  await live.clock.runFor(600);
  expect(await clicks(live).count()).toBe(1);
  await live.waitForFunction(() => !("twitCastingToolkitSending" in window));
  await expect(live.locator("#gift_form")).toHaveCount(0);
  await expect(opened(live)).toHaveCount(1);
});

test("ポップアップを開き直しても送信中は重ねて実行できない", async ({ live }) => {
  const popup = await start(live);
  await expect(clicks(live)).toHaveCount(1);
  await popup.close();
  const reopened = await start(live);
  await expect(reopened.getByRole("status")).toContainText(/前の送信/);
  await expect(opened(live)).toHaveCount(1);
  await expect(clicks(live)).toHaveCount(1);
  await finish(live);
  await expect(clicks(live)).toHaveCount(2);
  await finish(live);
  await live.waitForFunction(() => !("twitCastingToolkitSending" in window));
  await expect(clicks(live)).toHaveCount(2);
});

for (const field of ["broadcaster_id", "item_id"]) {
  test(`クリック直前に ${field} が変わったフォームは送らない`, async ({ live }) => {
    await live.evaluate((key) => {
      document.addEventListener("pointerdown", () => {
        const input = document.querySelector<HTMLInputElement>("#gift_form [name=action]")!;
        const data = JSON.parse(input.value);
        data.action[key] = "fixture_other";
        input.value = JSON.stringify(data);
      }, { once: true });
    }, field);
    const popup = await start(live);
    await expect(popup.getByRole("status")).toContainText(/一致/);
    await expect(opened(live)).toHaveCount(1);
    await expect(clicks(live)).toHaveCount(0);
  });
}

test("通信失敗でボタンが再び有効になっても次を送らない", async ({ live }) => {
  const popup = await start(live);
  await expect(clicks(live)).toHaveCount(1);
  await expect(live.locator("#messagelink")).toBeDisabled();
  await live.locator("#messagelink").evaluate((button: HTMLButtonElement) => {
    button.disabled = false;
  });
  await expect(popup.getByRole("status")).toContainText(/通信に失敗/);
  await expect(clicks(live)).toHaveCount(1);
  await expect(opened(live)).toHaveCount(1);
});

test("応答がなく結果不明になったら次を送らない", async ({ live }) => {
  await live.clock.install();
  const popup = await start(live);
  await expect(clicks(live)).toHaveCount(1);
  await live.clock.fastForward(11_000);
  await expect(popup.getByRole("status")).toContainText(/結果を確認できません/);
  await expect(clicks(live)).toHaveCount(1);
  await expect(opened(live)).toHaveCount(1);
});
