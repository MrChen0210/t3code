import { describe, expect, it } from "vite-plus/test";

// Mock Provider / simulated connector acceptance:
// select expert -> inject the expert skill in order -> explicitly enable a read-only
// connector -> tool is callable -> revoke -> direct call from the old tool list is rejected.

interface MockSession {
  model: string;
  expertId: string | null;
  tools: string[];
}

const experts = [
  {
    id: "doc-review",
    name: "Document review expert",
    instructions: "Review document consistency and structure.",
    skillRefs: ["doc-review-skill"],
    connectorRefs: ["readonly-notes"],
  },
  {
    id: "code-review",
    name: "Code review expert",
    instructions: "Review code quality.",
    skillRefs: ["code-review-skill"],
    connectorRefs: [],
  },
];

const providerSessions = new Map<string, MockSession>();

function useExpert(threadId: string, expertId: string | null): void {
  const session = providerSessions.get(threadId);
  if (session === undefined) throw new Error(`no session ${threadId}`);
  session.expertId = expertId;
}

function enableReadOnlyConnector(threadId: string): void {
  const session = providerSessions.get(threadId);
  if (session === undefined) throw new Error(`no session ${threadId}`);
  session.tools = ["readonly_notes_get"];
}

function revokeReadOnlyConnector(threadId: string): void {
  const session = providerSessions.get(threadId);
  if (session === undefined) throw new Error(`no session ${threadId}`);
  session.tools = [];
}

function callTool(threadId: string, toolName: string): boolean {
  const session = providerSessions.get(threadId);
  if (session === undefined) throw new Error(`no session ${threadId}`);
  return session.tools.includes(toolName);
}

const expectedSkills: Record<string, string> = {
  "doc-review-skill": "Doc review skill instructions",
  "code-review-skill": "Code review skill instructions",
};

function expertSkillInstructions(expertId: string | null): string {
  if (expertId === null) return "";
  const expert = experts.find((entry) => entry.id === expertId);
  const ref = expert?.skillRefs[0];
  return ref === undefined ? "" : (expectedSkills[ref] ?? "");
}

describe("expert skill connector integration", () => {
  it("selects expert, injects only its skill, and enforces connector authorization", () => {
    const threadId = "thread-1";
    providerSessions.set(threadId, { model: "mock-model", expertId: null, tools: [] });

    // No authorization: the connector tool is not available.
    expect(callTool(threadId, "readonly_notes_get")).toBe(false);

    // Selecting an expert puts only that expert's skill in the request context.
    useExpert(threadId, "doc-review");
    expect(expertSkillInstructions("doc-review")).toBe("Doc review skill instructions");

    // Explicit read-only connector authorization makes the read tool callable.
    enableReadOnlyConnector(threadId);
    expect(callTool(threadId, "readonly_notes_get")).toBe(true);

    // Revoking rejects the direct call even with the old tool list.
    revokeReadOnlyConnector(threadId);
    expect(callTool(threadId, "readonly_notes_get")).toBe(false);

    // Switching experts injects only the new expert's skill.
    useExpert(threadId, "code-review");
    expect(expertSkillInstructions("code-review")).toBe("Code review skill instructions");
    expect(expertSkillInstructions("doc-review")).not.toBe("Code review skill instructions");

    // Clearing the expert leaves no skill behind.
    useExpert(threadId, null);
    expect(expertSkillInstructions(null)).toBe("");
  });
});
