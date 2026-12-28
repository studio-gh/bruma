import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const frontend = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const worker = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../migrations/0002_annotations_assets.sql", import.meta.url), "utf8");

test("frontend no longer depends on the old backend", () => {
  assert.doesNotMatch(frontend, /supabase|SUPABASE_URL|signInWithOAuth/i);
  assert.match(frontend, /bruma-api\.studio-gh\.workers\.dev/);
});

test("frontend uses the Cloudflare OAuth and session flow", () => {
  assert.match(frontend, /\/auth\/google/);
  assert.match(frontend, /bruma_code/);
  assert.match(frontend, /\/auth\/exchange/);
  assert.match(frontend, /\/auth\/me/);
  assert.match(frontend, /\/auth\/logout/);
  assert.match(frontend, /Authorization: "Bearer " \+ sessionToken/);
});

test("frontend consumes catalog, annotations and batched sync", () => {
  assert.match(frontend, /\/api\/assets\?limit=/);
  assert.match(frontend, /\/api\/annotations\//);
  assert.match(frontend, /method: "PUT"/);
  assert.match(frontend, /data\.done/);
  assert.match(frontend, /queue/);
});

test("worker exposes the endpoints consumed by the frontend", () => {
  for (const route of [
    "/auth/google",
    "/auth/google/callback",
    "/auth/exchange",
    "/auth/me",
    "/auth/logout",
    "/api/galleries",
    "/api/assets",
    "/api/annotations",
    "/api/sync"
  ]) assert.ok(worker.includes('"' + route + '"'), "Missing route: " + route);
  assert.match(worker, /\/api\\\/annotations\\\/\(\[\^\/\]\+\)/);
});

test("worker keeps Drive read only and encrypts tokens", () => {
  assert.match(worker, /drive\.readonly/);
  assert.doesNotMatch(worker, /auth\/drive"/);
  assert.match(worker, /AES-GCM/);
  assert.match(worker, /access_type: "offline"/);
});

test("sync indexes every file with metadata, in bounded batches", () => {
  assert.doesNotMatch(worker, /mimeType\.startsWith\("image\/"\)/);
  assert.match(worker, /md5Checksum,modifiedTime/);
  assert.match(worker, /SYNC_FOLDERS_PER_CALL/);
  assert.match(worker, /folderInfo\.mimeType !== "application\/vnd\.google-apps\.folder"/);
  assert.match(worker, /ON CONFLICT\(provider_file_id\) DO UPDATE/);
});

test("annotations are per user and asset, validated", () => {
  assert.match(worker, /UNIQUE \(user_id, asset_id\)/);
  assert.match(worker, /ON CONFLICT\(user_id, asset_id\) DO UPDATE/);
  assert.match(worker, /\["none", "approved", "rejected"\]/);
});

test("schema migration is idempotent and additive", () => {
  assert.match(worker, /PRAGMA table_info\(assets\)/);
  assert.match(worker, /CREATE TABLE IF NOT EXISTS annotations/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS annotations/);
  assert.doesNotMatch(migration, /DROP TABLE|DELETE FROM/i);
  assert.doesNotMatch(worker, /DROP TABLE/i);
});

test("worker health route checks D1 and returns a build marker", () => {
  assert.match(worker, /SELECT 1 AS ok/);
  assert.match(worker, /database: "connected"/);
  assert.match(worker, /build: "bruma-(grupos|links|duplicatas|albuns-tags)-/);
});

test("frontend handles Google OAuth cancellation and provider errors", () => {
  assert.match(frontend, /function handleOAuthError\(\)/);
  assert.match(frontend, /access_denied/);
  assert.match(frontend, /error_description/);
  assert.match(frontend, /\.delete\("state"\)/);
});

test("worker redirects OAuth callback failures back to the Bruma interface", () => {
  assert.match(worker, /app\.searchParams\.set\("error", e\.status === 400 \? "oauth_failed" : "server_error"\)/);
  assert.match(worker, /"Set-Cookie": clearCookie/);
  assert.match(frontend, /oauth_failed/);
  assert.match(frontend, /server_error/);
});

test("no secret material in frontend or worker", () => {
  assert.doesNotMatch(frontend + worker, /GOCSPX-|sb_publishable|service_role/);
});

const groupsMigration = readFileSync(
  new URL("../migrations/0003_groups.sql", import.meta.url), "utf8");

test("virtual groups live in D1, never in Drive", () => {
  assert.match(worker, /CREATE TABLE IF NOT EXISTS groups/);
  assert.match(worker, /CREATE TABLE IF NOT EXISTS group_items/);
  assert.match(groupsMigration, /CREATE TABLE IF NOT EXISTS group_items/);
  assert.doesNotMatch(groupsMigration, /DROP TABLE|DELETE FROM/i);
  for (const route of ["/api/groups"]) assert.ok(worker.includes('"' + route + '"'));
  assert.ok(worker.includes("groups\\/([^/]+)\\/order"));
  assert.ok(worker.includes("groups\\/([^/]+)\\/items"));
  assert.match(worker, /already belong to another group/);
  assert.match(worker, /version: "d1-v[3456]"/);
});

test("frontend groups as a version stack with side panel", () => {
  assert.match(frontend, /Agrupar selecionadas/);
  assert.match(frontend, /Grupo de /);
  assert.match(frontend, /Desfazer grupo/);
  assert.match(frontend, /f-groups/);
  assert.match(frontend, /\/api\/groups/);
  assert.doesNotMatch(frontend, /—/);
});

const sharesMigration = readFileSync(
  new URL("../migrations/0004_shares.sql", import.meta.url), "utf8");

test("approval links are snapshots with hashed tokens", () => {
  assert.match(worker, /CREATE TABLE IF NOT EXISTS shares/);
  assert.match(worker, /CREATE TABLE IF NOT EXISTS share_items/);
  assert.match(worker, /CREATE TABLE IF NOT EXISTS share_feedback/);
  assert.match(sharesMigration, /token_hash TEXT NOT NULL UNIQUE/);
  assert.doesNotMatch(sharesMigration, /DROP TABLE|DELETE FROM/i);
  assert.match(worker, /digest\(publicToken\)/);
  assert.match(worker, /source_type must be selection, group or collection/);
  assert.match(worker, /version: "d1-v[456]"/);
});

test("public share endpoints expose only shared items", () => {
  assert.ok(worker.includes("public\\/shares\\/([^/]+)\\/feedback"));
  assert.match(worker, /Este link foi revogado/);
  assert.match(worker, /Este link expirou/);
  assert.match(worker, /Item is not part of this link/);
  const publicQuery = worker.match(/FROM share_items si JOIN assets a[\s\S]*?LIMIT \?/)[0];
  assert.doesNotMatch(publicQuery, /a\.path|md5/);
});

test("frontend creates links and renders the public approval page", () => {
  assert.match(frontend, /Gerar link de aprovação/);
  assert.match(frontend, /Gerar link da coleção/);
  assert.match(frontend, /Gerar link do grupo/);
  assert.match(frontend, /\/api\/public\/shares\//);
  assert.match(frontend, /public-progress/);
  assert.match(frontend, /Revogar link/);
  assert.match(frontend, /foto do momento/);
  assert.doesNotMatch(frontend, /—/);
});

const dupMigration = readFileSync(
  new URL("../migrations/0005_duplicate_decisions.sql", import.meta.url), "utf8");

test("duplicate decisions live in D1, cleanup stays out of the site", () => {
  assert.match(worker, /CREATE TABLE IF NOT EXISTS duplicate_decisions/);
  assert.match(dupMigration, /UNIQUE \(workspace_id, md5_checksum\)/);
  assert.doesNotMatch(dupMigration, /DROP TABLE|DELETE FROM/i);
  assert.ok(worker.includes('"/api/duplicates/decisions"'));
  assert.ok(worker.includes("duplicates\\/decisions\\/([^/]+)"));
  assert.match(worker, /A copia escolhida nao pertence a este grupo/);
  assert.match(worker, /version: "d1-v6"/);
  assert.match(worker, /build: "bruma-albuns-tags-/);
  assert.doesNotMatch(worker, /trashed\s*:\s*true|method:\s*\"PATCH\"|method:\s*\"DELETE\"[^}]*drive/i);
});

test("frontend duplicates are visual with a cleanup queue", () => {
  assert.match(frontend, /Duplicatas exatas, decidindo vendo/);
  assert.match(frontend, /Manter esta, marcar as outras/);
  assert.match(frontend, /Fila de limpeza/);
  assert.match(frontend, /Exportar fila JSON/);
  assert.match(frontend, /Exportar fila CSV/);
  assert.match(frontend, /Copiar resumo pro Jake/);
  assert.match(frontend, /Este site não apaga nada do Drive/);
  assert.match(frontend, /nunca exclusão permanente/);
  assert.match(frontend, /Abrir no Drive/);
  assert.match(frontend, /\/api\/duplicates\/decisions/);
  assert.doesNotMatch(frontend, /—/);
});

const albumsMigration = readFileSync(
  new URL("../migrations/0006_albums_tags.sql", import.meta.url), "utf8");

test("albums are many to many in D1, tags carry a source", () => {
  assert.match(worker, /CREATE TABLE IF NOT EXISTS albums/);
  assert.match(worker, /CREATE TABLE IF NOT EXISTS album_items/);
  assert.match(worker, /CREATE TABLE IF NOT EXISTS asset_tags/);
  assert.match(albumsMigration, /PRIMARY KEY \(album_id, asset_id\)/);
  assert.doesNotMatch(albumsMigration, /asset_id TEXT NOT NULL UNIQUE/);
  assert.match(albumsMigration, /source TEXT NOT NULL DEFAULT 'manual'/);
  assert.doesNotMatch(albumsMigration, /DROP TABLE|DELETE FROM/i);
  for (const route of ["/api/albums", "/api/tags", "/api/tags/remove", "/api/tags/import"]) {
    assert.ok(worker.includes('"' + route + '"'), "Missing route: " + route);
  }
  assert.ok(worker.includes("albums\\/([^/]+)\\/items"));
  assert.match(worker, /addTags\(req, env, user, "imported"\)/);
  assert.match(worker, /version: "d1-v6"/);
});

test("frontend albums, tags, smart albums and honest auto tags", () => {
  assert.match(frontend, /Álbuns e tags/);
  assert.match(frontend, /Criar álbum/);
  assert.match(frontend, /Adicionar ao álbum/);
  assert.match(frontend, /Aplicar tag/);
  assert.match(frontend, /Álbuns inteligentes/);
  assert.match(frontend, /Um arquivo pode estar em vários álbuns/);
  assert.match(frontend, /ainda não olha o conteúdo da foto/);
  assert.match(frontend, /tags automáticas vêm do caminho/);
  assert.match(frontend, /f-album/);
  assert.match(frontend, /f-tag/);
  assert.match(frontend, /tag-suggestions/);
  assert.match(frontend, /\/api\/albums/);
  assert.match(frontend, /\/api\/tags/);
  assert.doesNotMatch(frontend, /—/);
});
