import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { discoverClaudeSkills, resolveClaudeSkillRoots } from "../provider/Drivers/ClaudeSkills.ts";
import {
  discoverAntigravitySkills,
  resolveAntigravitySkillRoots,
} from "../provider/Drivers/AntigravitySkills.ts";

it.layer(NodeServices.layer)("skill root resolvers", (it) => {
  it.effect("Claude resolveSkillRoots and discover share the configured root", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-roots-" });
      const configDir = path.join(temp, "claude");
      const cwd = path.join(temp, "project");
      const skillDir = path.join(configDir, "skills", "review");
      yield* fs.makeDirectory(skillDir, { recursive: true });
      yield* fs.writeFileString(path.join(skillDir, "SKILL.md"), "---\nname: review\n---\n");

      const roots = yield* resolveClaudeSkillRoots({ homePath: configDir }, cwd, {});
      assert.isTrue(roots.some((root) => root.directory === path.join(configDir, "skills")));
      assert.isTrue(roots.some((root) => root.scope === "project"));
      const skills = yield* discoverClaudeSkills({ homePath: configDir }, cwd, {});
      assert.isTrue(skills.some((skill) => skill.name === "review"));
    }),
  );

  it.effect("Antigravity resolveSkillRoots and discover share project roots", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "t3-antigravity-roots-" });
      const cwd = path.join(temp, "project");
      const userHome = path.join(temp, "home");
      const profile = path.join(temp, "profile");
      const skillDir = path.join(cwd, ".gemini", "skills", "review");
      yield* fs.makeDirectory(skillDir, { recursive: true });
      yield* fs.writeFileString(
        path.join(skillDir, "SKILL.md"),
        "---\nname: review\ndescription: Review.\n---\n# Review\n",
      );

      const roots = yield* resolveAntigravitySkillRoots({
        cwd,
        userHome,
        profileDirectory: profile,
      });
      assert.isTrue(roots.some((root) => root.directory === path.join(cwd, ".gemini", "skills")));
      assert.isTrue(roots.some((root) => root.scope === "project"));
      const skills = yield* discoverAntigravitySkills({ cwd, userHome, profileDirectory: profile });
      assert.isTrue(skills.some((skill) => skill.name === "review"));
    }),
  );
});
