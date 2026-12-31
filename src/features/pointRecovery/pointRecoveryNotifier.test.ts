import { describe, expect, it } from "vitest";
import {
  buildPointRecoverySnapshot,
  didPointRecoveryComplete,
  getNextCheckDelayMs,
  isPointRecoveryObservedMessage,
  parsePointRecoverySnapshotFromHtml,
  POINT_RECOVERY_FEATURE,
  POINT_RECOVERY_OBSERVED_MESSAGE_TYPE,
  POINT_RECOVERY_OBSERVED_TYPE,
  POINT_RECOVERY_RECHECK_BUFFER_MS,
  stripHtmlToText
} from "./pointRecoveryNotifier";
import { isPointRecoverySnapshot } from "../../extensionTypes";
import { parseRemainingMillisecondsFromText } from "../point/pointText";

describe("stripHtmlToText", () => {
  it("タグ・script・styleを除去してテキスト化する", () => {
    const html = `
      <html><head><style>.a{color:red}</style></head>
      <body>
        <script>console.log("x")</script>
        <div>利用可能ポイント <span>1,200</span></div>
      </body></html>
    `;

    expect(stripHtmlToText(html)).toBe("利用可能ポイント 1,200");
  });
});

const userId = "viewer1";
const observedAt = 1000;

describe("buildPointRecoverySnapshot", () => {
  it("残り時間があれば回復待ちのスナップショットを返す", () => {
    expect(
      buildPointRecoverySnapshot({ userId, observedAt, availablePoints: 500, remainingText: "あと1時間で" })
    ).toEqual({
      userId,
      observedAt,
      availablePoints: 500,
      hasPendingRecovery: true,
      remainingText: "あと1時間で"
    });
  });

  it("残り時間が無ければ回復待ちでないスナップショットを返す", () => {
    expect(buildPointRecoverySnapshot({ userId, observedAt, availablePoints: 100 })).toEqual({
      userId,
      observedAt,
      availablePoints: 100,
      hasPendingRecovery: false,
      remainingText: undefined
    });
  });
});

