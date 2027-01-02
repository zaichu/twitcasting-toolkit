import { resolve } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";

// Chromium は拡張のポップアップを通常のタブ以外のターゲットとして開く。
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

const test = base.extend<{ live: Page }>({
  live: async ({ playwright }, use) => {
    const context = await playwright.chromium.launchPersistentContext("", {
      channel: "chromium",
      offline: true,
      serviceWorkers: "block",
      args: [
        `--disable-extensions-except=${dist}`,
        `--load-extension=${dist}`,
        "--host-resolver-rules=MAP * ~NOTFOUND",
        "--proxy-server=http://127.0.0.1:1",
        "--disable-quic"
      ]
    });
    const unexpected: string[] = [];
    try {
      context.on("response", response => {
        if (/^https?:/.test(response.url()) && !response.headers()["x-test-fixture"]) {
          unexpected.push(response.url());
        }
      });
      await context.route(/^https?:/, async (route) => {
        const request = route.request();
        const url = request.url();
        if (request.method() === "GET" && (url === liveUrl || url === listUrl)) {
          await route.fulfill({
            headers: { "x-test-fixture": "1" },
            contentType: "text/html",
            body: url === liveUrl ? liveHtml : itemList
          });
          return;
        }
        unexpected.push(`${request.method()} ${url}`);
        await route.abort();
      });
      await context.routeWebSocket(/.*/, async (socket) => {
        unexpected.push(socket.url());
        await socket.close();
      });
      const live = context.pages()[0];
      await live.goto(liveUrl);
      await live.locator("html[data-twit-casting-toolkit-send-guard]").waitFor();
      await live.evaluate(installGiftItem);
      await use(live);
    } finally {
      await context.close();
      expect(unexpected, "模擬応答以外の通信を検出").toEqual([]);
    }
  }
});

async function start(live: Page) {
  const context = live.context();
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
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
