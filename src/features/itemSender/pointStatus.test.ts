import { describe, expect, it } from "vitest";
import { getPointStatusFromDocument, mergePointStatus } from "./pointStatus";

describe("mergePointStatus", () => {
  it("先に見つかった値を優先する", () => {
    expect(
      mergePointStatus(
        { availablePoints: 340, ownedPoints: 2 },
        { availablePoints: 100, ownedPoints: 9, paidPoints: 1 }
      )
    ).toEqual({ availablePoints: 340, ownedPoints: 2, paidPoints: 1 });
  });

  it("undefined の状態を飛ばして集約する", () => {
    expect(
      mergePointStatus(undefined, { availablePoints: 50 }, undefined)
    ).toEqual({ availablePoints: 50 });
  });

  it("すべて空なら undefined を返す", () => {
    expect(mergePointStatus(undefined, {})).toBeUndefined();
    expect(mergePointStatus()).toBeUndefined();
  });
});

describe("getPointStatusFromDocument", () => {
  it("手がかりが無ければ undefined を返す", () => {
    const root = document.createElement("div");
    root.textContent = "関係ない文言";
    expect(getPointStatusFromDocument(root)).toBeUndefined();
  });

  it("利用可能ポイントの文言から読み取る", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>利用可能ポイント 340 pt</p>";
    expect(getPointStatusFromDocument(root)).toMatchObject({ availablePoints: 340 });
  });
});
