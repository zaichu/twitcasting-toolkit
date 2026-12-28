import {
  CheckboxRule,
  DEFAULT_SETTINGS,
  ExtensionSettings,
  isPointRecoverySnapshot,
  POINT_RECOVERY_LOGGED_IN_USER_ID_KEY,
  POINT_RECOVERY_SNAPSHOT_KEY,
  PointRecoverySnapshot,
  SETTINGS_KEY
} from "./extensionTypes";
import { parseRemainingTime } from "./features/point/pointText";

export const isCheckboxRule = (value: unknown): value is CheckboxRule => {
  if (!value || typeof value !== "object") {
    return false;
  }

  const rule = value as Partial<CheckboxRule>;
  return (
    typeof rule.autoApply === "boolean" &&
    (rule.action === "check" || rule.action === "uncheck")
  );
};

export const normalizeSettings = (value: unknown): ExtensionSettings => {
  if (!value || typeof value !== "object") {
    return DEFAULT_SETTINGS;
  }

  const rawSettings = value as Partial<ExtensionSettings>;
  const rawCheckboxRules =
    rawSettings.checkboxRules && typeof rawSettings.checkboxRules === "object"
      ? rawSettings.checkboxRules
      : {};

  const checkboxRules = Object.fromEntries(
    Object.entries(rawCheckboxRules).filter(([, rule]) => isCheckboxRule(rule))
  );

  const pointRecoveryNotificationEnabled =
    typeof rawSettings.pointRecoveryNotificationEnabled === "boolean"
      ? rawSettings.pointRecoveryNotificationEnabled
      : DEFAULT_SETTINGS.pointRecoveryNotificationEnabled;

  return { checkboxRules, pointRecoveryNotificationEnabled };
};

export const getSettings = async (): Promise<ExtensionSettings> => {
  const stored = await chrome.storage.sync.get(SETTINGS_KEY);
  return normalizeSettings(stored[SETTINGS_KEY]);
};

export const saveSettings = (settings: ExtensionSettings): Promise<void> => {
  return chrome.storage.sync.set({ [SETTINGS_KEY]: settings });
};

export const getCheckboxRule = async (host: string): Promise<CheckboxRule | undefined> => {
  const settings = await getSettings();
  return settings.checkboxRules[host];
};

// 読み込みから書き込みまでが重なると、先に保存した項目を古い値で上書きする。
let settingsQueue: Promise<void> = Promise.resolve();

const updateSettings = (
  update: (settings: ExtensionSettings) => ExtensionSettings
): Promise<void> => {
  const task = settingsQueue.then(async () => saveSettings(update(await getSettings())));
  settingsQueue = task.catch(() => undefined);
  return task;
};

export const saveCheckboxRule = (host: string, rule: CheckboxRule): Promise<void> =>
  updateSettings((settings) => ({
    ...settings,
    checkboxRules: { ...settings.checkboxRules, [host]: rule }
  }));

export const savePointRecoveryNotificationEnabled = (enabled: boolean): Promise<void> =>
  updateSettings((settings) => ({ ...settings, pointRecoveryNotificationEnabled: enabled }));

export const isPointRecoveryNotificationEnabled = async (): Promise<boolean> => {
  const settings = await getSettings();
  return settings.pointRecoveryNotificationEnabled;
};

export const getStoredLoggedInUserId = async (): Promise<string | undefined> => {
  const stored = await chrome.storage.local.get(POINT_RECOVERY_LOGGED_IN_USER_ID_KEY);
  const value = stored[POINT_RECOVERY_LOGGED_IN_USER_ID_KEY];

  return typeof value === "string" && value.length > 0 ? value : undefined;
};

export const saveLoggedInUserId = (userId: string): Promise<void> => {
  return chrome.storage.local.set({ [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: userId });
};

const cleanSnapshot = (snapshot: PointRecoverySnapshot): PointRecoverySnapshot => {
  if (snapshot.remainingText === undefined) {
    return snapshot;
  }
  const remainingText = snapshot.hasPendingRecovery
    ? parseRemainingTime(snapshot.remainingText)?.remainingText
    : undefined;
  return remainingText === snapshot.remainingText ? snapshot : { ...snapshot, remainingText };
};

export const getPointRecoverySnapshot = async (): Promise<PointRecoverySnapshot | undefined> => {
  const stored = await chrome.storage.local.get(POINT_RECOVERY_SNAPSHOT_KEY);
  const value = stored[POINT_RECOVERY_SNAPSHOT_KEY];

  if (!isPointRecoverySnapshot(value)) {
    return undefined;
  }
  const snapshot = cleanSnapshot(value);
  if (!isPointRecoverySnapshot(snapshot)) {
    await chrome.storage.local.remove(POINT_RECOVERY_SNAPSHOT_KEY);
    return undefined;
  }
  if (snapshot !== value) {
    await chrome.storage.local.set({ [POINT_RECOVERY_SNAPSHOT_KEY]: snapshot });
  }
  return snapshot;
};

export const savePointRecoverySnapshot = (snapshot: PointRecoverySnapshot): Promise<void> => {
  const clean = cleanSnapshot(snapshot);
  return isPointRecoverySnapshot(clean)
    ? chrome.storage.local.set({ [POINT_RECOVERY_SNAPSHOT_KEY]: clean })
    : Promise.resolve();
};

export const watchPointRecoverySnapshot = (onChange: (snapshot: PointRecoverySnapshot) => void) => {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const value = changes[POINT_RECOVERY_SNAPSHOT_KEY]?.newValue;
    if (area === "local" && isPointRecoverySnapshot(value)) {
      onChange(cleanSnapshot(value));
    }
  };
  const { onChanged } = chrome.storage;
  onChanged.addListener(listener);
  return () => onChanged.removeListener(listener);
};