describe("parsePointRecoverySnapshotFromHtml", () => {
  it("script内の所有ポイント欄だけでは回復と判定しない", () => {
    const html = `<script type="text/template">
      <ul class="tw-point-having-props-display"><li>
        <span class="tw-point-having-props-display__name">ポイント</span>
        <span class="tw-point-having-props-display__amount">100</span>
      </li></ul>
    </script>`;
    expect(parsePointRecoverySnapshotFromHtml(html, userId, observedAt)).toBeUndefined();
  });

  it("ポイントも残り時間もないページでは観測結果を作らない", () => {
    expect(parsePointRecoverySnapshotFromHtml("<p>ログイン</p>", userId, observedAt)).toBeUndefined();
  });

  it("残高が不明なとき最終更新時刻から回復完了を判定しない", () => {
    const html = "<p>利用可能ポイント —</p><p>最終更新 12:00</p>";
    expect(parsePointRecoverySnapshotFromHtml(html, userId, observedAt)).toBeUndefined();
  });

  it("改行で分かれた別の案内を回復待ちの表示とつなげない", () => {
    const html = "<p>利用可能ポイント 100 pt</p><p>あと5分で終了</p>\n<p>100ptに回復しました</p>";
    expect(parsePointRecoverySnapshotFromHtml(html, userId, observedAt)).toMatchObject({
      availablePoints: 100,
      hasPendingRecovery: false
    });
  });

  it.each(["回復", "全回復"])("%sの時刻が読めないときは残高があっても観測を見送る", (label) => {
    const html = `<p>利用可能ポイント 20 pt</p><p>あと数分で100ptに${label}</p>`;
    expect(parsePointRecoverySnapshotFromHtml(html, userId, observedAt)).toBeUndefined();
  });

  it("残高が増えても全回復まであと5分なら起動時に通知せず6分後に再確認する", () => {
    const previous = { userId, hasPendingRecovery: true, availablePoints: 20 };
    const html = "<p>利用可能ポイント 40 pt</p><p>あと5分で100ptに全回復</p>";
    const current = parsePointRecoverySnapshotFromHtml(html, userId, observedAt);

    expect(didPointRecoveryComplete(previous, current!, { alwaysNotifyIfNotPending: true })).toBe(false);
    expect(getNextCheckDelayMs(current!)).toBe(360_000);
  });

  it("先行する本文を除き、回復表示の5分後に1分の余裕を加えて予約する", () => {
    const html = "<p>あとで見る メール:viewer@example.invalid</p><p>利用可能ポイント 20 pt</p><p>あと5分で100ptに回復</p>";
    const snapshot = parsePointRecoverySnapshotFromHtml(html, userId, observedAt);
    expect(snapshot?.remainingText).toBe("あと5分で");
    expect(getNextCheckDelayMs(snapshot!)).toBe(360_000);
  });

  it.each(["&thinsp;", "&ensp;", "&emsp;", "&#160;", "&#xA0;", "&#32;", "&#x3000;"])(
    "空白が &nbsp; から %s に変わっても回復待ちを維持する",
    (space) => {
      const html = "<p>利用可能ポイント 20 pt</p><p>あと5分で100&nbsp;ptに回復</p>";
      const previous = parsePointRecoverySnapshotFromHtml(html, userId, observedAt);
      const current = parsePointRecoverySnapshotFromHtml(html.replace("&nbsp;", space), userId, observedAt + 1);

      expect(previous?.hasPendingRecovery).toBe(true);
      expect(current?.hasPendingRecovery).toBe(true);
      expect(didPointRecoveryComplete(previous, current!)).toBe(false);
    }
  );

  it("HTML全体からスナップショットを取得する", () => {
    const html = `<div>利用可能ポイント <b>500</b></div><div>あと1時間で600ptに回復</div>`;

    expect(parsePointRecoverySnapshotFromHtml(html, userId, observedAt)).toEqual({
      userId,
      observedAt,
      availablePoints: 500,
      hasPendingRecovery: true,
      remainingText: "あと1時間で"
    });
  });

  it("所有ポイントは、ポイントの行の数だけを利用可能ポイントと分けて取る", () => {
    const html = `
      <ul class="tw-point-having-props-display">
        <li>
          <span class="tw-point-having-props-display__name"><span>コンティニューコイン</span></span>
          <span class="tw-point-having-props-display__amount">7</span>
        </li>
        <li>
          <span class="tw-point-having-props-display__name">
            <span>ポイント</span>
            <span class="tw-point-having-props-display__desc">有料ポイント 5 含む</span>
          </span>
          <span class="tw-point-having-props-display__amount">1,<b>102</b></span>
        </li>
      </ul>
    `;

    expect(parsePointRecoverySnapshotFromHtml(html, userId, observedAt)).toEqual({
      userId,
      observedAt,
      availablePoints: undefined,
      ownedPoints: 1102,
      hasPendingRecovery: false,
      remainingText: undefined
    });
  });

  it("実際のマークアップ(数字がタグで囲まれている)でも取得できる", () => {
    const html = `
      <div class="tw-paragraph-secondary">
        あと<strong>11時間28分</strong>で<br><strong>102</strong>ptに回復
      </div>
    `;

    const snapshot = parsePointRecoverySnapshotFromHtml(html, userId, observedAt);

    expect(snapshot?.hasPendingRecovery).toBe(true);
    expect(snapshot?.remainingText).toBeDefined();
    expect(parseRemainingMillisecondsFromText(snapshot?.remainingText ?? "")).toBe(
      (11 * 60 * 60 + 28 * 60) * 1000
    );
  });
});

describe("isPointRecoverySnapshot", () => {
  it("正しい形なら true", () => {
    expect(isPointRecoverySnapshot({ userId, hasPendingRecovery: true, availablePoints: 10 })).toBe(true);
    expect(isPointRecoverySnapshot({ userId, hasPendingRecovery: false, availablePoints: 0 })).toBe(true);
    expect(
      isPointRecoverySnapshot({ userId, hasPendingRecovery: true, remainingText: "あと1時間で" })
    ).toBe(true);
  });

  it("不正な形なら false", () => {
    expect(isPointRecoverySnapshot({ userId, hasPendingRecovery: false })).toBe(false);
    expect(isPointRecoverySnapshot({ userId: "", hasPendingRecovery: false, availablePoints: 10 })).toBe(false);
    expect(isPointRecoverySnapshot(undefined)).toBe(false);
    expect(isPointRecoverySnapshot({})).toBe(false);
    expect(isPointRecoverySnapshot({ userId, hasPendingRecovery: "yes" })).toBe(false);
    expect(isPointRecoverySnapshot({ userId, hasPendingRecovery: true, availablePoints: "10" })).toBe(false);
    expect(isPointRecoverySnapshot({ userId, hasPendingRecovery: true, remainingText: 1 })).toBe(false);
  });
});

