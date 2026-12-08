import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const RESTORED_MUSE_THREAD_TITLE = "Muse 派发（已恢复）";

/**
 * A Muse send used to append to a deleted thread without clearing the tombstone, so the
 * resulting dispatch and result stayed invisible in every sidebar. Restore only threads
 * that actually received a message after deletion; ordinary deleted threads stay deleted.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* sql<{ readonly thread_id: string; readonly latest_at: string }>`
    SELECT t.thread_id, MAX(m.created_at) AS latest_at
    FROM orchestration_v2_projection_threads AS t
    JOIN orchestration_v2_projection_messages AS m ON m.thread_id = t.thread_id
    WHERE t.deleted_at IS NOT NULL
      AND m.created_at > t.deleted_at
    GROUP BY t.thread_id
  `;

  for (const thread of threads) {
    yield* sql`
      UPDATE orchestration_v2_projection_threads
      SET deleted_at = NULL,
          title = ${RESTORED_MUSE_THREAD_TITLE},
          updated_at = ${thread.latest_at},
          payload_json = json_set(
            payload_json,
            '$.deletedAt', json('null'),
            '$.title', ${RESTORED_MUSE_THREAD_TITLE},
            '$.titleRenamed', json('true'),
            '$.updatedAt', ${thread.latest_at}
          )
      WHERE thread_id = ${thread.thread_id}
        AND deleted_at IS NOT NULL
    `;
    // The legacy projection may still hold the same thread; keep its row in step when present.
    yield* sql`
      UPDATE projection_threads
      SET deleted_at = NULL,
          title = ${RESTORED_MUSE_THREAD_TITLE},
          updated_at = ${thread.latest_at}
      WHERE thread_id = ${thread.thread_id}
        AND deleted_at IS NOT NULL
    `;
  }
});
