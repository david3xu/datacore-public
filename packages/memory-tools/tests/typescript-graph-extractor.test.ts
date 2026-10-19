import { describe, expect, test } from "bun:test";

import { extractTypeScriptGraphFromFiles } from "../src/graph/typescript-extractor.ts";

describe("TypeScript graph extractor", () => {
  test("derives stable code nodes and relative import edges", () => {
    const result = extractTypeScriptGraphFromFiles(
      {
        project: "project-a",
        projectRoot: "/workspace/project-a",
        root: "/workspace/project-a/src",
      },
      {
        "src/a.ts": 'import { b } from "./b";\nexport const a = b;\n',
        "src/b.ts": 'export const b = 1;\n',
        "src/c.ts": 'import { b } from "./b";\nexport const c = b;\n',
      },
    );

    expect(result.source).toBe("extractor:typescript-imports");
    expect(result.nodes).toEqual([
      {
        content: "Register TypeScript file node for src/a.ts.",
        context: {
          kind: "typescript_file",
          label: "src/a.ts",
          node_id: "code:file:src/a.ts",
          path: "src/a.ts",
        },
        project: "project-a",
        source: "extractor:typescript-imports",
        type: "code_node",
      },
      {
        content: "Register TypeScript file node for src/b.ts.",
        context: {
          kind: "typescript_file",
          label: "src/b.ts",
          node_id: "code:file:src/b.ts",
          path: "src/b.ts",
        },
        project: "project-a",
        source: "extractor:typescript-imports",
        type: "code_node",
      },
      {
        content: "Register TypeScript file node for src/c.ts.",
        context: {
          kind: "typescript_file",
          label: "src/c.ts",
          node_id: "code:file:src/c.ts",
          path: "src/c.ts",
        },
        project: "project-a",
        source: "extractor:typescript-imports",
        type: "code_node",
      },
    ]);

    expect(result.edges).toEqual([
      {
        content: "Register TypeScript import edge from src/a.ts to src/b.ts.",
        context: {
          from_node_id: "code:file:src/a.ts",
          metadata: {
            import_kind: "module",
          },
          relation: "imports",
          to_node_id: "code:file:src/b.ts",
        },
        project: "project-a",
        source: "extractor:typescript-imports",
        type: "code_edge",
      },
      {
        content: "Register TypeScript import edge from src/c.ts to src/b.ts.",
        context: {
          from_node_id: "code:file:src/c.ts",
          metadata: {
            import_kind: "module",
          },
          relation: "imports",
          to_node_id: "code:file:src/b.ts",
        },
        project: "project-a",
        source: "extractor:typescript-imports",
        type: "code_edge",
      },
    ]);
  });

  test("is idempotent for repeated extraction of the same input", () => {
    const input = {
      project: "project-a",
      projectRoot: "/workspace/project-a",
      root: "/workspace/project-a/src",
    } as const;
    const files = {
      "src/a.ts": 'import { b } from "./b";\n',
      "src/b.ts": 'export const b = 1;\n',
    } as const;

    const first = extractTypeScriptGraphFromFiles(input, files);
    const second = extractTypeScriptGraphFromFiles(input, files);

    expect(second).toEqual(first);
  });
});
