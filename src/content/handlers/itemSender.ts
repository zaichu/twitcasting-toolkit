import type { ItemCandidateListResult, PointStatus } from "../../extensionTypes";
import {
  buildPointRecoverySnapshot,
  POINT_RECOVERY_FEATURE,
  POINT_RECOVERY_OBSERVED_TYPE
} from "../../features/pointRecovery/pointRecoveryNotifier";
import {
  getAccountPointStatus,
  getLoggedInUserId,
  getPointStatus,
  listItemCandidates
} from "../../features/itemSender/itemSender";
import type { ContentMessageHandler } from "./types";

// popup 操作でポイント情報が取得できたタイミングで、その内容を background の
// スナップショットにも反映させる。background のポイント状態確認は定期実行が
// 基本のため、これが無いと popup を使うだけでは回復待ち検知が始まらない。
const notifyBackgroundOfPointRecovery = (
  userId: string,
  pointStatus: PointStatus,
  observedAt: number
): void => {
  const snapshot = buildPointRecoverySnapshot({
    userId,
    observedAt,
    availablePoints: pointStatus.availablePoints,
    ownedPoints: pointStatus.ownedPoints,
    remainingText: pointStatus.pointRecovery?.remainingText
  });
  if (!snapshot) {
    return;
  }

  chrome.runtime
    .sendMessage({
      feature: POINT_RECOVERY_FEATURE,
      type: POINT_RECOVERY_OBSERVED_TYPE,
      snapshot
    })
    .catch(() => {
      // background が起動していない等の失敗は無視する(次回の観測に任せる)
    });
};

export const handleItemSenderList: ContentMessageHandler = (_message, _sender, sendResponse) => {
  const userId = getLoggedInUserId();
  const observedAt = Date.now();
  const accountPromise = getAccountPointStatus(userId);
  listItemCandidates()
    .then(async ({ candidates, ajaxPointStatus }) => {
      const pointStatus = await getPointStatus(ajaxPointStatus, accountPromise);
      const result: ItemCandidateListResult = { candidates, pointStatus };
      // 表示用に補ったページ上の残高だけでは回復完了を判定できない。
      const accountStatus = await accountPromise;
      if (userId && accountStatus) {
        notifyBackgroundOfPointRecovery(userId, accountStatus, observedAt);
      }
      sendResponse(result);
    })
    .catch(() => {
      sendResponse({
        candidates: [],
        pointStatus: undefined,
        error: "一覧の取得に失敗しました"
      });
    });
  return true;
};
