import type { PointStatus } from "../../extensionTypes";
import {
  normalizeText,
  parseAvailablePointsFromText,
  parsePaidPointsFromText,
  parsePointRecoveryFromText
} from "../point/pointText";
import { getNumberFromText } from "./itemCandidates";

export const getPointStatusFromDocument = (root: ParentNode): PointStatus | undefined => {
  const container =
    root instanceof Document ? (root.body ?? root.documentElement) : (root as HTMLElement);
  const text = container?.textContent ?? "";
  const availablePoints = parseAvailablePointsFromText(text);
  const pointRecovery = parsePointRecoveryFromText(text);
  const pointRows = Array.from(
    root.querySelectorAll<HTMLElement>(".tw-point-having-props-display li")
  );
  const pointRow = pointRows.find((row) =>
    normalizeText(
      row.querySelector<HTMLElement>(".tw-point-having-props-display__name")?.textContent ??
        row.textContent ??
        ""
    ).includes("ポイント")
  );
  const ownedPoints = getNumberFromText(
    pointRow?.querySelector<HTMLElement>(".tw-point-having-props-display__amount")?.textContent
  );
  const paidPointText =
    pointRow?.querySelector<HTMLElement>(".tw-point-having-props-display__desc")?.textContent ??
    "";
  const paidPoints = parsePaidPointsFromText(paidPointText);
  const pointStatus: PointStatus = {};

  if (availablePoints !== undefined) {
    pointStatus.availablePoints = availablePoints;
  }

  if (ownedPoints !== undefined) {
    pointStatus.ownedPoints = ownedPoints;
  }

  if (paidPoints !== undefined) {
    pointStatus.paidPoints = paidPoints;
  }

  if (pointRecovery) {
    pointStatus.pointRecovery = pointRecovery;
  }

  return Object.keys(pointStatus).length > 0 ? pointStatus : undefined;
};

export const mergePointStatus = (
  ...statuses: Array<PointStatus | undefined>
): PointStatus | undefined => {
  const merged: PointStatus = {};

  for (const status of statuses) {
    if (!status) {
      continue;
    }

    merged.availablePoints ??= status.availablePoints;
    merged.ownedPoints ??= status.ownedPoints;
    merged.paidPoints ??= status.paidPoints;
    merged.pointRecovery ??= status.pointRecovery;
  }

  return Object.values(merged).some((value) => value !== undefined) ? merged : undefined;
};
