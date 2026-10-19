import { createHash } from "node:crypto";
import { accessSync, constants, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { MCP_PATH } from "../../../platform/contracts/endpoints.js";

const APPROVED_AZ_CLI_PATHS = new Set(["/opt/homebrew/bin/az", "/usr/local/bin/az"]);
const APPROVED_PROXY_IMPLEMENTATION_SHA256 =
  "8fe3d1a1f8e330f76b28810b99414bbe52ae0881c59d702e20c303e5dad4861e";
const APPROVED_PROXY_SPECIFIER = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../../packages/workspace-tooling/mcp-stdio-http-proxy",
);

interface StdioBridgeAudit {
  readonly issues: readonly string[];
  readonly runtimeUrl?: string;
}

export function inspectAzureKeyVaultStdioBridge(
  server: Record<string, unknown>,
  isExecutable: (path: string) => boolean = hasExecutableAccess,
): StdioBridgeAudit {
  const issues: string[] = [];
  const command = typeof server.command === "string" ? server.command.trim() : undefined;

  if (!command || !isAbsolute(command)) {
    return {
      issues: ["stdio Datacore servers require an absolute launcher command."],
    };
  }

  const rawArgs = server.args;
  const hasArrayArgs = Array.isArray(rawArgs);
  const args: readonly unknown[] = hasArrayArgs ? rawArgs : [];
  const toolBundleArgs = args.filter(
    (argument): argument is string =>
      typeof argument === "string" && argument.startsWith("--tool-bundle="),
  );
  if (!hasArrayArgs || args.some((argument) => typeof argument !== "string")) {
    issues.push("stdio Datacore servers must provide args as an array of strings.");
  }
  if (toolBundleArgs.length !== 1 || toolBundleArgs[0] !== "--tool-bundle=front_door") {
    issues.push('stdio Datacore servers must request the "front_door" tool bundle exactly once.');
  }

  let launcher: string;
  try {
    accessSync(command, constants.R_OK | constants.X_OK);
    launcher = readFileSync(command, "utf8");
  } catch {
    return {
      issues: [...issues, "stdio Datacore launcher must exist and be readable/executable."],
    };
  }

  if (!/^#!\/bin\/sh\r?\n/.test(launcher)) {
    issues.push('stdio Datacore launcher must use the "#!/bin/sh" interpreter.');
  }

  const statements = launcher
    .replace(/\\\r?\n[\t ]*/g, " ")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/[\t ]+/g, " "))
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const runtimeAssignment = statements[1]?.match(
    /^export DATACORE_RUNTIME_URL=["']([^"'\r\n]+)["']$/,
  );
  const tokenAssignment = statements[2]?.match(
    /^export DATACORE_RUNTIME_BEARER_TOKEN="\$\((\/(?:[^\s/]+\/)*az) keyvault secret show --vault-name example-vault --name DATACORE-RUNTIME-HTTP-API-KEY --query value -o tsv --only-show-errors\)"$/,
  );
  const emptyGuard =
    statements[3] === 'if [ -z "$DATACORE_RUNTIME_BEARER_TOKEN" ]; then' &&
    statements[4] ===
      "printf '%s\\n' 'datacore-codex-mcp: Azure Key Vault returned an empty Runtime credential' >&2" &&
    statements[5] === "exit 1" &&
    statements[6] === "fi";
  const execMatch = statements[7]?.match(
    /^exec (\/(?:[^\s]+\/)*bun) (\/(?:[^\s]+\/)*datacore-hosted-mcp-bridge\.ts) "\$@"$/,
  );
  const approvedBunPath = join(homedir(), ".bun", "bin", "bun");
  let approvedExecutablesAvailable = false;
  if (
    tokenAssignment?.[1] &&
    APPROVED_AZ_CLI_PATHS.has(tokenAssignment[1]) &&
    execMatch?.[1] === approvedBunPath
  ) {
    approvedExecutablesAvailable =
      isExecutable(tokenAssignment[1]) && isExecutable(approvedBunPath);
  }
  const exactLauncherShape =
    statements.length === 8 &&
    statements[0] === "set -eu" &&
    runtimeAssignment !== null &&
    tokenAssignment !== null &&
    tokenAssignment?.[1] !== undefined &&
    APPROVED_AZ_CLI_PATHS.has(tokenAssignment[1]) &&
    emptyGuard &&
    execMatch !== null &&
    execMatch?.[1] === approvedBunPath &&
    approvedExecutablesAvailable;
  const runtimeBase = runtimeAssignment?.[1]?.replace(/\/+$/, "");
  const bridgePath = execMatch?.[2];

  if (!exactLauncherShape) {
    issues.push(
      "stdio Datacore launcher must use the approved Azure Key Vault wrapper sequence without extra commands or credential overrides.",
    );
  }
  if (!runtimeBase) {
    issues.push("stdio Datacore launcher must set DATACORE_RUNTIME_URL explicitly.");
  }
  if (!bridgePath) {
    issues.push("stdio Datacore launcher must execute the hosted MCP bridge.");
  } else {
    try {
      const bridge = readFileSync(bridgePath, "utf8");
      const forwardsRuntimeAuth = inspectHostedBridgeSource(bridge, bridgePath);
      if (!forwardsRuntimeAuth) {
        issues.push(
          "hosted MCP bridge must preserve the approved Runtime proxy program and forward the configured URL, bearer token, and tool bundle.",
        );
      }
    } catch {
      issues.push("stdio Datacore hosted MCP bridge and approved proxy implementation must be readable.");
    }
  }

  let runtimeUrl: string | undefined;
  if (runtimeBase) {
    try {
      const parsedBase = new URL(runtimeBase);
      if (
        parsedBase.protocol !== "https:" ||
        parsedBase.pathname !== "/" ||
        parsedBase.search ||
        parsedBase.hash ||
        parsedBase.username ||
        parsedBase.password
      ) {
        issues.push(
          "stdio Azure Runtime base URL must be an HTTPS origin without credentials or path.",
        );
      } else {
        runtimeUrl = `${parsedBase.origin}${MCP_PATH}`;
      }
    } catch {
      issues.push("stdio Datacore launcher must set DATACORE_RUNTIME_URL to a valid HTTPS origin.");
    }
  }

  return {
    issues,
    ...(runtimeUrl ? { runtimeUrl } : {}),
  };
}

