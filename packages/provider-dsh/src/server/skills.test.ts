import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { discoverDshSkills, parseDshSkillFrontmatter } from "./skills.ts";

describe("dsh skill discovery", () => {
  it("parses valid frontmatter including folded block scalars and rejects malformed entries", () => {
    assert.deepEqual(
      parseDshSkillFrontmatter(
        '---\nname: code-review\ndescription: "Reviews pull requests"\n---\nBody\n',
      ),
      { name: "code-review", description: "Reviews pull requests" },
    );
    assert.deepEqual(
      parseDshSkillFrontmatter(
        "---\nname: lazy-dev\ndescription: >\n  Smallest change that\n  solves the task.\n---\nBody\n",
      ),
      { name: "lazy-dev", description: "Smallest change that solves the task." },
    );
    assert.isUndefined(parseDshSkillFrontmatter("---\nname: Bad_Name\ndescription: x\n---\n"));
    assert.isUndefined(parseDshSkillFrontmatter("---\nname: only-name\n---\n"));
  });

  it.effect("scans project and user skill roots in dsh precedence order", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-dsh-skills-" });
      const cwd = path.join(root, "repo");
      const dshHome = path.join(root, "dsh-home");
      const agentsHome = path.join(root, "agents-home");

      const writeSkill = (filePath: string, name: string, description: string) =>
        fs
          .makeDirectory(path.dirname(filePath), { recursive: true })
          .pipe(
            Effect.andThen(
              fs.writeFileString(
                filePath,
                `---\nname: ${name}\ndescription: ${description}\n---\nPrompt body\n`,
              ),
            ),
          );

      yield* writeSkill(
        path.join(cwd, ".dsh", "skills", "shared-skill", "SKILL.md"),
        "shared-skill",
        "From project .dsh",
      );
      yield* writeSkill(
        path.join(cwd, ".agents", "skills", "shared-skill", "SKILL.md"),
        "shared-skill",
        "Shadowed by project .dsh",
      );
      yield* writeSkill(
        path.join(dshHome, "skills", "flat-skill.md"),
        "flat-skill",
        "From user dsh home",
      );
      yield* writeSkill(
        path.join(agentsHome, "skills", "global-skill", "SKILL.md"),
        "global-skill",
        "From shared agents home",
      );

      const skills = yield* discoverDshSkills({
        cwd,
        dshHome,
        environment: { DSH_AGENTS_HOME: agentsHome },
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, root));

      assert.deepEqual(
        skills.map((skill) => ({
          name: skill.name,
          description: skill.description,
          scope: skill.scope,
          enabled: skill.enabled,
        })),
        [
          {
            name: "flat-skill",
            description: "From user dsh home",
            scope: "user",
            enabled: true,
          },
          {
            name: "global-skill",
            description: "From shared agents home",
            scope: "user",
            enabled: true,
          },
          {
            name: "shared-skill",
            description: "From project .dsh",
            scope: "project",
            enabled: true,
          },
        ],
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
