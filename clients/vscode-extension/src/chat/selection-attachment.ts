import { TextEncoder } from "node:util";
import * as vscode from "vscode";

import { CONFIG_SECTION } from "../shared/config";

// Canonical definition of the selected-text attachment bound. This is the only
// place that reads the attachment-limit settings and the only place that
// computes UTF-8 byte length, so the bound is never scattered as literals.

const MAX_LINES_SETTING = "selectionAttachmentMaxLines";
const MAX_BYTES_SETTING = "selectionAttachmentMaxBytes";

export interface SelectionLimits {
  readonly maxLines: number;
  readonly maxBytes: number;
}

export type SelectionLimitsResult =
  | { readonly kind: "ok"; readonly limits: SelectionLimits }
  | { readonly kind: "invalid-config"; readonly detail: string };

export interface SelectionMetrics {
  readonly lineCount: number;
  readonly byteCount: number;
}

function readPositiveInteger(
  config: vscode.WorkspaceConfiguration,
  key: string,
): number | undefined {
  const value = config.get<number>(key);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return undefined;
  }
  return value;
}

// Reads and validates the configured attachment bound. The default values live
// in package.json; this helper only enforces that the effective values are
// positive integers, and reports a configuration error otherwise so the UI can
// disable attachment.
export function readSelectionLimits(): SelectionLimitsResult {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const maxLines = readPositiveInteger(config, MAX_LINES_SETTING);
  if (maxLines === undefined) {
    return {
      kind: "invalid-config",
      detail: `${CONFIG_SECTION}.${MAX_LINES_SETTING} must be a positive integer.`,
    };
  }
  const maxBytes = readPositiveInteger(config, MAX_BYTES_SETTING);
  if (maxBytes === undefined) {
    return {
      kind: "invalid-config",
      detail: `${CONFIG_SECTION}.${MAX_BYTES_SETTING} must be a positive integer.`,
    };
  }
  return { kind: "ok", limits: { maxLines, maxBytes } };
}

// UTF-8 byte length of the selected text. Byte size is measured here, not from
// the JavaScript character count, so multibyte content is bounded correctly.
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function isWithinLimits(metrics: SelectionMetrics, limits: SelectionLimits): boolean {
  return metrics.lineCount <= limits.maxLines && metrics.byteCount <= limits.maxBytes;
}
