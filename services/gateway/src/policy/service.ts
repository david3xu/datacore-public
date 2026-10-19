import { readFileSync } from "node:fs";

import { ConfigurationError } from "@datacore/runtime-client";
import { isPlainJsonObject } from "@datacore/runtime-client/gateway-contracts";

export interface GatewayPolicyRule {
  readonly agents: readonly string[];
  readonly models: readonly string[];
  readonly providers: readonly string[];
  readonly ruleId: string;
}

export interface GatewayPolicyDocument {
  readonly defaultAction: "deny";
  readonly rules: readonly GatewayPolicyRule[];
}

export interface GatewayPolicyDecision {
  readonly decision: "allow" | "deny";
  readonly reason?: string;
  readonly ruleId: string;
}

function readStringArray(
  value: unknown,
  field: string,
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ConfigurationError(`${field} must be a non-empty array of strings.`);
  }
  const normalized = value.map((entry) => {
    if (typeof entry !== "string" || !entry.trim()) {
      throw new ConfigurationError(`${field} must contain only non-empty strings.`);
    }
    return entry.trim();
  });
  return normalized;
}

function normalizeRule(raw: unknown, index: number): GatewayPolicyRule {
  if (!isPlainJsonObject(raw)) {
    throw new ConfigurationError(`Policy rule ${index + 1} must be a JSON object.`);
  }

  const rawRuleId = raw.rule_id;
  if (typeof rawRuleId !== "string" || !rawRuleId.trim()) {
    throw new ConfigurationError(`Policy rule ${index + 1} must define rule_id.`);
  }

  return {
    agents: readStringArray(raw.agents, `rules[${index}].agents`),
    models: readStringArray(raw.models, `rules[${index}].models`),
    providers: readStringArray(raw.providers, `rules[${index}].providers`),
    ruleId: rawRuleId.trim(),
  };
}

function matches(values: readonly string[], candidate: string): boolean {
  return values.includes("*") || values.includes(candidate);
}

function normalizePolicyDocument(parsed: unknown): GatewayPolicyDocument {
  if (!isPlainJsonObject(parsed)) {
    throw new ConfigurationError("Gateway policy document must be a JSON object.");
  }

  const defaultAction = parsed.default_action;
  if (defaultAction !== "deny") {
    throw new ConfigurationError("Gateway policy default_action must be 'deny'.");
  }

  const rawRules = parsed.rules;
  if (!Array.isArray(rawRules)) {
    throw new ConfigurationError("Gateway policy must define a rules array.");
  }

  return {
    defaultAction,
    rules: rawRules.map((rule, index) => normalizeRule(rule, index)),
  };
}

export function loadPolicyDocumentFromJson(content: string): GatewayPolicyDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ConfigurationError("DATACORE_GATEWAY_POLICY_JSON must contain valid JSON.");
  }

  return normalizePolicyDocument(parsed);
}

export function loadPolicyDocument(path: string): GatewayPolicyDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new ConfigurationError("DATACORE_GATEWAY_POLICY_PATH must contain valid JSON.");
  }

  return normalizePolicyDocument(parsed);
}

export class GatewayPolicyEngine {
  constructor(private readonly document: GatewayPolicyDocument) {}

  ruleCount(): number {
    return this.document.rules.length;
  }

  evaluate(input: {
    readonly effectiveAgentId: string;
    readonly model: string;
    readonly provider: string;
  }): GatewayPolicyDecision {
    for (const rule of this.document.rules) {
      if (
        matches(rule.agents, input.effectiveAgentId) &&
        matches(rule.providers, input.provider) &&
        matches(rule.models, input.model)
      ) {
        return {
          decision: "allow",
          ruleId: rule.ruleId,
        };
      }
    }

    return {
      decision: "deny",
      reason: "provider_model_not_allowed",
      ruleId: "default-deny",
    };
  }
}
