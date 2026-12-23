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

describe("buildPointRecoverySnapshot", () => {
  it("残り時間があれば回復待ちのスナップショットを返す", () => {
    expect(
      buildPointRecoverySnapshot({ availablePoints: 500, remainingText: "あと1時間で" })
    ).toEqual({
      availablePoints: 500,
      hasPendingRecovery: true,
      remainingText: "あと1時間で"
    });
  });

  it("残り時間が無ければ回復待ちでないスナップショットを返す", () => {
    expect(buildPointRecoverySnapshot({ availablePoints: 100 })).toEqual({
      availablePoints: 100,
      hasPendingRecovery: false,
      remainingText: undefined
    });
  });
});

describe("parsePointRecoverySnapshotFromHtml", () => {
  it("HTML全体からスナップショットを取得する", () => {
    const html = `<div>利用可能ポイント <b>500</b></div><div>あと1時間で600ptに回復</div>`;

    expect(parsePointRecoverySnapshotFromHtml(html)).toEqual({
      availablePoints: 500,
      hasPendingRecovery: true,
      remainingText: "あと1時間で"
    });
  });

  it("実際のマークアップ(数字がタグで囲まれている)でも取得できる", () => {
    const html = `
      <div class="tw-paragraph-secondary">
        あと<strong>11時間28分</strong>で<br><strong>102</strong>ptに回復
      </div>
    `;

    const snapshot = parsePointRecoverySnapshotFromHtml(html);

    expect(snapshot.hasPendingRecovery).toBe(true);
    expect(snapshot.remainingText).toBeDefined();
    expect(parseRemainingMillisecondsFromText(snapshot.remainingText ?? "")).toBe(
      (11 * 60 * 60 + 28 * 60) * 1000
    );
  });
});

describe("isPointRecoverySnapshot", () => {
  it("正しい形なら true", () => {
    expect(isPointRecoverySnapshot({ hasPendingRecovery: true, availablePoints: 10 })).toBe(true);
    expect(isPointRecoverySnapshot({ hasPendingRecovery: false })).toBe(true);
    expect(
      isPointRecoverySnapshot({ hasPendingRecovery: true, remainingText: "あと1時間で" })
    ).toBe(true);
  });

  it("不正な形なら false", () => {
    expect(isPointRecoverySnapshot(undefined)).toBe(false);
    expect(isPointRecoverySnapshot({})).toBe(false);
    expect(isPointRecoverySnapshot({ hasPendingRecovery: "yes" })).toBe(false);
    expect(isPointRecoverySnapshot({ hasPendingRecovery: true, availablePoints: "10" })).toBe(false);
    expect(isPointRecoverySnapshot({ hasPendingRecovery: true, remainingText: 1 })).toBe(false);
  });
});

describe("didPointRecoveryComplete", () => {
  it("前回が undefined の場合は通知しない", () => {
    expect(
      didPointRecoveryComplete(undefined, { hasPendingRecovery: false, availablePoints: 100 })
    ).toBe(false);
  });

  it("回復待ち→解消で true", () => {
    expect(
      didPointRecoveryComplete(
        { hasPendingRecovery: true, availablePoints: 50 },
        { hasPendingRecovery: false, availablePoints: 100 }
      )
    ).toBe(true);
  });

  it("回復待ちが継続中なら false", () => {
    expect(
      didPointRecoveryComplete(
        { hasPendingRecovery: true, availablePoints: 50 },
        { hasPendingRecovery: true, availablePoints: 50 }
      )
    ).toBe(false);
  });

  it("元々回復待ちでなければ false", () => {
    expect(
      didPointRecoveryComplete(
        { hasPendingRecovery: false, availablePoints: 100 },
        { hasPendingRecovery: false, availablePoints: 100 }
      )
    ).toBe(false);
  });

  it("alwaysNotifyIfNotPending指定時、前回 undefined でも満タンなら true", () => {
    expect(
      didPointRecoveryComplete(
        undefined,
        { hasPendingRecovery: false, availablePoints: 100 },
        { alwaysNotifyIfNotPending: true }
      )
    ).toBe(true);
  });

  it("alwaysNotifyIfNotPending指定時、前回も今回も満タンなら true(起動時は毎回通知)", () => {
    expect(
      didPointRecoveryComplete(
        { hasPendingRecovery: false, availablePoints: 100 },
        { hasPendingRecovery: false, availablePoints: 100 },
        { alwaysNotifyIfNotPending: true }
      )
    ).toBe(true);
  });

  it("alwaysNotifyIfNotPending指定時、回復待ちなら false", () => {
    expect(
      didPointRecoveryComplete(
        undefined,
        { hasPendingRecovery: true, availablePoints: 50 },
        { alwaysNotifyIfNotPending: true }
      )
    ).toBe(false);
  });
});

describe("getNextCheckDelayMs", () => {
  it("回復待ちで残り時間が判明していれば バッファを加えた ms を返す", () => {
    expect(
      getNextCheckDelayMs({
        hasPendingRecovery: true,
        remainingText: "あと1時間で"
      })
    ).toBe(60 * 60 * 1000 + POINT_RECOVERY_RECHECK_BUFFER_MS);
  });

  it("回復待ちでなければ undefined", () => {
    expect(
      getNextCheckDelayMs({ hasPendingRecovery: false, remainingText: "あと1時間で" })
    ).toBeUndefined();
  });

  it("remainingText が無ければ undefined", () => {
    expect(getNextCheckDelayMs({ hasPendingRecovery: true })).toBeUndefined();
  });

  it("remainingText がパースできなければ undefined", () => {
    expect(
      getNextCheckDelayMs({ hasPendingRecovery: true, remainingText: "まもなく回復" })
    ).toBeUndefined();
  });
});

describe("isPointRecoveryObservedMessage", () => {
  it("feature+type 形式を受け付ける", () => {
    expect(
      isPointRecoveryObservedMessage({
        feature: POINT_RECOVERY_FEATURE,
        type: POINT_RECOVERY_OBSERVED_TYPE,
        snapshot: { hasPendingRecovery: false, availablePoints: 100 }
      })
    ).toBe(true);
  });

  it("旧 __type 形式も受け付ける", () => {
    expect(
      isPointRecoveryObservedMessage({
        __type: POINT_RECOVERY_OBSERVED_MESSAGE_TYPE,
        snapshot: { hasPendingRecovery: false, availablePoints: 100 }
      })
    ).toBe(true);
  });

  it("スナップショットが不正なら受け付けない", () => {
    expect(
      isPointRecoveryObservedMessage({
        feature: POINT_RECOVERY_FEATURE,
        type: POINT_RECOVERY_OBSERVED_TYPE,
        snapshot: { hasPendingRecovery: "yes" }
      })
    ).toBe(false);
  });

  it("未知の feature+type は受け付けない", () => {
    expect(
      isPointRecoveryObservedMessage({
        feature: "checkbox",
        type: "run",
        snapshot: { hasPendingRecovery: false }
      })
    ).toBe(false);
    expect(isPointRecoveryObservedMessage({ __type: "unknown" })).toBe(false);
    expect(isPointRecoveryObservedMessage(undefined)).toBe(false);
  });
});
