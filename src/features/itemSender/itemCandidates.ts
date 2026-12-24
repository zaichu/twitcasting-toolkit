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
  return (
    parsePageVariableUserId() ??
    document.querySelector<HTMLElement>("#tw-item-window")?.dataset.targetUserId ??
    document.querySelector<HTMLElement>(".tw-user-header")?.dataset.userId ??
    document.querySelector<HTMLElement>(".tw-next-watch-list")?.dataset.userId
  );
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

  return candidates.map((candidate, index) => ({ ...candidate, index }));
};

export const getAllItemCandidates = (): ItemCandidate[] => {
  const domCandidates = getDomItemCandidates();

  return domCandidates.length > 0 ? domCandidates : getEmbeddedItemBoxCandidates();
};

export const getLoggedInUserId = (): string | undefined => {
  return document.querySelector<HTMLElement>(".tw-global-header[data-user-id]")?.dataset.userId;
};
