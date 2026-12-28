import type { PointRecoverySnapshot } from "./extensionTypes";
import {
  didPointRecoveryComplete,
  getNextCheckDelayMs,
  isStaleObservation,
  isPointRecoveryObservedMessage,
  parsePointRecoverySnapshotFromHtml,
  POINT_RECOVERY_RECHECK_ALARM_NAME,
  POINT_RECOVERY_WATCH_ALARM_NAME,
  POINT_RECOVERY_WATCH_INTERVAL_MINUTES
} from "./features/pointRecovery/pointRecoveryNotifier";
import {
  getPointRecoverySnapshot,
  getStoredLoggedInUserId,
  isPointRecoveryNotificationEnabled,
  savePointRecoverySnapshot
} from "./storage";

// アイコンのコーラル系アクセントカラー(#ff6f4b)を踏襲しつつ、小さい白文字の
// バッジでも読めるよう十分に濃くした色。
const RECOVERY_BADGE_BACKGROUND_COLOR = "#c1432b";
const RECOVERY_BADGE_TEXT = "1";
const RECOVERY_BADGE_TITLE = "無料コインが回復しました";

// OS 通知はトーストが数秒で自動的に消えたり、OS の通知設定に埋もれて
// 気づかれないことがあるため、popup を開くまで消えないツールバーバッジも
// 合わせて表示する。action API の失敗が通知処理全体を止めないよう、
// 呼び出しごとに失敗を握りつぶす。
const showRecoveryBadge = async (): Promise<void> => {
  try {
    await chrome.action.setBadgeText({ text: RECOVERY_BADGE_TEXT });
  } catch (error) {
    console.error("[TwitCasting Toolkit] バッジ文字の設定に失敗しました", error);
  }

  try {
    await chrome.action.setBadgeBackgroundColor({ color: RECOVERY_BADGE_BACKGROUND_COLOR });
  } catch (error) {
    console.error("[TwitCasting Toolkit] バッジ背景色の設定に失敗しました", error);
  }

  try {
    await chrome.action.setTitle({ title: RECOVERY_BADGE_TITLE });
  } catch (error) {
    console.error("[TwitCasting Toolkit] action titleの設定に失敗しました", error);
  }
};

const formatPoints = ({ availablePoints, ownedPoints }: PointRecoverySnapshot): string =>
  availablePoints !== undefined ? `利用可能 ${availablePoints} pt` : `所有 ${ownedPoints} pt`;

const notifyPointRecoveryCompleted = async (snapshot: PointRecoverySnapshot): Promise<void> => {
  await showRecoveryBadge();

  try {
    await chrome.notifications.create(`twitcasting-toolkit:point-recovery:${Date.now()}`, {
      type: "basic",
      // service worker では相対パスの iconUrl を解決できないため絶対URLに変換する。
      iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
      title: "TwitCasting Toolkit",
      message: `無料コインが回復しました(${formatPoints(snapshot)})`
    });
  } catch (error) {
    console.error("[TwitCasting Toolkit] 通知の作成に失敗しました", error);
  }
};

// 回復予定時刻が判明していればその時刻付近に一度だけ再チェックする。
// 判明しない場合(表記が変わった、回復待ちでない等)は POINT_RECOVERY_WATCH_ALARM_NAME の
// 定期実行に検知を委ねる。
const scheduleRecheck = (snapshot: PointRecoverySnapshot): Promise<void> => {
  const delayMs = getNextCheckDelayMs(snapshot);

  if (delayMs === undefined) {
    return Promise.resolve();
  }

  return chrome.alarms.create(POINT_RECOVERY_RECHECK_ALARM_NAME, {
    when: Date.now() + delayMs
  });
};

