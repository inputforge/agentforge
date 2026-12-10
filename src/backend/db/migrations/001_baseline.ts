import type { Migration } from "../migrator.ts";

/**
 * The whole schema, app-scoped: one database under Electron's userData holds every project.
 *
 * Hard cutover from the ticket/agent model to threads and tasks — nothing upgrades into this
 * file from an older schema.
 *
 * Notes that still matter:
 * - Everything hangs off `projects` through `ON DELETE CASCADE`, so forgetting a project is
 *   one DELETE. `foreign_keys` is per-connection; database.ts turns it on.
 * - `threads.chat_state` is the serialised conversation (ThreadChatState). Opaque to SQL.
 * - `integration_configs.scope` is '' for the global scope or a project id. Not an FK:
 *   SQLite cannot put a nullable FK in a usable primary key, so project removal clears
 *   its rows explicitly.
 */
export default {
  name: "001_baseline",
  up(db) {
    db.run(`
      CREATE TABLE projects (
        id          TEXT    PRIMARY KEY,
        name        TEXT    NOT NULL,
        local_path  TEXT    NOT NULL UNIQUE,
        repo_url    TEXT    NOT NULL DEFAULT '',
        base_branch TEXT    NOT NULL DEFAULT 'main',
        created_at  INTEGER NOT NULL
      )
    `);

    db.run(`
      CREATE TABLE threads (
        id          TEXT    PRIMARY KEY,
        project_id  TEXT    NOT NULL,
        title       TEXT    NOT NULL,
        agent_type  TEXT    NOT NULL,
        command     TEXT    NOT NULL,
        mode        TEXT    NOT NULL CHECK (mode IN ('local', 'worktree')),
        plan_mode   INTEGER NOT NULL DEFAULT 0,
        cwd         TEXT    NOT NULL,
        branch      TEXT,
        base_branch TEXT,
        status      TEXT    NOT NULL DEFAULT 'idle',
        unread      INTEGER NOT NULL DEFAULT 0,
        session_id  TEXT,
        chat_state  TEXT,
        archived_at INTEGER,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      )
    `);
    db.run("CREATE INDEX idx_threads_project ON threads (project_id)");

    db.run(`
      CREATE TABLE tasks (
        id           TEXT    PRIMARY KEY,
        thread_id    TEXT    NOT NULL,
        title        TEXT    NOT NULL,
        notes        TEXT    NOT NULL DEFAULT '',
        status       TEXT    NOT NULL DEFAULT 'todo'
                             CHECK (status IN ('todo', 'in_progress', 'done')),
        source       TEXT    NOT NULL CHECK (source IN ('user', 'agent', 'plan', 'issue')),
        external_ref TEXT,
        external_url TEXT,
        position     REAL    NOT NULL,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      )
    `);
    db.run("CREATE INDEX idx_tasks_thread ON tasks (thread_id, position)");

    db.run(`
      CREATE TABLE diff_comments (
        id          TEXT    PRIMARY KEY,
        thread_id   TEXT    NOT NULL,
        file_path   TEXT    NOT NULL,
        side        TEXT    NOT NULL DEFAULT 'additions',
        start_line  INTEGER NOT NULL DEFAULT 0,
        end_line    INTEGER NOT NULL,
        content     TEXT    NOT NULL,
        created_at  INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      )
    `);
    db.run(
      "CREATE INDEX idx_diff_comments_thread_created_at ON diff_comments (thread_id, created_at)",
    );

    db.run(`
      CREATE TABLE integration_configs (
        scope    TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL,
        key      TEXT NOT NULL,
        value    TEXT NOT NULL,
        PRIMARY KEY (scope, provider, key)
      )
    `);
  },
} satisfies Migration;
