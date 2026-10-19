# Ops Monitoring

Use this directory for **ops-owned observability assets** that support the
running product without becoming deploy adapter code or user-facing
commands.

Examples that belong here:

- dashboard definitions
- alert rules
- observability runbooks or inventories
- monitoring templates consumed by operators

Monitoring logic that becomes product behavior or package API should stay
with the owning service or package instead.
