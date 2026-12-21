-- Links de aprovacao/compartilhamento. Idempotente e aditiva.
-- share_items congela os itens do link no momento da criacao (snapshot).
-- So o hash SHA-256 do token publico fica guardado.
CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'selection',
  source_label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS share_items (
  share_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (share_id, asset_id)
);
CREATE TABLE IF NOT EXISTS share_feedback (
  id TEXT PRIMARY KEY,
  share_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  reviewer_id TEXT NOT NULL,
  reviewer_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'none',
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (share_id, asset_id, reviewer_id)
);
CREATE INDEX IF NOT EXISTS idx_shares_workspace ON shares (workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_share_items_share ON share_items (share_id, position);
CREATE INDEX IF NOT EXISTS idx_share_feedback_share ON share_feedback (share_id, asset_id);
