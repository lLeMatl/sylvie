CREATE TABLE tasks (
  id TEXT PRIMARY KEY, project TEXT NOT NULL DEFAULT 'global', user TEXT NOT NULL,
  role TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL, result TEXT, error TEXT,
  kind TEXT, attempts INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL, updated REAL NOT NULL);
CREATE INDEX idx_tasks_status ON tasks(status, created);
CREATE TABLE task_events (id INTEGER PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  ts REAL NOT NULL, message TEXT NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY, conversation TEXT NOT NULL, role TEXT NOT NULL,
  content TEXT NOT NULL, ts REAL NOT NULL);
CREATE INDEX idx_messages ON messages(conversation, id);
CREATE TABLE memory (
  id INTEGER PRIMARY KEY, project TEXT NOT NULL, layer TEXT NOT NULL, content TEXT NOT NULL,
  norm TEXT NOT NULL, hash TEXT NOT NULL, source TEXT, source_type TEXT, version INTEGER NOT NULL DEFAULT 1,
  confidence REAL NOT NULL, validation TEXT NOT NULL, importance REAL NOT NULL DEFAULT 0.5,
  created REAL NOT NULL, reviewed REAL NOT NULL, superseded INTEGER NOT NULL DEFAULT 0,
  flags TEXT NOT NULL DEFAULT '', embedding TEXT, hits INTEGER NOT NULL DEFAULT 0);
CREATE INDEX idx_memory_scope ON memory(project, layer, superseded);
CREATE INDEX idx_memory_hash ON memory(project, hash);
CREATE INDEX idx_memory_source ON memory(project, source);
CREATE VIRTUAL TABLE memory_fts USING fts5(norm, content='memory', content_rowid='id', tokenize='unicode61');
CREATE TRIGGER memory_ai AFTER INSERT ON memory BEGIN
  INSERT INTO memory_fts(rowid, norm) VALUES (new.id, new.norm); END;
CREATE TRIGGER memory_ad AFTER DELETE ON memory BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, norm) VALUES ('delete', old.id, old.norm); END;
CREATE TABLE memory_links (a INTEGER NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
  b INTEGER NOT NULL REFERENCES memory(id) ON DELETE CASCADE, relation TEXT NOT NULL, PRIMARY KEY(a, b, relation));
CREATE TABLE skills (name TEXT NOT NULL, source TEXT NOT NULL, version TEXT, description TEXT,
  path TEXT NOT NULL, sha256 TEXT NOT NULL, status TEXT NOT NULL, findings TEXT NOT NULL DEFAULT '',
  uses INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(source, name));
CREATE TABLE projects (name TEXT PRIMARY KEY, goal TEXT, repo TEXT, status TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '[]', created REAL NOT NULL);
CREATE TABLE approvals (id TEXT PRIMARY KEY, action TEXT NOT NULL, detail TEXT NOT NULL,
  requester TEXT NOT NULL, status TEXT NOT NULL, created REAL NOT NULL, decided_by TEXT);
CREATE TABLE schedules (id INTEGER PRIMARY KEY, name TEXT NOT NULL, spec TEXT NOT NULL,
  action TEXT NOT NULL, arg TEXT NOT NULL DEFAULT '', next_run REAL NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  failures INTEGER NOT NULL DEFAULT 0, last_error TEXT);
CREATE TABLE metrics (ts REAL NOT NULL, name TEXT NOT NULL, value REAL NOT NULL, label TEXT NOT NULL DEFAULT '');
CREATE INDEX idx_metrics ON metrics(name, ts);
CREATE TABLE feedback (id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, score INTEGER NOT NULL,
  comment TEXT, ts REAL NOT NULL);
CREATE TABLE evaluations (id INTEGER PRIMARY KEY, label TEXT NOT NULL, scores TEXT NOT NULL, ts REAL NOT NULL);
CREATE TABLE proposals (id TEXT PRIMARY KEY, title TEXT NOT NULL, changes TEXT NOT NULL, status TEXT NOT NULL,
  report TEXT NOT NULL DEFAULT '{}', created REAL NOT NULL);
CREATE TABLE releases (id TEXT PRIMARY KEY, proposal_id TEXT, backup_dir TEXT NOT NULL, status TEXT NOT NULL, ts REAL NOT NULL);
CREATE TABLE audit (id INTEGER PRIMARY KEY, ts REAL NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
  detail TEXT NOT NULL, prev TEXT NOT NULL, mac TEXT NOT NULL);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE price_points (id INTEGER PRIMARY KEY, symbol TEXT NOT NULL, price REAL NOT NULL, source TEXT NOT NULL, ts REAL NOT NULL);
CREATE TABLE news_items (hash TEXT PRIMARY KEY, title TEXT NOT NULL, link TEXT, source TEXT NOT NULL,
  published TEXT, fetched REAL NOT NULL, corroboration INTEGER NOT NULL DEFAULT 1);
