export type EmbeddedItemBoxItem = {
  item_id?: unknown;
  name?: unknown;
  point?: unknown;
  image_url?: unknown;
};

export type EmbeddedItemBoxData = {
  items?: EmbeddedItemBoxItem[];
  available_point?: unknown;
};

export type EmbeddedItemBoxCall = {
  data: EmbeddedItemBoxData;
  userId?: string;
};

const INIT_ITEM_BOX_WEB_UI_CALL = "initItemBoxWebUI(";

export const parsePageVariableUserId = (): string | undefined => {
  const content = document
    .querySelector<HTMLMetaElement>('meta[name="tc-page-variables"]')
    ?.getAttribute("content");

  if (!content) {
    return undefined;
  }

  try {
    const data = JSON.parse(content) as { broadcaster_id?: unknown };

    return typeof data.broadcaster_id === "string" ? data.broadcaster_id : undefined;
  } catch {
    return undefined;
  }
};

const findClosingQuote = (source: string, start: number): number => {
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === "\\") {
      index += 1;
    } else if (source[index] === source[start]) {
      return index;
    }
  }
  return -1;
};

const readUserId = (callText: string): string | undefined => {
  const args = callText.slice(1).trimStart();
  if (args[0] !== '"' && args[0] !== "'") {
    return undefined;
  }

  const end = findClosingQuote(args, 0);
  return end < 0 ? undefined : args.slice(1, end).replace(/\\(.)/gs, "$1");
};

const readBalancedAt = (source: string, startIndex: number): string | undefined => {
  const open = source[startIndex];
  if (open !== "{" && open !== "(") {
    return undefined;
  }

  const close = open === "{" ? "}" : ")";
  let depth = 0;

  for (let index = startIndex; index < source.length; index += 1) {
    const character = source[index];

    if (character === '"' || character === "'" || character === "`") {
      index = findClosingQuote(source, index);
      if (index < 0) {
        return undefined;
      }
      continue;
    }

    if (character === open) {
      depth += 1;
      continue;
    }

    if (character === close) {
      depth -= 1;

      if (depth === 0) {
        return source.slice(startIndex, index + 1);
      }
    }
  }

  return undefined;
};

const readEmbeddedItemBoxCall = (callText: string): EmbeddedItemBoxCall | undefined => {
  const itemsKeyIndex = callText.indexOf('"items"');
  const objectStartIndex = callText.lastIndexOf("{", itemsKeyIndex);

  if (itemsKeyIndex < 0 || objectStartIndex < 0) {
    return undefined;
  }

  const objectText = readBalancedAt(callText, objectStartIndex);

  if (!objectText) {
    return undefined;
  }

  const userId = readUserId(callText);
  try {
    return { data: JSON.parse(objectText) as EmbeddedItemBoxData, userId };
  } catch {
    return undefined;
  }
};

export const readEmbeddedItemBoxCalls = (root: Document): EmbeddedItemBoxCall[] => {
  const calls: EmbeddedItemBoxCall[] = [];

  for (const script of Array.from(root.scripts)) {
    const scriptText = script.textContent ?? "";
    let searchFrom = 0;

    while (searchFrom < scriptText.length) {
      const initIndex = scriptText.indexOf(INIT_ITEM_BOX_WEB_UI_CALL, searchFrom);

      if (initIndex < 0) {
        break;
      }

      const openParenIndex = initIndex + INIT_ITEM_BOX_WEB_UI_CALL.length - 1;
      const callText = readBalancedAt(scriptText, openParenIndex);
      searchFrom = openParenIndex + (callText?.length ?? 1);
      if (!callText) {
        continue;
      }

      const call = readEmbeddedItemBoxCall(callText);
      if (call) {
        calls.push(call);
      }
    }
  }

  return calls;
};

export const getAvailablePointsFromEmbeddedScripts = (
  root: Document = document
): number | undefined => {
  for (const call of readEmbeddedItemBoxCalls(root)) {
    if (typeof call.data.available_point === "number") {
      return call.data.available_point;
    }
  }

  return undefined;
};
