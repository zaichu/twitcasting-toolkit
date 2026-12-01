import type { ItemCandidate, PointStatus } from "../../extensionTypes";
import {
  getAllItemCandidates,
  getAvailablePointsFromEmbeddedScripts,
  getDomItemCandidates,
  getLoggedInUserId,
  getTargetUserId
} from "./itemCandidates";
import { getPointStatusFromDocument, mergePointStatus } from "./pointStatus";

export { getElementLabel, getLoggedInUserId, parseGiftItemCall } from "./itemCandidates";

const ACCOUNT_POINT_STATUS_TIMEOUT_MS = 5000;
const ITEM_LIST_FETCH_TIMEOUT_MS = 5000;

type AjaxItemListResult = {
  candidates: ItemCandidate[];
  pointStatus?: PointStatus;
};

export const getAccountPointStatus = async (): Promise<PointStatus | undefined> => {
  const userId = getLoggedInUserId();

  if (!userId) {
    return undefined;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => {
    controller.abort();
  }, ACCOUNT_POINT_STATUS_TIMEOUT_MS);

  try {
    const response = await fetch(`/${encodeURIComponent(userId)}/points`, {
      credentials: "include",
      signal: controller.signal
    });

    if (!response.ok) {
      return undefined;
    }

    const html = await response.text();
    const parsedDocument = new DOMParser().parseFromString(html, "text/html");

    return getPointStatusFromDocument(parsedDocument);
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(timeoutId);
  }
};

const getAjaxItemListCandidates = async (): Promise<AjaxItemListResult> => {
  const userId = getTargetUserId();

  if (!userId) {
    return { candidates: [] };
  }

  const params = new URLSearchParams();
  params.set("c", "sendgift");
  params.set("tuser", userId);

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => {
    controller.abort();
  }, ITEM_LIST_FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(`/gearajax.php?${params.toString()}`, {
      credentials: "include",
      headers: {
        "X-Requested-With": "XMLHttpRequest"
      },
      signal: controller.signal
    });

    if (!response.ok) {
      return { candidates: [] };
    }

    const html = await response.text();
    const parsedDocument = new DOMParser().parseFromString(html, "text/html");
    const parsedPointStatus = getPointStatusFromDocument(parsedDocument);
    const availablePoints =
      parsedPointStatus?.availablePoints ?? getAvailablePointsFromEmbeddedScripts(parsedDocument);
    const pointStatus = mergePointStatus(parsedPointStatus, { availablePoints });

    if (!html.includes("tw-item-list-item")) {
      return { candidates: [], pointStatus };
    }

    return {
      candidates: getDomItemCandidates(parsedDocument).map((candidate, index) => ({
        ...candidate,
        index
      })),
      pointStatus
    };
  } catch {
    return { candidates: [] };
  } finally {
    window.clearTimeout(timeoutId);
  }
};

export const listItemCandidates = async (): Promise<{
  candidates: ItemCandidate[];
  ajaxPointStatus?: PointStatus;
}> => {
  const ajaxResult = await getAjaxItemListCandidates();
  const candidates = (
    ajaxResult.candidates.length > 0 ? ajaxResult.candidates : getAllItemCandidates()
  ).slice(0, 80);

  return {
    candidates,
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
    documentPointStatus?.availablePoints ??
    getAvailablePointsFromEmbeddedScripts();

  return mergePointStatus(
    { availablePoints },
    accountPointStatus,
    ajaxPointStatus,
    documentPointStatus
  );
};
