"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const mobileRoot = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(mobileRoot, relative), "utf8");

const native = read("plugins/orion-google-drive-authorization-native/OrionGoogleDriveProfileStoreModule.kt");
const store = read("src/features/account/googleDriveCloudProfileStore.ts");
const account = read("src/features/settings/AccountSettingsContent.tsx");
const meter = read("src/features/settings/GoogleDriveStorageUsage.tsx");
const myList = read("src/features/settings/MyListEnrollmentPreflight.tsx");
const watched = read("src/features/settings/WatchedSyncControl.tsx");
const viewing = read("src/features/settings/ViewingActivitySyncControl.tsx");


test("Phase 4 reads Google account storage with existing drive.appdata authorization only", () => {
  assert.match(native, /fun getStorageQuota\(accountEmail: String, promise: Promise\)/);
  assert.match(native, /OrionGoogleDriveTokenVault\.tokenFor\(accountEmail\)/);
  assert.match(native, /DRIVE_API\/about\?fields=\$fields/);
  assert.match(native, /storageQuota\(limit,usage,usageInDrive,usageInDriveTrash\)/);
  assert.match(native, /stage = "storage-quota"/);
  assert.doesNotMatch(native, /drive\.file|drive\.readonly|drive\.metadata/);
  assert.match(store, /getGoogleDriveStorageQuota/);
  assert.match(store, /getStorageQuota\(accountEmail: string\)/);
  assert.doesNotMatch(store, /accessToken|refreshToken|serverAuthCode/);
});

test("Phase 4 classifies structured storageQuotaExceeded and rate-limit reasons without logging response bodies", () => {
  assert.match(native, /driveErrorReason\(error\.responseBody\)/);
  assert.match(native, /"storageQuotaExceeded" -> "GOOGLE_DRIVE_PROFILE_STORAGE_QUOTA_EXCEEDED"/);
  assert.match(native, /"rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"/);
  assert.match(native, /GOOGLE_DRIVE_STORAGE_QUOTA_INVALID/);
  assert.doesNotMatch(native, /Log\.w\([^\r\n]*responseBody/);
  assert.match(store, /GOOGLE_DRIVE_PROFILE_STORAGE_QUOTA_EXCEEDED/);
  assert.match(store, /Google storage is full/);
  assert.match(store, /Google Drive denied this Orion Cloud request/);
  assert.match(store, /Google is temporarily limiting Orion Cloud requests/);
});

test("Phase 4 storage meter uses Orion theme tokens, typography tokens, responsive layout, and accessible progress", () => {
  assert.match(account, /<GoogleDriveStorageUsage accountEmail=\{profile\.email\} \/>/);
  assert.match(meter, /useOrionTheme/);
  assert.match(meter, /styles\.panel, \{ borderTopColor: theme\.border \}/);
  assert.match(meter, /Google Account Storage/);
  assert.match(meter, /accessibilityLabel="About Google account storage"/);
  assert.match(meter, /accessibilityState=\{\{ expanded: showInfo \}\}/);
  assert.match(meter, /theme\.border/);
  assert.match(meter, /theme\.accent/);
  assert.match(meter, /theme\.warning/);
  assert.match(meter, /theme\.danger/);
  assert.match(meter, /fontSizes/);
  assert.match(meter, /spacing/);
  assert.match(meter, /progressTrack: \{ height: 4, borderRadius: 2/);
  assert.match(meter, /iconButton: \{ minHeight: 44, minWidth: 44/);
  assert.match(meter, /useResponsiveLayout/);
  assert.match(meter, /layout === 'compact-phone' \|\| fontScale > 1\.15/);
  assert.match(meter, /accessibilityRole="progressbar"/);
  assert.match(meter, /minWidth: 0/);
  assert.doesNotMatch(meter, /#[0-9a-fA-F]{3,8}/);
});

test("Phase 4 storage warnings use approved 80 and 95 percent thresholds", () => {
  assert.match(meter, /percent >= 80/);
  assert.match(meter, /percent >= 95/);
  assert.match(meter, /Google storage is almost full/);
  assert.match(meter, /getting close to its limit/);
  assert.match(meter, /Unlimited storage/);
});

test("Phase 4 exposes already-computed paused/offline explanations in all sync domains", () => {
  assert.match(myList, /!steadyActive \|\| needsReview \|\| paused \|\| offline/);
  assert.match(watched, /steady\.phase === 'paused' \|\| steady\.phase === 'offline'/);
  assert.match(viewing, /steady\.phase === 'paused' \|\| steady\.phase === 'offline'/);
  assert.match(myList, /Automatic sync is paused/);
  assert.match(watched, /Automatic sync is paused/);
  assert.match(viewing, /Automatic sync is paused/);
});
