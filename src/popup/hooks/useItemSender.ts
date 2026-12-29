import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type {
  ItemCandidate,
  ItemSendResult,
  PointRecoverySnapshot,
  PointStatus
} from "../../extensionTypes";
import { savePointRecoveryNotificationEnabled, watchPointRecoverySnapshot } from "../../storage";
import { sendToTab } from "../popupChrome";
import { runItemSendInMainWorld } from "../mainWorldItemSend";
import { MAX_ITEM_SEND_COUNT } from "../../features/dom/domUtils";
import {
  getMaxItemCountFromPoints,
  getPointSummaryItems,
  normalizeItemCount,
  type ActiveTab
} from "../popupHelpers";

type UseItemSenderOptions = {
  tab: ActiveTab | undefined;
  setError: Dispatch<SetStateAction<string | undefined>>;
};

type ViewerPoints = PointStatus & { viewerId?: string; observedAt?: number };

const applySnapshot = (current: ViewerPoints | undefined, snapshot?: PointRecoverySnapshot) => {
  if (
    !snapshot || current?.viewerId !== snapshot.userId ||
    current.observedAt === undefined || snapshot.observedAt === undefined ||
    snapshot.observedAt <= current.observedAt
  ) {
    return current;
  }
  let availablePoints = snapshot.availablePoints ?? current.availablePoints;
  if (snapshot.availablePoints === undefined && snapshot.ownedPoints !== undefined) {
    availablePoints = current.ownedPoints !== undefined && current.availablePoints !== undefined
      ? Math.max(0, current.availablePoints + (snapshot.ownedPoints - current.ownedPoints))
      : undefined;
  }
  return {
    ...current,
    observedAt: snapshot.observedAt,
    availablePoints,
    ownedPoints: snapshot.availablePoints === undefined && snapshot.ownedPoints === undefined
      ? current.ownedPoints : snapshot.ownedPoints,
    pointRecovery: snapshot.hasPendingRecovery && snapshot.remainingText && current.pointRecovery
      ? { ...current.pointRecovery, remainingText: snapshot.remainingText }
      : undefined
  };
};

