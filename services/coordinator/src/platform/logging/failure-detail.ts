// Builds a secret-redacted detail string for executor failures.
import {
  collectLogSecretsFromEnv,
  redactLiteralSecrets,
} from "@datacore/workspace-tooling/secret-redaction";

const MAX_FAILURE_DETAIL_LENGTH = 2000;

interface FailureDetailInput {
  readonly env?: NodeJS.ProcessEnv;
  readonly preferredDetail?: string;
  readonly stderr: string;
  readonly stdout: string;
}

export function sanitizeExecutionFailureDetail({
  env = process.env,
  preferredDetail,
  stderr,
  stdout,
}: FailureDetailInput): string | undefined {
  const detail = preferredDetail ||
    (stderr.trim() || stdout.trim()).slice(0, MAX_FAILURE_DETAIL_LENGTH);
  return detail.length > 0
    ? redactLiteralSecrets(detail, collectLogSecretsFromEnv(env))
    : undefined;
}
