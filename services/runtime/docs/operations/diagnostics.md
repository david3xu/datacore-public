# Diagnostics Bundle

`datacore diagnose` creates one redacted `tar.gz` bundle for support.
Run it where you want the archive written:

```bash
datacore diagnose
```

Optional flags:

- `--output=<path>` writes the archive to an explicit location.
- `--event-limit=<n>` changes how many recent events are sampled.
- `--log-lines=<n>` changes how many log lines are included.
- `--log-file=<path>` overrides `DATACORE_LOG_FILE`.

The bundle contains one top-level directory with these files:

| File | Contents | Redaction rule |
| --- | --- | --- |
| `manifest.json` | Bundle timestamp, file list, redaction summary | No customer payloads. |
| `runtime-identity.json` | Service name, version, schema version, backends, default project, HTTP port | No secrets. |
| `health.json` | `/health`-equivalent liveness snapshot | No secrets. |
| `ready.json` | `/ready`-equivalent readiness snapshot | No secrets. |
| `env.masked.json` | Relevant env var keys for Datacore and model providers | Values are replaced with `<masked len=<n> sha256=<digest>>`. |
| `events.sample.redacted.json` | Recent event metadata sample | `content` is replaced with `{redacted:true,length,sha256}`. `context` keeps only top-level keys plus a hash of the serialized value. |
| `log-tail.redacted.json` | Tail of the configured JSON log file | Secret-bearing values are replaced with descriptors. Strings containing any configured secret or sampled event content are redacted even if the field name is not known in advance. |

Field-level rules:

- Secret values are never emitted verbatim for `DATACORE_HTTP_API_KEY`,
  `DATACORE_ENCRYPTION_KEY`, `POSTGRES_PASSWORD`,
  `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or Azure OpenAI keys.
- Event `content` is never emitted verbatim.
- Event `context` values are never emitted verbatim.
- Log fields named `content`, `summary`, `prompt`, `authorization`,
  `token`, `*_key`, or `*_password` are always redacted.
- Any log string containing a known secret or sampled event content is
  redacted even if its field name is generic like `detail` or
  `message`.

This is designed for vendor support handoff: enough shape to diagnose
configuration, readiness, and recent activity, without shipping raw
customer prompts, notes, or secrets.
