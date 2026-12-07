import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import migration, {
  RESTORED_MUSE_THREAD_TITLE,
} from "./131_RestoreMuseDispatchedDeletedThreads.ts";

const layer = NodeSqliteClient.layer({ filename: ":memory:" });

it.effect("restores only deleted threads that received a message after deletion", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE orchestration_v2_projection_threads (
        thread_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        deleted_at TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE orchestration_v2_projection_messages (
        thread_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE projection_threads (
        thread_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        deleted_at TEXT,
        updated_at TEXT NOT NULL
      )
    `;

    const target = "thread:muse-deleted";
    const targetDeletedAt = "2026-12-06T15:29:51.535Z";
    const targetLatestMessage = "2026-12-07T07:58:48.239Z";
    const ordinary = "thread:ordinary-deleted";
    const ordinaryDeletedAt = "2026-12-06T15:00:00.000Z";
    const active = "thread:active";
    const deletedWithoutMessages = "thread:deleted-without-messages";

    yield* sql`
      INSERT INTO orchestration_v2_projection_threads
        (thread_id, title, deleted_at, updated_at, payload_json)
      VALUES
        (${target}, 'Deleted thread', ${targetDeletedAt}, ${targetDeletedAt},
          ${JSON.stringify({ title: "Deleted thread", deletedAt: targetDeletedAt, updatedAt: targetDeletedAt })}),
        (${ordinary}, 'Deleted thread', ${ordinaryDeletedAt}, ${ordinaryDeletedAt},
          ${JSON.stringify({ title: "Deleted thread", deletedAt: ordinaryDeletedAt, updatedAt: ordinaryDeletedAt })}),
        (${active}, 'Active thread', NULL, ${targetDeletedAt},
          ${JSON.stringify({ title: "Active thread", deletedAt: null, updatedAt: targetDeletedAt })}),
        (${deletedWithoutMessages}, 'Deleted thread', ${ordinaryDeletedAt}, ${ordinaryDeletedAt},
          ${JSON.stringify({ title: "Deleted thread", deletedAt: ordinaryDeletedAt, updatedAt: ordinaryDeletedAt })})
    `;
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages (thread_id, created_at)
      VALUES
        (${target}, '2026-12-07T07:56:13.094Z'),
        (${target}, ${targetLatestMessage}),
        (${ordinary}, '2026-12-06T14:00:00.000Z'),
        (${active}, '2026-12-07T08:00:00.000Z')
    `;
    yield* sql`
      INSERT INTO projection_threads (thread_id, title, deleted_at, updated_at)
      VALUES (${target}, 'Deleted thread', ${targetDeletedAt}, ${targetDeletedAt})
    `;

    yield* migration;

    const repaired = yield* sql<{
      readonly deleted_at: string | null;
      readonly title: string;
      readonly updated_at: string;
      readonly payload_json: string;
    }>`
      SELECT deleted_at, title, updated_at, payload_json
      FROM orchestration_v2_projection_threads
      WHERE thread_id = ${target}
    `;
    assert.isNull(repaired[0]!.deleted_at);
    assert.equal(repaired[0]!.title, RESTORED_MUSE_THREAD_TITLE);
    assert.equal(repaired[0]!.updated_at, targetLatestMessage);
    const payloadFields = yield* sql<{
      readonly deletedAt: unknown;
      readonly titleRenamedType: string;
      readonly title: string;
    }>`
      SELECT
        json_extract(payload_json, '$.deletedAt') AS deletedAt,
        json_type(payload_json, '$.titleRenamed') AS titleRenamedType,
        json_extract(payload_json, '$.title') AS title
      FROM orchestration_v2_projection_threads
      WHERE thread_id = ${target}
    `;
    assert.isNull(payloadFields[0]!.deletedAt);
    assert.equal(payloadFields[0]!.titleRenamedType, "true");
    assert.equal(payloadFields[0]!.title, RESTORED_MUSE_THREAD_TITLE);

    const legacy = yield* sql<{ readonly deleted_at: string | null; readonly title: string }>`
      SELECT deleted_at, title FROM projection_threads WHERE thread_id = ${target}
    `;
    assert.isNull(legacy[0]!.deleted_at);
    assert.equal(legacy[0]!.title, RESTORED_MUSE_THREAD_TITLE);

    const untouched = yield* sql<{
      readonly thread_id: string;
      readonly deleted_at: string | null;
      readonly title: string;
    }>`
      SELECT thread_id, deleted_at, title
      FROM orchestration_v2_projection_threads
      WHERE thread_id IN (${ordinary}, ${active}, ${deletedWithoutMessages})
      ORDER BY thread_id
    `;
    const byId = new Map(untouched.map((row) => [row.thread_id, row]));
    assert.isNotNull(byId.get(ordinary)!.deleted_at);
    assert.equal(byId.get(ordinary)!.title, "Deleted thread");
    assert.isNull(byId.get(active)!.deleted_at);
    assert.equal(byId.get(active)!.title, "Active thread");
    assert.isNotNull(byId.get(deletedWithoutMessages)!.deleted_at);
  }).pipe(Effect.provide(layer)),
);