// 通知判定・保存・次回チェックのスケジューリングを一箇所にまとめる。
// fetch で取得したスナップショット、popup 経由で観測されたスナップショットの
// どちらもここを通す。
const runEvaluation = async (
  currentSnapshot: PointRecoverySnapshot,
  options?: { alwaysNotifyIfNotPending?: boolean }
): Promise<void> => {
  const previousSnapshot = await getPointRecoverySnapshot();
  if (isStaleObservation(previousSnapshot, currentSnapshot)) {
    return;
  }

  const completed = didPointRecoveryComplete(previousSnapshot, currentSnapshot, options);
  const wasPending = previousSnapshot?.userId === currentSnapshot.userId && previousSnapshot.hasPendingRecovery;
  if (wasPending && !currentSnapshot.hasPendingRecovery && !completed) {
    return;
  }
  const shouldNotify = completed && (await isPointRecoveryNotificationEnabled());

  if (currentSnapshot.userId !== (await getStoredLoggedInUserId())) {
    return;
  }

  await savePointRecoverySnapshot(currentSnapshot);
  if (shouldNotify) {
    await notifyPointRecoveryCompleted(currentSnapshot);
  }
  if (wasPending && completed) {
    await chrome.alarms.clear(POINT_RECOVERY_RECHECK_ALARM_NAME);
  } else {
    await scheduleRecheck(currentSnapshot);
  }
};

// アラーム経路と popup 観測経路はどちらも投げ放しのため同時に走りうる。
// 同じ「回復待ち」の前回値を読んで二重通知しないよう、前の評価が終わるまで
// 次の評価を待たせる。連鎖自体は失敗を握りつぶして継続する。
let evaluationQueue: Promise<void> = Promise.resolve();

const evaluateAndPersistSnapshot = (
  currentSnapshot: PointRecoverySnapshot,
  options?: { alwaysNotifyIfNotPending?: boolean }
): Promise<void> => {
  const task = evaluationQueue.then(() => runEvaluation(currentSnapshot, options));
  evaluationQueue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
};

const checkPointRecovery = async (trigger: string): Promise<void> => {
  const userId = await getStoredLoggedInUserId();

  if (!userId) {
    return;
  }

  const observedAt = Date.now();
  let html: string;

  try {
    const response = await fetch(`https://twitcasting.tv/${encodeURIComponent(userId)}/points`, {
      credentials: "include"
    });

    if (!response.ok) {
      return;
    }

    html = await response.text();
  } catch {
    return;
  }

  const currentSnapshot = parsePointRecoverySnapshotFromHtml(html, userId, observedAt);
  if (!currentSnapshot) {
    return;
  }

  // ブラウザ起動/拡張機能の読み込み直後は、前回との差分に関わらず
  // 「その時点で満タンなら常に通知する」。他のトリガー(定期見張り・recheck・
  // popup観測)では、回復待ち→解消という差分があった時だけ通知する。
  const isStartupTrigger = trigger === "onInstalled" || trigger === "onStartup";
  await evaluateAndPersistSnapshot(currentSnapshot, { alwaysNotifyIfNotPending: isStartupTrigger });
};

// periodInMinutes だけで再作成すると起動のたびに次回発火が延期されてしまうため、
// 既存のアラームが無いときだけ作成する。
const ensureWatchAlarm = async (): Promise<void> => {
  const existingAlarm = await chrome.alarms.get(POINT_RECOVERY_WATCH_ALARM_NAME);

  if (existingAlarm) {
    return;
  }

  await chrome.alarms.create(POINT_RECOVERY_WATCH_ALARM_NAME, {
    periodInMinutes: POINT_RECOVERY_WATCH_INTERVAL_MINUTES
  });
};

// ブラウザ起動時点で既に回復済みになっているケースを次のアラームまで
// 待たせないよう、起動直後にも一度確認する。
const handleStartup = (source: string): void => {
  void ensureWatchAlarm();
  void checkPointRecovery(source);
};

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === POINT_RECOVERY_WATCH_ALARM_NAME || alarm.name === POINT_RECOVERY_RECHECK_ALARM_NAME) {
    void checkPointRecovery(alarm.name);
  }
});

// popup 操作(アイテム候補取得)で content script が観測した最新のポイント状態。
// background のポイント状態確認は定期実行が基本のため、これが無いと
// popup を使うだけでは回復待ち検知(recheck アラーム)が始まらない。
chrome.runtime.onMessage.addListener((message) => {
  if (isPointRecoveryObservedMessage(message)) {
    void evaluateAndPersistSnapshot(message.snapshot);
  }
});

chrome.runtime.onInstalled.addListener(() => handleStartup("onInstalled"));
chrome.runtime.onStartup.addListener(() => handleStartup("onStartup"));