export const useItemSender = ({ tab, setError }: UseItemSenderOptions) => {
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const latestLoad = useRef(0);
  const [sending, setSending] = useState(false);
  const sendInProgress = useRef(false);
  const itemSenderBusy = loadingCandidates || sending;
  const [itemCandidates, setItemCandidates] = useState<ItemCandidate[]>([]);
  const [candidateError, setCandidateError] = useState<string>();
  // 初回だけ先頭を選ぶ。再取得で選択が外れた後は null のまま選び直しを待つ。
  const [selectedItem, setSelectedItem] = useState<ItemCandidate | null>();
  const [pointStatus, setPointStatus] = useState<ViewerPoints>();
  const latestSnapshot = useRef<PointRecoverySnapshot | undefined>(undefined);
  const [itemCount, setItemCount] = useState<number | "">(1);
  const [itemResult, setItemResult] = useState<ItemSendResult>();
  const [pointRecoveryNotificationEnabled, setPointRecoveryNotificationEnabled] = useState(true);

  useEffect(() => watchPointRecoverySnapshot((snapshot) => {
    latestSnapshot.current = snapshot;
    setPointStatus((current) => applySnapshot(current, snapshot));
  }), []);

  const clearItemState = (error?: string) => {
    setItemCandidates([]);
    setCandidateError(error);
    setSelectedItem(null);
    setItemCount(1);
    setPointStatus(undefined);
  };

  const loadItemCandidates = async (
    targetTab?: ActiveTab,
    options?: { resetResult?: boolean }
  ) => {
    const currentTab = targetTab ?? tab;

    if (!currentTab) {
      return;
    }

    const loadId = ++latestLoad.current;
    setLoadingCandidates(true);

    if (options?.resetResult !== false) {
      setError(undefined);
      setItemResult(undefined);
    }

    try {
      const result = await sendToTab(currentTab.id, {
        feature: "item-sender",
        type: "list"
      });
      if (loadId !== latestLoad.current) {
        return;
      }
      if (result.error !== undefined) {
        clearItemState(result.error);
        return;
      }
      setItemCandidates(result.candidates);
      setCandidateError(result.fetchError);
      setPointStatus(applySnapshot(
        { ...result.pointStatus, viewerId: result.viewerId, observedAt: result.observedAt },
        latestSnapshot.current
      ));
      setSelectedItem((current) => {
        if (current === undefined) {
          return result.candidates[0];
        }
        if (!current) {
          return null;
        }
        return result.candidates.find((candidate) =>
          candidate.userId === current.userId && candidate.itemId === current.itemId
        ) ?? null;
      });
    } catch {
      if (loadId === latestLoad.current) {
        clearItemState("候補の取得に失敗しました");
      }
    } finally {
      if (loadId === latestLoad.current) {
        setLoadingCandidates(false);
      }
    }
  };

  const updatePointRecoveryNotificationEnabled = async (enabled: boolean) => {
    const previousEnabled = pointRecoveryNotificationEnabled;
    setPointRecoveryNotificationEnabled(enabled);

    try {
      await savePointRecoveryNotificationEnabled(enabled);
    } catch {
      setPointRecoveryNotificationEnabled(previousEnabled);
      setError("通知設定の保存に失敗しました。");
    }
  };

  const setSelectedItemIndex = (index: number) => {
    if (!selectedItem) {
      setItemCount(1);
    }
    setSelectedItem(itemCandidates.find((candidate) => candidate.index === index) ?? null);
  };

  const maxItemCount = getMaxItemCountFromPoints(pointStatus?.availablePoints, selectedItem?.point);
  const countLimit = Math.max(1, maxItemCount ?? MAX_ITEM_SEND_COUNT);
  if (itemCount !== "" && itemCount > countLimit) {
    setItemCount(countLimit);
  }

  const sendCount = itemCount === "" ? 0 : Math.min(normalizeItemCount(itemCount), countLimit);
  const itemDisabled =
    !tab || itemSenderBusy || !selectedItem || !selectedItem.userId?.trim() || !selectedItem.itemId?.trim() ||
    itemCount !== sendCount || maxItemCount === 0;

  const sendItem = async () => {
    if (itemDisabled || sendInProgress.current) {
      return;
    }

    sendInProgress.current = true;
    setSending(true);
    setError(undefined);
    setItemResult(undefined);

    try {
      const result = await runItemSendInMainWorld(tab.id, {
        userId: selectedItem.userId,
        itemId: selectedItem.itemId,
        count: sendCount
      });
      setItemResult(result);
    } catch (error) {
      setError(`アイテム送信操作に失敗しました: ${String(error)}`);
    } finally {
      sendInProgress.current = false;
      setSending(false);
    }

    // 送信で消費したポイント状態を反映し、background の回復検知にも同期する。
    await loadItemCandidates(tab, { resetResult: false });
  };

  const pointSummaryItems = getPointSummaryItems(pointStatus, selectedItem?.point);
  const displayPointRecovery = pointStatus?.pointRecovery;
  const maxItemCountDisabled = !tab || itemSenderBusy || !maxItemCount;

  return {
    itemSenderBusy,
    itemCandidates,
    candidateError,
    selectedItemIndex: selectedItem?.index,
    totalPoints: selectedItem?.point === undefined ? undefined : selectedItem.point * sendCount,
    setSelectedItemIndex,
    pointSummaryItems,
    displayPointRecovery,
    pointRecoveryNotificationEnabled,
    itemCount,
    countLimit,
    sendCount,
    setItemCount,
    maxItemCount,
    maxItemCountDisabled,
    itemDisabled,
    itemResult,
    loadItemCandidates,
    sendItem,
    updatePointRecoveryNotificationEnabled,
    syncNotificationSetting: setPointRecoveryNotificationEnabled,
    clearItemState
  };
};

export type UseItemSenderResult = ReturnType<typeof useItemSender>;
