import type {
  CheckboxActionResult,
  CheckboxState,
  PointStatus
} from "../extensionTypes";

import { clampItemSendCount, MAX_ITEM_SEND_COUNT } from "../features/dom/domUtils";

export type ActiveTab = {
  id: number;
  host: string;
};

export type Tool = "checkbox" | "item-sender";

export const formatCheckboxStatus = (
  state: CheckboxState | CheckboxActionResult | undefined
): string => {
  if (!state) {
    return "TwitCasting のページを開いてください";
  }

  if ("changed" in state) {
    return `${state.changed} 件変更 / ${state.checked} 件選択中`;
  }

  return `${state.checked} / ${state.total} 件選択中`;
};

export const getMaxItemCountFromPoints = (
  availablePoints: number | undefined,
  point: number | undefined
): number | undefined => {
  if (availablePoints === undefined || point === undefined || point <= 0) {
    return undefined;
  }

  const maxCount = Math.floor(availablePoints / point);

  return Math.max(0, Math.min(maxCount, MAX_ITEM_SEND_COUNT));
};

export const normalizeItemCount = (count: number) => clampItemSendCount(Math.trunc(count));

export const getNextItemCountFromInput = (
  value: string,
  currentCount: number | "",
  inputType?: string
): number | "" => {
  if (value === "") {
    return "";
  }

  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return currentCount;
  }

  return inputType === "insertText" ? parsed : normalizeItemCount(parsed);
};

export type PointSummaryItem = {
  label: string;
  value: string;
};

const formatPointValue = (point: number | undefined): string => {
  return point !== undefined ? `${point} pt` : "不明";
};

export const getPointSummaryItems = (
  pointStatus: PointStatus | undefined,
  selectedItemPoint: number | undefined
): PointSummaryItem[] => {
  const primaryPoint = pointStatus?.ownedPoints ?? pointStatus?.availablePoints;
  const primaryLabel = pointStatus?.ownedPoints !== undefined ? "所有" : "利用可能";

  return [
    {
      label: primaryLabel,
      value: formatPointValue(primaryPoint)
    },
    {
      label: "有料",
      value: formatPointValue(pointStatus?.paidPoints)
    },
    {
      label: "消費",
      value: selectedItemPoint !== undefined ? `${selectedItemPoint} pt/回` : "-"
    }
  ];
};
