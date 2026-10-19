import type { Pool } from "pg";
import type { CreateAgentRecordInput, StoredAgentCredential, StoredAgentRecord } from "../contract.js";
import { TransientError } from "../../../platform/errors/index.js";
import { databaseMessage } from "../../shared/postgres-errors.js";
import { mapAgentCredentialRow, mapAgentRow, type AgentRow } from "./rows.js";

export class PostgresAgents {
  constructor(private readonly pool: Pool) {}

  async findActiveAgentById(agentId: string): Promise<StoredAgentRecord | null> {
    try {
      const result = await this.pool.query<AgentRow>(
        `SELECT agent_id, token_digest, digest_version, scopes, created_at, expires_at, revoked_at
           FROM agents
          WHERE agent_id = $1
            AND revoked_at IS NULL
          ORDER BY created_at DESC, id DESC
          LIMIT 1`,
        [agentId],
      );
      return result.rows[0] ? mapAgentRow(result.rows[0]) : null;
    } catch (error) {
      throw new TransientError("Failed to read agent from Postgres.", {
        message: databaseMessage(error),
      });
    }
  }

  async findActiveAgentByTokenDigest(
    tokenDigest: string,
  ): Promise<StoredAgentCredential | null> {
    try {
      const result = await this.pool.query<AgentRow>(
        `SELECT agent_id, token_digest, digest_version, scopes, created_at, expires_at, revoked_at
           FROM agents
          WHERE token_digest = $1
            AND revoked_at IS NULL
          LIMIT 1`,
        [tokenDigest],
      );
      return result.rows[0] ? mapAgentCredentialRow(result.rows[0]) : null;
    } catch (error) {
      throw new TransientError("Failed to read agent credential from Postgres.", {
        message: databaseMessage(error),
      });
    }
  }

  async createAgent(input: CreateAgentRecordInput): Promise<StoredAgentRecord> {
    try {
      const result = await this.pool.query<AgentRow>(
        `INSERT INTO agents (agent_id, token_digest, digest_version, scopes, expires_at)
         VALUES ($1, $2, $3, $4::text[], $5::timestamptz)
         RETURNING agent_id, token_digest, digest_version, scopes, created_at, expires_at, revoked_at`,
        [input.agentId, input.tokenDigest, input.digestVersion, [...input.scopes], input.expiresAt ?? null],
      );
      return mapAgentRow(result.rows[0]!);
    } catch (error) {
      throw new TransientError("Failed to create agent in Postgres.", {
        message: databaseMessage(error),
      });
    }
  }

  async revokeAgent(agentId: string): Promise<StoredAgentRecord | null> {
    try {
      const result = await this.pool.query<AgentRow>(
        `UPDATE agents
            SET revoked_at = now()
          WHERE id = (
            SELECT id
              FROM agents
             WHERE agent_id = $1
               AND revoked_at IS NULL
             ORDER BY created_at DESC, id DESC
             LIMIT 1
          )
          RETURNING agent_id, token_digest, digest_version, scopes, created_at, expires_at, revoked_at`,
        [agentId],
      );
      return result.rows[0] ? mapAgentRow(result.rows[0]) : null;
    } catch (error) {
      throw new TransientError("Failed to revoke agent in Postgres.", {
        message: databaseMessage(error),
      });
    }
  }

  async listAgents(includeRevoked: boolean): Promise<readonly StoredAgentRecord[]> {
    try {
      const result = await this.pool.query<AgentRow>(
        `SELECT agent_id, token_digest, digest_version, scopes, created_at, expires_at, revoked_at
           FROM agents
          ${includeRevoked ? "" : "WHERE revoked_at IS NULL"}
          ORDER BY created_at DESC, id DESC`,
      );
      return result.rows.map(mapAgentRow);
    } catch (error) {
      throw new TransientError("Failed to list agents from Postgres.", {
        message: databaseMessage(error),
      });
    }
  }
}
