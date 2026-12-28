import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  POINT_RECOVERY_LOGGED_IN_USER_ID_KEY,
  POINT_RECOVERY_SNAPSHOT_KEY,
  SETTINGS_KEY
} from "./extensionTypes";
import {
  getCheckboxRule,
  getPointRecoverySnapshot,
  getSettings,
  getStoredLoggedInUserId,
  isCheckboxRule,
  isPointRecoveryNotificationEnabled,
  normalizeSettings,
  saveCheckboxRule,
  saveLoggedInUserId,
  savePointRecoveryNotificationEnabled,
  savePointRecoverySnapshot,
  saveSettings
} from "./storage";

const chromeMock = {
  storage: {
    local: {
      get: vi.fn(),
      remove: vi.fn(),
      set: vi.fn().mockResolvedValue(undefined)
    },
    sync: {
      get: vi.fn(),
      set: vi.fn().mockResolvedValue(undefined)
    }
  }
};

vi.stubGlobal("chrome", chromeMock);

describe("storage Facade", () => {
  beforeEach(() => {
    chromeMock.storage.local.get.mockReset();
    chromeMock.storage.local.remove.mockReset().mockResolvedValue(undefined);
    chromeMock.storage.local.set.mockReset().mockResolvedValue(undefined);
    chromeMock.storage.sync.get.mockReset();
    chromeMock.storage.sync.set.mockReset().mockResolvedValue(undefined);
  });

  describe("isCheckboxRule", () => {
    it("autoApply と check/uncheck の組み合わせだけ true", () => {
      expect(isCheckboxRule({ autoApply: true, action: "check" })).toBe(true);
      expect(isCheckboxRule({ autoApply: false, action: "uncheck" })).toBe(true);
    });

    it("不正な値は false", () => {
      expect(isCheckboxRule(undefined)).toBe(false);
      expect(isCheckboxRule({ autoApply: true, action: "invert" })).toBe(false);
      expect(isCheckboxRule({ autoApply: "yes", action: "check" })).toBe(false);
    });
  });

  describe("normalizeSettings", () => {
    it("不正な checkbox ルールを除外する", () => {
      const normalized = normalizeSettings({
        checkboxRules: {
          "example.com": { autoApply: true, action: "check" },
          "broken.com": { autoApply: true, action: "invert" }
        },
        pointRecoveryNotificationEnabled: false
      });

      expect(normalized.checkboxRules).toEqual({
        "example.com": { autoApply: true, action: "check" }
      });
      expect(normalized.pointRecoveryNotificationEnabled).toBe(false);
    });
  });

  describe("settings round-trip", () => {
    it("未保存時は既定値を返す", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({});
      await expect(getSettings()).resolves.toEqual({
        checkboxRules: {},
        pointRecoveryNotificationEnabled: true
      });
    });

    it("保存した設定をそのまま読み戻せる", async () => {
      const settings = {
        checkboxRules: { "twitcasting.tv": { autoApply: true, action: "check" as const } },
        pointRecoveryNotificationEnabled: false
      };
      chromeMock.storage.sync.get.mockResolvedValue({ [SETTINGS_KEY]: settings });
      await expect(getSettings()).resolves.toEqual(settings);
    });

    it("正しいキーで保存する", async () => {
      const settings = {
        checkboxRules: {},
        pointRecoveryNotificationEnabled: true
      };
      await saveSettings(settings);
      expect(chromeMock.storage.sync.set).toHaveBeenCalledWith({ [SETTINGS_KEY]: settings });
    });
  });

  describe("checkbox rule storage", () => {
    it("他ホストのルールを消さずに追加する", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({
        [SETTINGS_KEY]: {
          checkboxRules: { "other.example": { autoApply: true, action: "uncheck" } },
          pointRecoveryNotificationEnabled: true
        }
      });

      await saveCheckboxRule("twitcasting.tv", { autoApply: true, action: "check" });

      expect(chromeMock.storage.sync.set).toHaveBeenCalledWith({
        [SETTINGS_KEY]: {
          checkboxRules: {
            "other.example": { autoApply: true, action: "uncheck" },
            "twitcasting.tv": { autoApply: true, action: "check" }
          },
          pointRecoveryNotificationEnabled: true
        }
      });
    });

    it("同じホストのルールを上書きする", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({
        [SETTINGS_KEY]: {
          checkboxRules: { "twitcasting.tv": { autoApply: false, action: "check" } },
          pointRecoveryNotificationEnabled: true
        }
      });

      await saveCheckboxRule("twitcasting.tv", { autoApply: true, action: "uncheck" });

      expect(chromeMock.storage.sync.set).toHaveBeenCalledWith({
        [SETTINGS_KEY]: expect.objectContaining({
          checkboxRules: { "twitcasting.tv": { autoApply: true, action: "uncheck" } }
        })
      });
    });

    it("保存したルールを読み戻せる", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({
        [SETTINGS_KEY]: {
          checkboxRules: { "twitcasting.tv": { autoApply: true, action: "check" } },
          pointRecoveryNotificationEnabled: true
        }
      });
      await expect(getCheckboxRule("twitcasting.tv")).resolves.toEqual({
        autoApply: true,
        action: "check"
      });
    });

    it("未保存のホストは undefined を返す", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({});
      await expect(getCheckboxRule("twitcasting.tv")).resolves.toBeUndefined();
    });

    it("保存失敗を呼び出し元に伝える", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({});
      chromeMock.storage.sync.set.mockRejectedValueOnce(new Error("quota exceeded"));
      await expect(
        saveCheckboxRule("twitcasting.tv", { autoApply: true, action: "check" })
      ).rejects.toThrow("quota exceeded");
    });
  });

  describe("point recovery notification setting storage", () => {
    it("自動適用と通知の保存が重なっても両方残る", async () => {
      let stored: Record<string, unknown> = {};
      chromeMock.storage.sync.get.mockImplementation(async () => stored);
      chromeMock.storage.sync.set.mockImplementation(async (value) => {
        stored = value as Record<string, unknown>;
      });

      await Promise.all([
        saveCheckboxRule("twitcasting.tv", { autoApply: true, action: "check" }),
        savePointRecoveryNotificationEnabled(false)
      ]);

      await expect(getSettings()).resolves.toEqual({
        checkboxRules: { "twitcasting.tv": { autoApply: true, action: "check" } },
        pointRecoveryNotificationEnabled: false
      });
    });

    it("チェックボックスのルールを消さずに保存する", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({
        [SETTINGS_KEY]: {
          checkboxRules: { "twitcasting.tv": { autoApply: true, action: "check" } },
          pointRecoveryNotificationEnabled: true
        }
      });

      await savePointRecoveryNotificationEnabled(false);

      expect(chromeMock.storage.sync.set).toHaveBeenCalledWith({
        [SETTINGS_KEY]: {
          checkboxRules: { "twitcasting.tv": { autoApply: true, action: "check" } },
          pointRecoveryNotificationEnabled: false
        }
      });
    });
  });
  describe("isPointRecoveryNotificationEnabled", () => {
    it("未設定・不正値は true(既定で通知する)", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({});
      await expect(isPointRecoveryNotificationEnabled()).resolves.toBe(true);

      chromeMock.storage.sync.get.mockResolvedValue({
        [SETTINGS_KEY]: { pointRecoveryNotificationEnabled: "yes" }
      });
      await expect(isPointRecoveryNotificationEnabled()).resolves.toBe(true);
    });

    it("保存された boolean をそのまま返す", async () => {
      chromeMock.storage.sync.get.mockResolvedValue({
        [SETTINGS_KEY]: { pointRecoveryNotificationEnabled: false }
      });
      await expect(isPointRecoveryNotificationEnabled()).resolves.toBe(false);
    });
  });

  describe("point recovery storage keys", () => {
    it("キー文字列を変えない", () => {
      expect(POINT_RECOVERY_LOGGED_IN_USER_ID_KEY).toBe("twitCastingToolkitLoggedInUserId");
      expect(POINT_RECOVERY_SNAPSHOT_KEY).toBe("twitCastingToolkitPointRecoverySnapshot");
    });
  });

  describe("logged-in user id", () => {
    it("空でない文字列だけ返す", async () => {
      chromeMock.storage.local.get.mockResolvedValue({
        [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "user123"
      });
      await expect(getStoredLoggedInUserId()).resolves.toBe("user123");

      chromeMock.storage.local.get.mockResolvedValue({
        [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: ""
      });
      await expect(getStoredLoggedInUserId()).resolves.toBeUndefined();

      chromeMock.storage.local.get.mockResolvedValue({});
      await expect(getStoredLoggedInUserId()).resolves.toBeUndefined();
    });

    it("正しいキーで保存する", async () => {
      await saveLoggedInUserId("user123");
      expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
        [POINT_RECOVERY_LOGGED_IN_USER_ID_KEY]: "user123"
      });
    });
  });

  describe("point recovery snapshot", () => {
    it.each([
      ["あとで見る viewer@example.invalid あと5分で", "あと5分で"],
      ["あと viewer@example.invalid で", undefined]
    ])("古い残り時間 %s を読み直すと時間以外が保存先にも残らない", async (remainingText, expected) => {
      const snapshot = { userId: "viewer1", hasPendingRecovery: true, availablePoints: 20, remainingText };
      chromeMock.storage.local.get.mockResolvedValue({ [POINT_RECOVERY_SNAPSHOT_KEY]: snapshot });
      const clean = { ...snapshot, remainingText: expected };
      await expect(getPointRecoverySnapshot()).resolves.toEqual(clean);
      expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ [POINT_RECOVERY_SNAPSHOT_KEY]: clean });
    });

    it("読めない本文しか残らない古い記録は削除する", async () => {
      chromeMock.storage.local.get.mockResolvedValue({
        [POINT_RECOVERY_SNAPSHOT_KEY]: {
          userId: "viewer1", hasPendingRecovery: true, remainingText: "あと viewer@example.invalid で"
        }
      });
      await expect(getPointRecoverySnapshot()).resolves.toBeUndefined();
      expect(chromeMock.storage.local.remove).toHaveBeenCalledWith(POINT_RECOVERY_SNAPSHOT_KEY);
    });

    it("以前の版から受け取った観測も時間だけ保存する", async () => {
      const snapshot = { userId: "viewer1", hasPendingRecovery: true, remainingText: "あとで見る あと5分で" };
      await savePointRecoverySnapshot(snapshot);
      expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
        [POINT_RECOVERY_SNAPSHOT_KEY]: { ...snapshot, remainingText: "あと5分で" }
      });
    });

    it("正しいスナップショットだけ返す", async () => {
      const snapshot = { userId: "viewer1", hasPendingRecovery: true, availablePoints: 50 };
      chromeMock.storage.local.get.mockResolvedValue({
        [POINT_RECOVERY_SNAPSHOT_KEY]: snapshot
      });
      await expect(getPointRecoverySnapshot()).resolves.toEqual(snapshot);

      chromeMock.storage.local.get.mockResolvedValue({
        [POINT_RECOVERY_SNAPSHOT_KEY]: { hasPendingRecovery: "yes" }
      });
      await expect(getPointRecoverySnapshot()).resolves.toBeUndefined();
    });

    it("利用者IDがない旧形式は未保存と同じ扱いにする", async () => {
      chromeMock.storage.local.get.mockResolvedValue({
        [POINT_RECOVERY_SNAPSHOT_KEY]: { hasPendingRecovery: true, availablePoints: 50 }
      });
      await expect(getPointRecoverySnapshot()).resolves.toBeUndefined();
    });

    it("正しいキーで保存する", async () => {
      const snapshot = { userId: "viewer1", hasPendingRecovery: false, availablePoints: 100 };
      await savePointRecoverySnapshot(snapshot);
      expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
        [POINT_RECOVERY_SNAPSHOT_KEY]: snapshot
      });
    });
  });
});
