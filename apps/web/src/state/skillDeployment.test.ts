import { describe, expect, it } from "vite-plus/test";

import {
  skillDeploy,
  skillDeploymentRecordsQuery,
  skillDeploymentTargetsQuery,
} from "./skillDeployment";

describe("skill deployment runtime channel", () => {
  it("exposes real target/record queries and a deploy command", () => {
    expect(typeof skillDeploymentTargetsQuery).toBe("function");
    expect(typeof skillDeploymentRecordsQuery).toBe("function");
    expect(skillDeploy).toBeDefined();
  });
});
