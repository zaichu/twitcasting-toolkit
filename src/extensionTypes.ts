export type CheckboxAction = "check" | "uncheck" | "invert";

export type CheckboxRule = {
  autoApply: boolean;
  action: Exclude<CheckboxAction, "invert">;
};

export type ExtensionSettings = {
  checkboxRules: Record<string, CheckboxRule>;
  pointRecoveryNotificationEnabled: boolean;
};

export type CheckboxState = {
  total: number;
  checked: number;
  disabled: number;
};

export type CheckboxActionResult = CheckboxState & {
  changed: number;
};

export type ItemCandidate = {
  index: number;
  label: string;
  userId?: string;
  itemId?: string;
  point?: number;
  imageUrl?: string;
};

export type PointRecovery = {
  remainingText: string;
  recoveredPoints: number;
};

export type PointStatus = {
  availablePoints?: number;
  ownedPoints?: number;
  paidPoints?: number;
  // 表示なしは undefined、表示があっても読み取れない場合は null。
  pointRecovery?: PointRecovery | null;
};

export type ItemCandidateListResult =
  | {
      candidates: ItemCandidate[];
      fetchError?: string;
      pointStatus?: PointStatus;
      viewerId?: string;
      observedAt?: number;
      error?: undefined;
    }
  | {
      candidates: [];
      pointStatus?: undefined;
      error: string;
    };

export type ItemSendRequest = {
  userId?: string;
  itemId?: string;
  point?: number;
  count: number;
};

export type ItemSendResult = {
  requested: number;
  sent: number;
  stoppedReason?: string;
};

export type ExtensionMessage =
  | {
      feature: "checkbox";
      type: "run";
      action: CheckboxAction;
    }
  | {
      feature: "checkbox";
      type: "get-state";
    }
  | {
      feature: "checkbox";
      type: "apply-rule";
    }
  | {
      feature: "item-sender";
      type: "list";
    };

// メッセージ type ごとの応答型。ExtensionMessage に type を追加したらここにも
// 1行足す(登録漏れは sendToTab の戻り値型でコンパイルエラーになる)。
export type ExtensionMessageResponseMap = {
  "get-state": CheckboxState;
  "run": CheckboxActionResult;
  "apply-rule": CheckboxActionResult;
  "list": ItemCandidateListResult;
};

export const SETTINGS_KEY = "twitCastingToolkitSettings";

export const DEFAULT_SETTINGS: ExtensionSettings = {
  checkboxRules: {},
  pointRecoveryNotificationEnabled: true
};

export type PointRecoverySnapshot = {
  userId: string;
  // 取得を始めた時刻。以前の版が保存した記録には無い。
  observedAt?: number;
  availablePoints?: number;
  ownedPoints?: number;
  hasPendingRecovery: boolean;
  remainingText?: string;
};

export const POINT_RECOVERY_LOGGED_IN_USER_ID_KEY = "twitCastingToolkitLoggedInUserId";
export const POINT_RECOVERY_SNAPSHOT_KEY = "twitCastingToolkitPointRecoverySnapshot";

const isOptionalNumber = (value: unknown): boolean =>
  value === undefined || typeof value === "number";

export const isPointRecoverySnapshot = (value: unknown): value is PointRecoverySnapshot => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const snapshot = value as Partial<PointRecoverySnapshot>;

  return (
    typeof snapshot.userId === "string" &&
    snapshot.userId.length > 0 &&
    typeof snapshot.hasPendingRecovery === "boolean" &&
    isOptionalNumber(snapshot.observedAt) &&
    isOptionalNumber(snapshot.availablePoints) &&
    isOptionalNumber(snapshot.ownedPoints) &&
    (snapshot.availablePoints !== undefined ||
      snapshot.ownedPoints !== undefined ||
      (snapshot.hasPendingRecovery && !!snapshot.remainingText)) &&
    (snapshot.remainingText === undefined || typeof snapshot.remainingText === "string")
  );
};
