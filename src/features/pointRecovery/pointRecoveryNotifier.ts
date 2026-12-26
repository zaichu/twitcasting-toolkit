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

export const isPointRecoveryObservedMessage = (
  value: unknown
): value is PointRecoveryObservedMessage => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const message = value as Partial<PointRecoveryObservedMessage>;

  if (!isPointRecoverySnapshot(message.snapshot)) {
    return false;
  }

  return message.feature === POINT_RECOVERY_FEATURE && message.type === POINT_RECOVERY_OBSERVED_TYPE;
};

import {
  extractPointRecoveryRemainingText,
  parseAvailablePointsFromText,
  parseOwnedPointsFromHtml,
  parseRemainingMillisecondsFromText
} from "../point/pointText";

export const stripHtmlToText = (html: string): string => {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(?:(\d+)|x([0-9a-f]+));/gi, (entity, decimal, hex) => {
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code <= 0x10ffff && /\s/.test(String.fromCodePoint(code)) ? " " : entity;
    })
    .replace(/\s+/g, " ")
    .trim();
};

export const buildPointRecoverySnapshot = ({
  userId,
  observedAt,
  availablePoints,
  ownedPoints,
  remainingText
}: {
  userId: string;
  observedAt: number;
  availablePoints?: number;
  ownedPoints?: number;
  remainingText?: string;
}): PointRecoverySnapshot | undefined => {
  const snapshot = {
    userId,
    observedAt,
    availablePoints,
    ownedPoints,
    hasPendingRecovery: remainingText !== undefined,
    remainingText
  };
  return isPointRecoverySnapshot(snapshot) ? snapshot : undefined;
};

export const parsePointRecoverySnapshotFromHtml = (
  html: string,
  userId: string,
  observedAt: number
): PointRecoverySnapshot | undefined => {
  const text = stripHtmlToText(html);

  return buildPointRecoverySnapshot({
    userId,
    observedAt,
    availablePoints: parseAvailablePointsFromText(text),
    ownedPoints: parseOwnedPointsFromHtml(html),
    remainingText: extractPointRecoveryRemainingText(text)
  });
};

// 取得が重なると、先に始めた古い結果が後から届くことがある。
export const isStaleObservation = (
  previous: PointRecoverySnapshot | undefined,
  current: PointRecoverySnapshot
): boolean =>
  previous?.userId === current.userId && (current.observedAt ?? 0) < (previous.observedAt ?? 0);

export const didPointRecoveryComplete = (
  previous: PointRecoverySnapshot | undefined,
  current: PointRecoverySnapshot,
  options?: { alwaysNotifyIfNotPending?: boolean }
): boolean => {
  if (
    current.hasPendingRecovery ||
    (current.availablePoints === undefined && current.ownedPoints === undefined)
  ) {
    return false;
  }

  return (
    options?.alwaysNotifyIfNotPending === true ||
    (previous?.userId === current.userId && previous.hasPendingRecovery)
  );
};

export const getNextCheckDelayMs = (snapshot: PointRecoverySnapshot): number | undefined => {
  if (!snapshot.hasPendingRecovery || snapshot.remainingText === undefined) {
    return undefined;
  }

  const remainingMs = parseRemainingMillisecondsFromText(snapshot.remainingText);

  return remainingMs !== undefined ? remainingMs + POINT_RECOVERY_RECHECK_BUFFER_MS : undefined;
};
