-- Decisoes de duplicatas: qual copia fica, quais vao pra fila de limpeza.
-- Idempotente e aditiva. O site nao apaga do Drive (somente leitura):
-- a fila e aprovada com o Jake e executada na lixeira, reversivel.
CREATE TABLE IF NOT EXISTS duplicate_decisions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  md5_checksum TEXT NOT NULL,
  keep_asset_id TEXT,
  status TEXT NOT NULL DEFAULT 'decided',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (workspace_id, md5_checksum)
);
CREATE INDEX IF NOT EXISTS idx_duplicate_decisions_workspace ON duplicate_decisions (workspace_id, status);
