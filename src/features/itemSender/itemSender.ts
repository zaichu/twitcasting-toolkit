import type { ItemCandidate, PointStatus } from "../../extensionTypes";
import { stripScriptsAndStyles } from "../point/pointText";
import {
  getAllItemCandidates,
  getDomItemCandidates,
  getLoggedInUserId,
  getTargetUserId
} from "./itemCandidates";
import { getAvailablePointsFromEmbeddedScripts } from "./embeddedItemBox";
import { getPointStatusFromDocument, mergePointStatus } from "./pointStatus";

export { getElementLabel, getLoggedInUserId, parseGiftItemCall } from "./itemCandidates";

const FETCH_TIMEOUT_MS = 5000;

type AjaxItemListResult = {
  candidates: ItemCandidate[];
  pointStatus?: PointStatus;
};

const fetchHtmlWithTimeout = async <T>(
  url: string,
  init: RequestInit,
  fallback: T,
  onOk: (html: string) => T
): Promise<T> => {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => {
    controller.abort();
  }, FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });

    if (!response.ok) {
      return fallback;
    }

    const html = await response.text();
    return onOk(html);
  } catch {
    return fallback;
  } finally {
    window.clearTimeout(timeoutId);
  }
};

export const getAccountPointStatus = async (
  userId = getLoggedInUserId()
): Promise<PointStatus | undefined> => {
  if (!userId) {
    return undefined;
  }

  return fetchHtmlWithTimeout(
    `/${encodeURIComponent(userId)}/points`,
    { credentials: "include" },
    undefined,
    (html) => {
      const parsedDocument = new DOMParser().parseFromString(stripScriptsAndStyles(html), "text/html");
      return getPointStatusFromDocument(parsedDocument);
    }
  );
};

const getAjaxItemListCandidates = async (userId: string): Promise<AjaxItemListResult> => {
  const params = new URLSearchParams();
  params.set("c", "sendgift");
  params.set("tuser", userId);

  return fetchHtmlWithTimeout<AjaxItemListResult>(
    `/gearajax.php?${params.toString()}`,
    {
      credentials: "include",
      headers: {
        "X-Requested-With": "XMLHttpRequest"
      }
    },
    { candidates: [] },
    (html) => {
      const parsedDocument = new DOMParser().parseFromString(html, "text/html");
      const parsedPointStatus = getPointStatusFromDocument(parsedDocument);
      const availablePoints =
        parsedPointStatus?.availablePoints ?? getAvailablePointsFromEmbeddedScripts(parsedDocument);
      const pointStatus = mergePointStatus(parsedPointStatus, { availablePoints });

      if (!html.includes("tw-item-list-item")) {
        return { candidates: [], pointStatus };
      }

      return {
        candidates: getDomItemCandidates(parsedDocument),
        pointStatus
      };
    }
  );
};

export const listItemCandidates = async (): Promise<{
  candidates: ItemCandidate[];
  ajaxPointStatus?: PointStatus;
  error?: string;
}> => {
  const userId = getTargetUserId();
  if (!userId) {
    return { candidates: [], error: "表示中の配信者を確認できません" };
  }
  const ajaxResult = await getAjaxItemListCandidates(userId);
  if (getTargetUserId() !== userId) {
    return { candidates: [], error: "配信者が変わったため、一覧を再取得してください" };
  }

  return {
    ...getAllItemCandidates(userId, ajaxResult.candidates),
    ajaxPointStatus: ajaxResult.pointStatus
  };
};

export const getPointStatus = async (
  ajaxPointStatus?: PointStatus,
  accountPromise?: Promise<PointStatus | undefined>
): Promise<PointStatus | undefined> => {
  const accountPointStatus = await (accountPromise ?? getAccountPointStatus());
  const fallbackPointsRoot: ParentNode =
    document.querySelector<HTMLElement>("#tw-item-window-data") ?? document;
  const documentPointStatus = getPointStatusFromDocument(fallbackPointsRoot);
  const availablePoints =
    ajaxPointStatus?.availablePoints ??
    accountPointStatus?.availablePoints ??
    documentPointStatus?.availablePoints ??
    getAvailablePointsFromEmbeddedScripts();

  return mergePointStatus(
    { availablePoints },
    accountPointStatus,
    ajaxPointStatus,
    documentPointStatus
  );
};
