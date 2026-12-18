-- Bruma: galeria no Cloudflare (2026-12-18)
-- Migração idempotente e aditiva. Pode rodar mais de uma vez.
-- Não apaga nem reescreve nenhum dado existente.
--
-- Como aplicar, escolha um caminho:
-- 1. Não fazer nada: o Worker aplica esta migração sozinho na primeira
--    requisição (ensureSchema em worker/index.js), conferindo antes o que
--    já existe.
-- 2. Rodar este arquivo no painel do D1 (banco bruma-db) ou com wrangler:
--    wrangler d1 execute bruma-db --remote --file migrations/0002_annotations_assets.sql
--
-- As colunas novas de assets (path, size_bytes, md5_checksum, modified_at)
-- são adicionadas pelo Worker com conferência prévia via PRAGMA, porque o
-- SQLite não aceita ADD COLUMN IF NOT EXISTS. Rodar os ALTER TABLE abaixo
-- na mão também funciona uma vez; na segunda vez eles acusam coluna
-- duplicada, o que só quer dizer que já foi aplicado.
--
-- ALTER TABLE assets ADD COLUMN path TEXT;
-- ALTER TABLE assets ADD COLUMN size_bytes INTEGER;
-- ALTER TABLE assets ADD COLUMN md5_checksum TEXT;
-- ALTER TABLE assets ADD COLUMN modified_at TEXT;

CREATE TABLE IF NOT EXISTS annotations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'none',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, asset_id)
);

CREATE INDEX IF NOT EXISTS idx_annotations_user ON annotations (user_id);
CREATE INDEX IF NOT EXISTS idx_assets_gallery ON assets (gallery_id);
