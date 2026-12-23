import type { PointRecoverySnapshot } from "../../extensionTypes";
import { isPointRecoverySnapshot } from "../../extensionTypes";

export const POINT_RECOVERY_WATCH_ALARM_NAME = "twitcasting-toolkit:point-recovery-watch";
export const POINT_RECOVERY_RECHECK_ALARM_NAME = "twitcasting-toolkit:point-recovery-recheck";
export const POINT_RECOVERY_WATCH_INTERVAL_MINUTES = 30;
export const POINT_RECOVERY_RECHECK_BUFFER_MS = 60_000;

export const POINT_RECOVERY_FEATURE = "point-recovery";
export const POINT_RECOVERY_OBSERVED_TYPE = "observed";

export const POINT_RECOVERY_OBSERVED_MESSAGE_TYPE = "twitcasting-toolkit:point-recovery-observed";

export type PointRecoveryObservedMessage = {
  feature: typeof POINT_RECOVERY_FEATURE;
  type: typeof POINT_RECOVERY_OBSERVED_TYPE;
  snapshot: PointRecoverySnapshot;
};

type LegacyPointRecoveryObservedMessage = {
  __type: typeof POINT_RECOVERY_OBSERVED_MESSAGE_TYPE;
  snapshot: PointRecoverySnapshot;
};

export const isPointRecoveryObservedMessage = (
  value: unknown
): value is PointRecoveryObservedMessage => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const message = value as Partial<PointRecoveryObservedMessage & LegacyPointRecoveryObservedMessage>;

  if (!isPointRecoverySnapshot(message.snapshot)) {
    return false;
  }

  if (message.feature === POINT_RECOVERY_FEATURE && message.type === POINT_RECOVERY_OBSERVED_TYPE) {
    return true;
  }

  return message.__type === POINT_RECOVERY_OBSERVED_MESSAGE_TYPE;
};

import {
  extractPointRecoveryRemainingText,
  parseAvailablePointsFromText,
  parseRemainingMillisecondsFromText
} from "../point/pointText";

export const stripHtmlToText = (html: string): string => {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
};

export const buildPointRecoverySnapshot = ({
  availablePoints,
  remainingText
}: {
  availablePoints?: number;
  remainingText?: string;
}): PointRecoverySnapshot => ({
  availablePoints,
  hasPendingRecovery: remainingText !== undefined,
  remainingText
});

export const parsePointRecoverySnapshotFromHtml = (html: string): PointRecoverySnapshot => {
  const text = stripHtmlToText(html);

  return buildPointRecoverySnapshot({
    availablePoints: parseAvailablePointsFromText(text),
    remainingText: extractPointRecoveryRemainingText(text)
  });
};

export const didPointRecoveryComplete = (
  previous: PointRecoverySnapshot | undefined,
  current: PointRecoverySnapshot,
  options?: { alwaysNotifyIfNotPending?: boolean }
): boolean => {
  if (options?.alwaysNotifyIfNotPending === true) {
    return !current.hasPendingRecovery;
  }

  if (!previous) {
    return false;
  }

  return previous.hasPendingRecovery && !current.hasPendingRecovery;
};

export const getNextCheckDelayMs = (snapshot: PointRecoverySnapshot): number | undefined => {
  if (!snapshot.hasPendingRecovery || snapshot.remainingText === undefined) {
    return undefined;
  }

  const remainingMs = parseRemainingMillisecondsFromText(snapshot.remainingText);

  return remainingMs !== undefined ? remainingMs + POINT_RECOVERY_RECHECK_BUFFER_MS : undefined;
};
