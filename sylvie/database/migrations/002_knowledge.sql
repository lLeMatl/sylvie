-- Knowledge graph, contradictions, phone book and free-API registry (Sylvie 0.2.0)
CREATE TABLE kg_nodes (
  id INTEGER PRIMARY KEY, project TEXT NOT NULL, norm TEXT NOT NULL, label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'concept', mentions INTEGER NOT NULL DEFAULT 1,
  first_seen REAL NOT NULL, last_seen REAL NOT NULL, UNIQUE(project, norm));
CREATE INDEX idx_kg_nodes ON kg_nodes(project, kind);
CREATE TABLE kg_edges (
  src INTEGER NOT NULL REFERENCES kg_nodes(id) ON DELETE CASCADE,
  dst INTEGER NOT NULL REFERENCES kg_nodes(id) ON DELETE CASCADE,
  relation TEXT NOT NULL, project TEXT NOT NULL, weight INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT '', updated REAL NOT NULL, PRIMARY KEY(src, dst, relation));
CREATE INDEX idx_kg_edges ON kg_edges(project);
CREATE TABLE contradictions (
  id INTEGER PRIMARY KEY, project TEXT NOT NULL, a_mem INTEGER NOT NULL, b_mem INTEGER NOT NULL,
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created REAL NOT NULL);
CREATE INDEX idx_contradictions ON contradictions(project, status);
CREATE TABLE phones (
  id INTEGER PRIMARY KEY, label TEXT NOT NULL, number_enc TEXT NOT NULL, number_hash TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', verified INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL);
CREATE INDEX idx_phones_hash ON phones(number_hash);
CREATE TABLE api_endpoints (
  id INTEGER PRIMARY KEY, service TEXT NOT NULL, url TEXT NOT NULL, kind TEXT NOT NULL,
  reachable INTEGER NOT NULL DEFAULT 0, latency_ms REAL, spec TEXT NOT NULL DEFAULT '{}',
  checked REAL NOT NULL DEFAULT 0, UNIQUE(service, url));