function hasExecutableAccess(path: string): boolean {
  try {
    accessSync(path, constants.R_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function inspectHostedBridgeSource(source: string, fileName: string): boolean {
  const parsed = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

  const topLevelVariables = new Map<string, ts.VariableDeclaration[]>();
  const proxyImports: ts.ImportDeclaration[] = [];
  const proxyCalls: ts.CallExpression[] = [];
  const declarationsByName = new Map<string, number>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      declarationsByName.set(name, (declarationsByName.get(name) ?? 0) + 1);
      if (node.parent.parent.parent === parsed) {
        const entries = topLevelVariables.get(name) ?? [];
        entries.push(node);
        topLevelVariables.set(name, entries);
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      declarationsByName.set(node.name.text, (declarationsByName.get(node.name.text) ?? 0) + 1);
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings;
      if (
        node.moduleSpecifier.text.endsWith("/packages/workspace-tooling/mcp-stdio-http-proxy") &&
        bindings &&
        ts.isNamedImports(bindings) &&
        bindings.elements.some(
          (element) =>
            element.name.text === "runStdioHttpMcpProxy" && element.propertyName === undefined,
        )
      ) {
        proxyImports.push(node);
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "runStdioHttpMcpProxy") {
      proxyCalls.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);

  if (parsed.statements.length !== 8 || proxyImports.length !== 1) return false;
  const proxyImport = proxyImports[0];
  if (!proxyImport || parsed.statements[0] !== proxyImport) return false;
  if (!isApprovedProxyImplementation(proxyImport)) return false;
  const parserStatement = parsed.statements[1];
  if (
    !parserStatement ||
    !ts.isFunctionDeclaration(parserStatement) ||
    parserStatement.name?.text !== "parseToolBundle"
  ) {
    return false;
  }
  for (const [index, name] of ["argv", "base", "token"].entries()) {
    const statement = parsed.statements[index + 2];
    if (!statement || !ts.isVariableStatement(statement)) return false;
    const declaration = statement.declarationList.declarations[0];
    if (
      statement.declarationList.declarations.length !== 1 ||
      !declaration ||
      !ts.isIdentifier(declaration.name) ||
      declaration.name.text !== name
    ) return false;
  }
  const urlGuard = parsed.statements[5];
  const tokenGuard = parsed.statements[6];
  if (
    !urlGuard ||
    !isMissingValueGuard(
      urlGuard,
      "base",
      "datacore-hosted-mcp-bridge: DATACORE_RUNTIME_URL is required",
    ) ||
    !tokenGuard ||
    !isMissingValueGuard(
      tokenGuard,
      "token",
      "datacore-hosted-mcp-bridge: DATACORE_RUNTIME_BEARER_TOKEN is required",
    )
  ) {
    return false;
  }

  const expectedVariables: Record<string, string> = {
    argv: "process.argv.slice(2)",
    base: '(process.env.DATACORE_RUNTIME_URL??"").trim().replace(/\\/+$/,"")',
    token: '(process.env.DATACORE_RUNTIME_BEARER_TOKEN??"").trim()',
  };
  for (const [name, expectedInitializer] of Object.entries(expectedVariables)) {
    const declarations = topLevelVariables.get(name) ?? [];
    if (declarations.length !== 1 || declarationsByName.get(name) !== 1) return false;
    const initializer = declarations[0]?.initializer;
    if (!initializer || compactNodeText(initializer) !== expectedInitializer) return false;
  }

  const toolBundleParser = parsed.statements.filter(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === "parseToolBundle",
  );
  if (toolBundleParser.length !== 1 || declarationsByName.get("parseToolBundle") !== 1) return false;
  const parser = toolBundleParser[0];
  if (!parser) return false;
  if (
    parser.parameters.length !== 1 ||
    parser.parameters[0]?.name.getText(parsed) !== "argv" ||
    !parser.body ||
    compactNodeText(parser.body) !==
      '{for(constargofargv){if(arg.startsWith("--tool-bundle="))returnarg.slice("--tool-bundle=".length);}return"";}'
  ) {
    return false;
  }

  if (proxyCalls.length !== 1) return false;
  const proxyCall = proxyCalls[0];
  if (!proxyCall) return false;
  const argument = proxyCall.arguments[0];
  if (!argument || !ts.isObjectLiteralExpression(argument) || argument.properties.length !== 3) {
    return false;
  }
  const properties = new Map<string, ts.Expression>();
  for (const property of argument.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) return false;
    if (properties.has(property.name.text)) return false;
    properties.set(property.name.text, property.initializer);
  }
  const bearerToken = properties.get("bearerToken");
  const runtimeMcpUrl = properties.get("runtimeMcpUrl");
  const toolBundle = properties.get("toolBundle");
  if (!bearerToken || !ts.isIdentifier(bearerToken) || bearerToken.text !== "token") return false;
  if (
    !runtimeMcpUrl ||
    !ts.isTemplateExpression(runtimeMcpUrl) ||
    runtimeMcpUrl.head.text !== "" ||
    runtimeMcpUrl.templateSpans.length !== 1
  ) {
    return false;
  }
  const runtimeUrlSpan = runtimeMcpUrl.templateSpans[0];
  if (
    !runtimeUrlSpan ||
    runtimeUrlSpan.expression.getText(parsed) !== "base" ||
    runtimeUrlSpan.literal.text !== MCP_PATH
  ) {
    return false;
  }
  if (!toolBundle || !ts.isCallExpression(toolBundle)) return false;
  const toolBundleArgument = toolBundle.arguments[0];
  if (
    !ts.isIdentifier(toolBundle.expression) ||
    toolBundle.expression.text !== "parseToolBundle" ||
    toolBundle.arguments.length !== 1 ||
    !toolBundleArgument ||
    !ts.isIdentifier(toolBundleArgument) ||
    toolBundleArgument.text !== "argv"
  ) {
    return false;
  }

  const finalStatement = parsed.statements[7];
  if (!finalStatement || !ts.isExpressionStatement(finalStatement)) return false;
  const processExit = finalStatement.expression;
  if (!ts.isCallExpression(processExit) || processExit.arguments.length !== 1) return false;
  const processExitArgument = processExit.arguments[0];
  if (
    compactNodeText(processExit.expression) !== "process.exit" ||
    !processExitArgument ||
    !ts.isAwaitExpression(processExitArgument) ||
    processExitArgument.expression !== proxyCall
  ) {
    return false;
  }

  return true;
}

function isMissingValueGuard(node: ts.Node, variableName: string, message: string): boolean {
  if (!ts.isIfStatement(node) || node.elseStatement) return false;
  const condition = node.expression;
  if (
    !ts.isPrefixUnaryExpression(condition) ||
    condition.operator !== ts.SyntaxKind.ExclamationToken ||
    !ts.isIdentifier(condition.operand) ||
    condition.operand.text !== variableName ||
    !ts.isBlock(node.thenStatement) ||
    node.thenStatement.statements.length !== 2
  ) {
    return false;
  }

  const logStatement = node.thenStatement.statements[0];
  const exitStatement = node.thenStatement.statements[1];
  if (!logStatement || !ts.isExpressionStatement(logStatement)) return false;
  const logCall = logStatement.expression;
  if (!ts.isCallExpression(logCall) || logCall.arguments.length !== 1) return false;
  const logTarget = logCall.expression;
  const logArgument = logCall.arguments[0];
  if (
    !ts.isPropertyAccessExpression(logTarget) ||
    logTarget.name.text !== "error" ||
    !ts.isIdentifier(logTarget.expression) ||
    logTarget.expression.text !== "console" ||
    !logArgument ||
    !ts.isStringLiteral(logArgument) ||
    logArgument.text !== message ||
    !exitStatement ||
    !ts.isExpressionStatement(exitStatement) ||
    !ts.isCallExpression(exitStatement.expression)
  ) {
    return false;
  }

  const exitCall = exitStatement.expression;
  return (
    compactNodeText(exitCall.expression) === "process.exit" &&
    exitCall.arguments.length === 1 &&
    exitCall.arguments[0]?.getText() === "1"
  );
}

function isApprovedProxyImplementation(declaration: ts.ImportDeclaration): boolean {
  if (!ts.isStringLiteral(declaration.moduleSpecifier)) return false;
  if (declaration.moduleSpecifier.text !== APPROVED_PROXY_SPECIFIER) return false;

  const entrypointPath = realpathSync(`${APPROVED_PROXY_SPECIFIER}.ts`);
  const entrypoint = ts.createSourceFile(
    entrypointPath,
    readFileSync(entrypointPath, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  if (entrypoint.statements.length !== 1) return false;
  const exportStatement = entrypoint.statements[0];
  const exportClause =
    exportStatement && ts.isExportDeclaration(exportStatement)
      ? exportStatement.exportClause
      : undefined;
  const exportsOnlyProxyEntrypoint =
    exportClause !== undefined &&
    ts.isNamedExports(exportClause) &&
    exportClause.elements.length === 1 &&
    exportClause.elements[0]?.propertyName === undefined &&
    exportClause.elements[0]?.name.text === "runStdioHttpMcpProxy";
  if (
    !exportStatement ||
    !ts.isExportDeclaration(exportStatement) ||
    !exportsOnlyProxyEntrypoint ||
    !exportStatement.moduleSpecifier ||
    !ts.isStringLiteral(exportStatement.moduleSpecifier) ||
    exportStatement.moduleSpecifier.text !== "./src/mcp-stdio-http-proxy/index.ts"
  ) {
    return false;
  }

  const implementationPath = realpathSync(
    resolve(dirname(entrypointPath), exportStatement.moduleSpecifier.text),
  );
  const implementation = readFileSync(implementationPath, "utf8");
  const fingerprint = createHash("sha256").update(implementation).digest("hex");
  return fingerprint === APPROVED_PROXY_IMPLEMENTATION_SHA256;
}

function compactNodeText(node: ts.Node): string {
  return node.getText().replace(/\s+/g, "");
}