describe("didPointRecoveryComplete", () => {
  it("取得不能なら起動時も通常時も通知しない", () => {
    const previous = { userId, hasPendingRecovery: true, availablePoints: 50 };
    const unknown = { userId, hasPendingRecovery: false };
    expect(didPointRecoveryComplete(previous, unknown)).toBe(false);
    expect(didPointRecoveryComplete(undefined, unknown, { alwaysNotifyIfNotPending: true })).toBe(false);
  });

  it("別の利用者の回復待ちとは比較しない", () => {
    expect(
      didPointRecoveryComplete(
        { userId, hasPendingRecovery: true, availablePoints: 50 },
        { userId: "viewer2", hasPendingRecovery: false, availablePoints: 100 }
      )
    ).toBe(false);
  });

  it("前回が undefined の場合は通知しない", () => {
    expect(
      didPointRecoveryComplete(undefined, { userId, hasPendingRecovery: false, availablePoints: 100 })
    ).toBe(false);
  });

  it("回復待ち→解消で true", () => {
    expect(
      didPointRecoveryComplete(
        { userId, hasPendingRecovery: true, availablePoints: 50 },
        { userId, hasPendingRecovery: false, availablePoints: 100 }
      )
    ).toBe(true);
  });

  it("所有ポイントが増えていなければ起動時でも通知しない", () => {
    expect(didPointRecoveryComplete(
      { userId, hasPendingRecovery: true, ownedPoints: 20 },
      { userId, hasPendingRecovery: false, ownedPoints: 20 },
      { alwaysNotifyIfNotPending: true }
    )).toBe(false);
  });

  it("回復待ちが継続中なら false", () => {
    expect(
      didPointRecoveryComplete(
        { userId, hasPendingRecovery: true, availablePoints: 50 },
        { userId, hasPendingRecovery: true, availablePoints: 50 }
      )
    ).toBe(false);
  });

  it("元々回復待ちでなければ false", () => {
    expect(
      didPointRecoveryComplete(
        { userId, hasPendingRecovery: false, availablePoints: 100 },
        { userId, hasPendingRecovery: false, availablePoints: 100 }
      )
    ).toBe(false);
  });

  it("alwaysNotifyIfNotPending指定時、前回 undefined でも満タンなら true", () => {
    expect(
      didPointRecoveryComplete(
        undefined,
        { userId, hasPendingRecovery: false, availablePoints: 100 },
        { alwaysNotifyIfNotPending: true }
      )
    ).toBe(true);
  });

  it("alwaysNotifyIfNotPending指定時、前回も今回も満タンなら true(起動時は毎回通知)", () => {
    expect(
      didPointRecoveryComplete(
        { userId, hasPendingRecovery: false, availablePoints: 100 },
        { userId, hasPendingRecovery: false, availablePoints: 100 },
        { alwaysNotifyIfNotPending: true }
      )
    ).toBe(true);
  });

  it("alwaysNotifyIfNotPending指定時、回復待ちなら false", () => {
    expect(
      didPointRecoveryComplete(
        undefined,
        { userId, hasPendingRecovery: true, availablePoints: 50 },
        { alwaysNotifyIfNotPending: true }
      )
    ).toBe(false);
  });
});

describe("getNextCheckDelayMs", () => {
  it("回復待ちで残り時間が判明していれば バッファを加えた ms を返す", () => {
    expect(
      getNextCheckDelayMs({
        userId,
        hasPendingRecovery: true,
        remainingText: "あと1時間で"
      })
    ).toBe(60 * 60 * 1000 + POINT_RECOVERY_RECHECK_BUFFER_MS);
  });

  it("回復待ちでなければ undefined", () => {
    expect(
      getNextCheckDelayMs({ userId, hasPendingRecovery: false, remainingText: "あと1時間で" })
    ).toBeUndefined();
  });

  it("remainingText が無ければ undefined", () => {
    expect(getNextCheckDelayMs({ userId, hasPendingRecovery: true })).toBeUndefined();
  });

  it("remainingText がパースできなければ undefined", () => {
    expect(
      getNextCheckDelayMs({ userId, hasPendingRecovery: true, remainingText: "まもなく回復" })
    ).toBeUndefined();
  });
});

describe("isPointRecoveryObservedMessage", () => {
  it("feature+type 形式を受け付ける", () => {
    expect(
      isPointRecoveryObservedMessage({
        feature: POINT_RECOVERY_FEATURE,
        type: POINT_RECOVERY_OBSERVED_TYPE,
        snapshot: { userId, hasPendingRecovery: false, availablePoints: 100 }
      })
    ).toBe(true);
  });

  it("スナップショットが不正なら受け付けない", () => {
    expect(
      isPointRecoveryObservedMessage({
        feature: POINT_RECOVERY_FEATURE,
        type: POINT_RECOVERY_OBSERVED_TYPE,
        snapshot: { userId, hasPendingRecovery: "yes" }
      })
    ).toBe(false);
  });

  it("未知の feature+type は受け付けない", () => {
    expect(
      isPointRecoveryObservedMessage({
        feature: "checkbox",
        type: "run",
        snapshot: { userId, hasPendingRecovery: false, availablePoints: 100 }
      })
    ).toBe(false);
    expect(isPointRecoveryObservedMessage({ __type: "unknown" })).toBe(false);
    expect(isPointRecoveryObservedMessage(undefined)).toBe(false);
  });
});
