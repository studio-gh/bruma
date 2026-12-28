-- Albuns virtuais muitos para muitos e tags por arquivo, so no D1.
-- Um arquivo pode estar em varios albuns e ter varias tags.
-- Nada muda no Drive, que segue somente leitura. Tags importadas de uma
-- classificacao visual futura entram em asset_tags com source imported.
CREATE TABLE IF NOT EXISTS albums (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  cover_asset_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS album_items (
  album_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (album_id, asset_id)
);
CREATE TABLE IF NOT EXISTS asset_tags (
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  tag_key TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, asset_id, tag_key)
);
CREATE INDEX IF NOT EXISTS idx_albums_workspace ON albums (workspace_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_album_items_album ON album_items (album_id, position);
CREATE INDEX IF NOT EXISTS idx_album_items_asset ON album_items (asset_id);
CREATE INDEX IF NOT EXISTS idx_asset_tags_workspace ON asset_tags (workspace_id, tag_key);
CREATE INDEX IF NOT EXISTS idx_asset_tags_asset ON asset_tags (asset_id);
