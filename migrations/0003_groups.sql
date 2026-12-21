-- Bruma: grupos virtuais (pilha de versoes da mesma obra).
-- Idempotente e aditiva: cria groups e group_items se nao existirem.
-- Os grupos vivem so no D1. Nada e criado, movido ou renomeado no Drive.
-- O Worker aplica o mesmo schema sozinho na primeira requisicao.

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  cover_asset_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS group_items (
  group_id TEXT NOT NULL,
  asset_id TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (group_id, asset_id)
);

CREATE INDEX IF NOT EXISTS idx_groups_workspace ON groups (workspace_id);
CREATE INDEX IF NOT EXISTS idx_group_items_group ON group_items (group_id, position);
