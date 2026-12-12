import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  ANTIGRAVITY_OAUTH_BUSINESS_BINDING,
  antigravityCredentialBinding,
  cleanAntigravityAccountData,
  diffAntigravitySettingsRemoval,
  hasPersistedAntigravityOauthBusinessSession,
  readAntigravityStoredAuthMethod,
  removeAntigravityInstanceFiles,
} from "./antigravityAccountCleanup.ts";
import { resolveAntigravityInstanceDirectories } from "./antigravityAuthSupport.ts";
import { resolveProviderStatusCachePath } from "./providerStatusCache.ts";

const layer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const driver = ProviderDriverKind.make("antigravity");

it.layer(layer)("antigravityAccountCleanup", (it) => {
  it.effect("archives session DBs with WAL/SHM and cleans account files by credential mode", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const profileDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-clean-" });
      const acpDir = path.join(profileDir, "antigravity-acp");
      const conversationsDir = path.join(acpDir, "conversations");

      const seedProfile = Effect.gen(function* () {
        for (const directory of [
          conversationsDir,
          path.join(acpDir, "brain", "sess-1"),
          path.join(acpDir, "annotations"),
          path.join(acpDir, "log"),
          path.join(acpDir, "cache"),
        ]) {
          yield* fs.makeDirectory(directory, { recursive: true });
        }
        yield* fs.writeFileString(path.join(conversationsDir, "sess-1.db"), "db-bytes");
        yield* fs.writeFileString(path.join(conversationsDir, "sess-1.db-wal"), "wal-bytes");
        yield* fs.writeFileString(path.join(conversationsDir, "sess-1.db-shm"), "shm-bytes");
        yield* fs.writeFileString(path.join(conversationsDir, "sess-1.meta"), '{"cwd":"/tmp"}');
        yield* fs.writeFileString(
          path.join(conversationsDir, "conversation_summaries.db"),
          "summary",
        );
        yield* fs.writeFileString(path.join(acpDir, "brain", "sess-1", "note.md"), "secret");
        yield* fs.writeFileString(path.join(acpDir, "annotations", "sess-1.pbtxt"), "note");
        yield* fs.writeFileString(path.join(acpDir, "log", "acp-server-t3-1.log"), "log");
        yield* fs.writeFileString(
          path.join(acpDir, "cache", "acp-auth-state.json"),
          '{"methodId":"oauth-business"}',
        );
        yield* fs.writeFileString(
          path.join(acpDir, "settings.json"),
          '{"auth":{"type":"oauth-business"}}\n',
        );
        yield* fs.writeFileString(path.join(acpDir, "antigravity-oauth-token"), "new-token");
        yield* fs.writeFileString(path.join(acpDir, "acp_token.json"), '{"token":"legacy"}');
        yield* fs.writeFileString(
          path.join(profileDir, "t3-runtime-modes.json"),
          '{"authMethod":"oauth-business","modes":["full-access"]}',
        );
      });

      yield* seedProfile;
      assert.equal(yield* readAntigravityStoredAuthMethod(profileDir), "oauth-business");
      assert.isTrue(yield* hasPersistedAntigravityOauthBusinessSession(profileDir));

      yield* cleanAntigravityAccountData({
        profileDirectory: profileDir,
        preserveCredentials: true,
      });

      for (const removed of [
        conversationsDir,
        path.join(acpDir, "brain"),
        path.join(acpDir, "annotations"),
        path.join(acpDir, "log"),
        path.join(acpDir, "cache"),
        path.join(profileDir, "t3-runtime-modes.json"),
      ]) {
        assert.isFalse(yield* fs.exists(removed), `${removed} should be removed`);
      }
      assert.isTrue(yield* fs.exists(path.join(acpDir, "antigravity-oauth-token")));
      assert.isTrue(yield* fs.exists(path.join(acpDir, "acp_token.json")));
      assert.isTrue(yield* fs.exists(path.join(acpDir, "settings.json")));
      assert.isFalse(yield* hasPersistedAntigravityOauthBusinessSession(profileDir));

      const archiveRuns = yield* fs.readDirectory(path.join(profileDir, "archived-usage"));
      assert.equal(archiveRuns.length, 1);
      const archivedFiles = (yield* fs.readDirectory(
        path.join(profileDir, "archived-usage", archiveRuns[0]!),
      )).toSorted();
      assert.deepEqual(archivedFiles, ["sess-1.db", "sess-1.db-shm", "sess-1.db-wal"]);

      yield* cleanAntigravityAccountData({
        profileDirectory: profileDir,
        preserveCredentials: false,
      });
      assert.isFalse(yield* fs.exists(path.join(acpDir, "antigravity-oauth-token")));
      assert.isFalse(yield* fs.exists(path.join(acpDir, "acp_token.json")));
      assert.isFalse(yield* fs.exists(path.join(acpDir, "settings.json")));
      assert.equal(yield* readAntigravityStoredAuthMethod(profileDir), undefined);
    }),
  );

  it.effect("removes instance profile, runtime temp, retired temp, and status cache safely", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-remove-" });
      const stateDir = path.join(root, "state");
      const cacheDir = path.join(root, "caches");
      const userGemini = path.join(root, "home", ".gemini");
      const instanceId = ProviderInstanceId.make("antigravity_work");
      const dirs = yield* resolveAntigravityInstanceDirectories(stateDir, instanceId);
      const retiredTemp = `${dirs.runtimeTemp}.old-123`;
      const statusCachePath = yield* resolveProviderStatusCachePath({ cacheDir, instanceId });

      yield* fs.makeDirectory(userGemini, { recursive: true });
      yield* fs.writeFileString(path.join(userGemini, "AGENTS.md"), "keep-me");
      yield* fs.makeDirectory(path.join(dirs.profile, "antigravity-acp"), { recursive: true });
      yield* fs.symlink(path.join(userGemini, "AGENTS.md"), path.join(dirs.profile, "AGENTS.md"));
      yield* fs.writeFileString(
        path.join(dirs.profile, "antigravity-acp", "antigravity-oauth-token"),
        "secret",
      );
      yield* fs.makeDirectory(dirs.runtimeTemp, { recursive: true });
      yield* fs.makeDirectory(retiredTemp, { recursive: true });
      yield* fs.makeDirectory(cacheDir, { recursive: true });
      yield* fs.writeFileString(statusCachePath, "{}");

      yield* removeAntigravityInstanceFiles({
        stateDir,
        providerStatusCacheDir: cacheDir,
        instanceId,
      });

      assert.isFalse(yield* fs.exists(dirs.profile));
      assert.isFalse(yield* fs.exists(dirs.runtimeTemp));
      assert.isFalse(yield* fs.exists(retiredTemp));
      assert.isFalse(yield* fs.exists(statusCachePath));
      assert.equal(yield* fs.readFileString(path.join(userGemini, "AGENTS.md")), "keep-me");
    }),
  );

  it("diffs removed instances, authMethod switches, and shared keyring bindings", () => {
    assert.deepEqual(
      antigravityCredentialBinding("oauth-business", "/p1"),
      ANTIGRAVITY_OAUTH_BUSINESS_BINDING,
    );
    assert.deepEqual(
      antigravityCredentialBinding("oauth-business", "/p2"),
      ANTIGRAVITY_OAUTH_BUSINESS_BINDING,
    );
    assert.notDeepEqual(
      antigravityCredentialBinding("oauth-personal", "/p1"),
      antigravityCredentialBinding("oauth-personal", "/p2"),
    );
    assert.equal(antigravityCredentialBinding("gemini-api-key", "/p1"), undefined);

    const idA = ProviderInstanceId.make("antigravity");
    const idB = ProviderInstanceId.make("antigravity_ent_2");
    const withSettings = (
      providerInstances: ServerSettings["providerInstances"],
    ): ServerSettings => ({
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances,
    });

    const twoEnterprise = withSettings({
      [idA]: { driver, enabled: true, config: { authMethod: "oauth-business" } },
      [idB]: { driver, enabled: true, config: { authMethod: "oauth-business" } },
    });
    const oneEnterprise = withSettings({
      [idA]: { driver, enabled: true, config: { authMethod: "oauth-business" } },
    });
    const disabledEnterprise = withSettings({
      [idA]: { driver, enabled: false, config: { authMethod: "oauth-business" } },
    });
    const switchedToPersonal = withSettings({
      [idA]: { driver, enabled: true, config: { authMethod: "oauth-personal" } },
    });
    const empty = withSettings({});

    // Deleting one of two enterprise instances removes its files without clearing the shared keyring.
    assert.deepEqual(diffAntigravitySettingsRemoval(twoEnterprise, oneEnterprise), {
      removedInstanceIds: [idB],
      leftLastOauthBusiness: undefined,
    });
    // Disabling keeps everything.
    assert.deepEqual(diffAntigravitySettingsRemoval(oneEnterprise, disabledEnterprise), {
      removedInstanceIds: [],
      leftLastOauthBusiness: undefined,
    });
    // Removing or resetting the last enterprise instance clears both its files and the keyring.
    assert.deepEqual(diffAntigravitySettingsRemoval(oneEnterprise, empty), {
      removedInstanceIds: [idA],
      leftLastOauthBusiness: { instanceId: idA, entry: oneEnterprise.providerInstances[idA]! },
    });
    // Switching the last enterprise instance to another authMethod leaves the shared keyring.
    assert.deepEqual(diffAntigravitySettingsRemoval(oneEnterprise, switchedToPersonal), {
      removedInstanceIds: [],
      leftLastOauthBusiness: { instanceId: idA, entry: oneEnterprise.providerInstances[idA]! },
    });
  });
});
