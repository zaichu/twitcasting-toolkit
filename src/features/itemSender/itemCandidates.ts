import type { ItemCandidate } from "../../extensionTypes";
import { isDisabledElement } from "../dom/domUtils";
import { getNumberFromText, normalizeText } from "../point/pointText";
import {
  parsePageVariableUserId,
  readEmbeddedItemBoxCalls,
  type EmbeddedItemBoxData
} from "./embeddedItemBox";

const twitCastingItemSelector = [
  ".tw-item-list .tw-item-list-item",
  ".tw-item-list-item",
  'a[href^="javascript:giftItem("]'
].join(",");

type GiftItemCall = {
  userId: string;
  itemId: string;
};

const getTwitCastingItemElements = (root: ParentNode = document): HTMLElement[] => {
  return Array.from(root.querySelectorAll<HTMLElement>(twitCastingItemSelector)).filter(
    (element) => !isDisabledElement(element)
  );
};

export const getElementLabel = (element: HTMLElement): string => {
  const name = normalizeText(
    element.querySelector<HTMLElement>(".tw-item-list-item-name")?.textContent ??
      element.querySelector<HTMLImageElement>(".tw-item-list-item-icon")?.alt ??
      ""
  );
  const amount = normalizeText(
    element.querySelector<HTMLElement>(".tw-item-list-item-amount")?.textContent ?? ""
  );

  if (!name) {
    return "";
  }

  return normalizeText([name, amount].filter(Boolean).join(" "));
};

const toAbsoluteUrl = (url: string | undefined): string | undefined => {
  if (!url) {
    return undefined;
  }

  try {
    return new URL(url, window.location.origin).href;
  } catch {
    return undefined;
  }
};

const getTwitCastingItemImageUrl = (element: HTMLElement): string | undefined => {
  return toAbsoluteUrl(
    element.querySelector<HTMLImageElement>(".tw-item-list-item-icon")?.getAttribute("src") ??
      element.querySelector<HTMLImageElement>("img")?.getAttribute("src") ??
      undefined
  );
};

export const parseGiftItemCall = (element: HTMLElement): GiftItemCall | undefined => {
  const href = element instanceof HTMLAnchorElement ? element.getAttribute("href") : null;

  if (!href) {
    return undefined;
  }

  const match = href.match(
    /giftItem\(\s*(['"])(.*?)\1\s*,\s*(['"])(.*?)\3\s*,\s*(true|false)\s*\)/
  );

  if (!match) {
    return undefined;
  }

  return {
    userId: match[2],
    itemId: match[4]
  };
};

export const getDomItemCandidates = (root: ParentNode = document): ItemCandidate[] => {
  return getTwitCastingItemElements(root)
    .map((element, index) => {
      const giftItemCall = parseGiftItemCall(element);

      return {
        index,
        label: getElementLabel(element),
        userId: giftItemCall?.userId,
        itemId: giftItemCall?.itemId,
        point: getNumberFromText(
          element.querySelector<HTMLElement>(".tw-item-list-item-amount")?.textContent ?? ""
        ),
        imageUrl: getTwitCastingItemImageUrl(element)
      };
    })
    .filter((candidate) => candidate.label && candidate.userId?.trim() && candidate.itemId?.trim());
};

export const getTargetUserId = (): string | undefined => {
  const headers = document.querySelectorAll<HTMLElement>(".tw-user-header[data-user-id]");
  const userId = parsePageVariableUserId() ?? headers[0]?.dataset.userId;
  const target = document.querySelector<HTMLElement>("#tw-item-window")?.dataset.targetUserId;
  if (!userId?.trim() || (target !== undefined && target !== userId)) {
    return undefined;
  }
  return Array.from(headers).every(header => header.dataset.userId === userId) ? userId : undefined;
};

const toItemCandidates = (data: EmbeddedItemBoxData, userId: string): ItemCandidate[] => {
  try {
    const items = Array.isArray(data.items) ? data.items : [];

    return items
      .map((item, index): ItemCandidate | undefined => {
        const itemId = typeof item.item_id === "string" ? item.item_id : undefined;
        const name = typeof item.name === "string" ? normalizeText(item.name) : "";
        const point = typeof item.point === "number" ? item.point : undefined;
        const imageUrl =
          typeof item.image_url === "string" ? toAbsoluteUrl(item.image_url) : undefined;

        if (!itemId?.trim() || !name) {
          return undefined;
        }

        return {
          index,
          label: normalizeText([name, point].filter((value) => value !== undefined).join(" ")),
          userId,
          itemId,
          point,
          imageUrl
        };
      })
      .filter((candidate): candidate is ItemCandidate => Boolean(candidate));
  } catch {
    return [];
  }
};

const getEmbeddedItemBoxCandidates = (): ItemCandidate[] => {
  const candidates: ItemCandidate[] = [];

  for (const call of readEmbeddedItemBoxCalls(document)) {
    if (call.userId?.trim()) {
      candidates.push(...toItemCandidates(call.data, call.userId));
    }
  }

  return candidates;
};

export const getAllItemCandidates = (userId: string, ajaxCandidates: ItemCandidate[]) => {
  let hasOtherTarget = false;
  for (const load of [() => ajaxCandidates, getDomItemCandidates, getEmbeddedItemBoxCandidates]) {
    const items = load();
    const matches = items.filter(item => item.userId === userId);
    if (matches.length) {
      return { candidates: matches.slice(0, 80).map((candidate, index) => ({ ...candidate, index })) };
    }
    hasOtherTarget ||= items.length > 0;
  }
  return {
    candidates: [],
    error: hasOtherTarget ? "表示中の配信者と送信先が一致するアイテムがありません" : undefined
  };
};

export const getLoggedInUserId = (): string | undefined => {
  return document.querySelector<HTMLElement>(".tw-global-header[data-user-id]")?.dataset.userId;
};
