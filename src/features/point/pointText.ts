import type { PointRecovery } from "../../extensionTypes";

export const AVAILABLE_POINTS_TEXT_PATTERN =
  /(?:利用可能ポイント|保有ポイント|所持ポイント)\s*[:：]?\s*(\d[\d,]*)/;

export const POINT_PURCHASE_HEADING_PATTERN = /([\d,]+)\s*ポイント購入/;

export const REMAINING_TIME_PATTERN =
  /あと\s*(?=\d)(?:(\d+)\s*日)?\s*(?:(\d+)\s*時間)?\s*(?:(\d+)\s*分)?\s*(?:(\d+)\s*秒)?\s*で/;

const REMAINING_TIME_SUFFIX = new RegExp(REMAINING_TIME_PATTERN.source + "$");
const POINT_RECOVERY_TEXT_PATTERN = new RegExp(
  "(" + REMAINING_TIME_PATTERN.source + ")" + /\s*(?<points>\d[\d,]*)\s*pt\s*に?\s*全?回復/.source
);
const RECOVERY_HINT_PATTERN =
  /あと[^。！？!?、.\r\n]{1,32}(?:で|後|(?:pt|ポイント)(?:[^\S\r\n]*に)?)[^\S\r\n]*全?回復/i;

export const PAID_POINTS_TEXT_PATTERN = /有料ポイント\s*([\d,]+)\s*含む/;

export const stripScriptsAndStyles = (html: string): string =>
  html.replace(/<(script|style)(?=[\s/>])[\s\S]*?<\/\1\s*>/gi, " ");

export const normalizeText = (text: string): string => {
  return text.replace(/\s+/g, " ").trim();
};

const toNumber = (value: string): number | undefined => {
  const parsed = Number(value.replace(/,/g, ""));

  return Number.isFinite(parsed) ? parsed : undefined;
};

export const parseAvailablePointsFromText = (text: string): number | undefined => {
  const normalized = normalizeText(text);
  const match =
    normalized.match(AVAILABLE_POINTS_TEXT_PATTERN) ??
    normalized.match(POINT_PURCHASE_HEADING_PATTERN);

  if (!match) {
    return undefined;
  }

  return toNumber(match[1]);
};

export const parsePointRecoveryFromText = (text: string): PointRecovery | null | undefined => {
  const match = normalizeText(text).match(POINT_RECOVERY_TEXT_PATTERN);

  if (!match?.groups) {
    return RECOVERY_HINT_PATTERN.test(text) ? null : undefined;
  }

  const recoveredPoints = toNumber(match.groups.points);

  if (recoveredPoints === undefined || !parseRemainingTime(match[1])) {
    return null;
  }

  return {
    remainingText: match[1],
    recoveredPoints
  };
};

export const extractPointRecoveryRemainingText = (text: string): string | undefined => {
  return parsePointRecoveryFromText(text)?.remainingText;
};

export const parseRemainingTime = (text: string) => {
  const match = normalizeText(text).match(REMAINING_TIME_SUFFIX);

  if (!match) {
    return undefined;
  }

  const [remainingText, days, hours, minutes, seconds] = match;
  const totalSeconds =
    Number(days ?? 0) * 24 * 60 * 60 +
    Number(hours ?? 0) * 60 * 60 +
    Number(minutes ?? 0) * 60 +
    Number(seconds ?? 0);

  const milliseconds = totalSeconds * 1000;
  return milliseconds > 0 && Number.isSafeInteger(milliseconds) ? { remainingText, milliseconds } : undefined;
};

export const parseRemainingMillisecondsFromText = (text: string): number | undefined =>
  parseRemainingTime(text)?.milliseconds;

export const parsePaidPointsFromText = (text: string): number | undefined => {
  const match = normalizeText(text).match(PAID_POINTS_TEXT_PATTERN);

  if (!match) {
    return undefined;
  }

  return toNumber(match[1]);
};

// service worker には DOMParser が無いため、ポイントページの所有欄を文字列から読む。
export const parseOwnedPointsFromHtml = (html: string): number | undefined => {
  const list = stripScriptsAndStyles(html).match(/tw-point-having-props-display\b[\s\S]*?<\/ul>/)?.[0] ?? "";
  const row = list
    .split(/<li\b/i)
    .find((item) => /__name\b[\s\S]*ポイント[\s\S]*__amount\b/.test(item));
  const amount = row?.match(/__amount\b[^>]*>([\s\S]*?)<\/span>/)?.[1];

  return getNumberFromText(amount?.replace(/<[^>]+>/g, ""));
};

export const getNumberFromText = (text: string | undefined): number | undefined => {
  if (!text) {
    return undefined;
  }

  const match = normalizeText(text).replace(/,/g, "").match(/\d+/);
  const value = match ? Number(match[0]) : undefined;

  return value !== undefined && Number.isFinite(value) ? value : undefined;
};
