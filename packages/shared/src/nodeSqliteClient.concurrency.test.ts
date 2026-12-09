// @effect-diagnostics nodeBuiltinImport:off -- Concurrency tests exercise the real SQLite worker boundary.
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqliteClient from "./nodeSqliteClient.ts";

const WINDOWS = 8;
const TASKS_PER_WINDOW = 25;
const TOTAL_TASKS = WINDOWS * TASKS_PER_WINDOW;

const layer = (filename: string) =>
  SqliteClient.layer({ filename, writerWorker: true, readerWorker: true });

const openDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-sqlite-concurrent-" });
  const filename = path.join(directory, "statev2.sqlite");
  return { filename, directory };
});

const createSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`PRAGMA journal_mode = WAL`;
  yield* sql`PRAGMA synchronous = NORMAL`;
  yield* sql`PRAGMA busy_timeout = 5000`;
  yield* sql`
    CREATE TABLE tasks(
      id TEXT PRIMARY KEY,
      window_id TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE task_events(
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      status TEXT NOT NULL
    )
  `;
});

const taskId = (window: number, task: number) => `window-${window}:task-${task}`;

const lifecycle = (window: number, task: number, hold = false) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = taskId(window, task);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`INSERT INTO tasks VALUES (${id}, ${`window-${window}`}, 'queued', ${task})`;
        yield* sql`UPDATE tasks SET status = 'running', updated_at = updated_at + 1 WHERE id = ${id}`;
        yield* sql`INSERT INTO task_events VALUES (${`${id}:event`}, ${id}, 'running')`;
        if (hold) {
          // A CPU-bound write transaction keeps the writer lock while the peer client waits.
          yield* sql`
            WITH RECURSIVE spin(x) AS (
              SELECT 1 UNION ALL SELECT x + 1 FROM spin WHERE x < 20000
            ) SELECT COUNT(*) FROM spin
          `;
        }
        yield* sql`UPDATE tasks SET status = 'completed', updated_at = updated_at + 1 WHERE id = ${id}`;
      }),
    );
  });

const twoClientsWrite = (window: number, filename: string) => {
  const program = Effect.forEach(
    Array.from({ length: TASKS_PER_WINDOW }, (_, task) => task),
    (task) => lifecycle(window, task, task % 5 === 0),
    { concurrency: 8 },
  );
  return Effect.scoped(program.pipe(Effect.provide(layer(filename))));
};

const verify = (filename: string, expectedTasks: number, expectedEvents: number) =>
  Effect.sync(() => {
    const database = new NodeSqlite.DatabaseSync(filename, { readOnly: true });
    try {
      database.exec("PRAGMA busy_timeout = 5000");
      const tasks = database.prepare("SELECT COUNT(*) AS count FROM tasks").get() as {
        readonly count: number;
      };
      const completed = database
        .prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'completed'")
        .get() as { readonly count: number };
      const events = database.prepare("SELECT COUNT(*) AS count FROM task_events").get() as {
        readonly count: number;
      };
      const integrity = database.prepare("PRAGMA integrity_check").get() as {
        readonly integrity_check: string;
      };
      const journal = database.prepare("PRAGMA journal_mode").get() as {
        readonly journal_mode: string;
      };
      const busyTimeout = database.prepare("PRAGMA busy_timeout").get() as {
        readonly timeout: number;
      };
      return {
        tasks: tasks.count,
        completed: completed.count,
        events: events.count,
        integrity: integrity.integrity_check,
        journal: journal.journal_mode,
        busyTimeout: busyTimeout.timeout,
        expectedTasks,
        expectedEvents,
      };
    } finally {
      database.close();
    }
  });

it.effect("serializes concurrent queued, running and completed writes from every window", () =>
  Effect.gen(function* () {
    const { filename } = yield* openDatabase;
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* createSchema;
        const sql = yield* SqlClient.SqlClient;
        yield* Effect.forEach(
          Array.from({ length: WINDOWS }, (_, window) => window),
          (window) =>
            Effect.forEach(
              Array.from({ length: TASKS_PER_WINDOW }, (_, task) => task),
              (task) => lifecycle(window, task),
              { concurrency: 25 },
            ),
          { concurrency: WINDOWS },
        );
        const row = yield* sql<{ readonly integrity_check: string }>`PRAGMA integrity_check`;
        assert.equal(row[0]?.integrity_check, "ok");
      }).pipe(Effect.provide(layer(filename))),
    );

    const result = yield* verify(filename, TOTAL_TASKS, TOTAL_TASKS);
    assert.equal(result.tasks, TOTAL_TASKS);
    assert.equal(result.completed, TOTAL_TASKS);
    assert.equal(result.events, TOTAL_TASKS);
    assert.equal(result.integrity, "ok");
    assert.equal(result.journal.toLowerCase(), "wal");
    assert.equal(result.busyTimeout, 5000);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("lets two independent writer connections queue without losing or corrupting tasks", () =>
  Effect.gen(function* () {
    const { filename } = yield* openDatabase;
    yield* Effect.scoped(createSchema.pipe(Effect.provide(layer(filename))));
    yield* Effect.all([twoClientsWrite(0, filename), twoClientsWrite(1, filename)], {
      concurrency: 2,
    });

    const result = yield* verify(filename, TASKS_PER_WINDOW * 2, TASKS_PER_WINDOW * 2);
    assert.equal(result.tasks, TASKS_PER_WINDOW * 2);
    assert.equal(result.completed, TASKS_PER_WINDOW * 2);
    assert.equal(result.events, TASKS_PER_WINDOW * 2);
    assert.equal(result.integrity, "ok");
    assert.equal(result.journal.toLowerCase(), "wal");
    assert.equal(result.busyTimeout, 5000);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("rolls back a failed multi-step task lifecycle without leaking partial rows", () =>
  Effect.gen(function* () {
    const { filename } = yield* openDatabase;
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* createSchema;
        const sql = yield* SqlClient.SqlClient;
        const failures = yield* Effect.forEach(
          Array.from({ length: 30 }, (_, index) => index),
          (index) =>
            Effect.gen(function* () {
              const id = `failed-${index}`;
              return yield* sql
                .withTransaction(
                  Effect.gen(function* () {
                    yield* sql`INSERT INTO tasks VALUES (${id}, 'failed-window', 'queued', ${index})`;
                    yield* sql`INSERT INTO task_events VALUES (${`${id}:event`}, ${id}, 'queued')`;
                    return yield* Effect.fail("simulated provider failure");
                  }),
                )
                .pipe(Effect.flip);
            }),
          { concurrency: 15 },
        );
        assert.deepEqual(
          failures,
          Array.from({ length: 30 }, () => "simulated provider failure"),
        );

        yield* Effect.forEach(
          Array.from({ length: 30 }, (_, index) => index),
          (index) => lifecycle(2, index),
          { concurrency: 15 },
        );
      }).pipe(Effect.provide(layer(filename))),
    );

    const result = yield* verify(filename, 30, 30);
    assert.equal(result.tasks, 30);
    assert.equal(result.completed, 30);
    assert.equal(result.events, 30);
    assert.equal(result.integrity, "ok");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
