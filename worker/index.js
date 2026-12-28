const corsHeaders = {
  "Access-Control-Allow-Origin": "https://studio-gh.github.io",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Vary": "Origin"
};

const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra }
});
const token = (n = 32) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, "0")).join("");
const digest = async value => {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, "0")).join("");
};
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const encKey = async secret => crypto.subtle.importKey("raw",
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)),
  "AES-GCM", false, ["encrypt", "decrypt"]);
async function encrypt(value, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encKey(secret), new TextEncoder().encode(value));
  const all = new Uint8Array(iv.length + data.byteLength);
  all.set(iv); all.set(new Uint8Array(data), iv.length);
  return btoa(String.fromCharCode(...all));
}
async function decrypt(value, secret) {
  const all = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await encKey(secret), all.slice(12));
  return new TextDecoder().decode(plain);
}
function checkOrigin(req, env) {
  const origin = req.headers.get("Origin");
  if (origin && origin !== env.APP_ORIGIN) throw new HttpError(403, "Origin not allowed");
  return origin;
}
function cookie(req, name) {
  const part = (req.headers.get("Cookie") || "").split(";").map(x => x.trim()).find(x => x.startsWith(name + "="));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : null;
}
const clearCookie = "bruma_oauth_state=; Path=/auth/google/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
function requireConfig(env) {
  for (const key of ["DB", "APP_URL", "APP_ORIGIN", "WORKER_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "TOKEN_ENCRYPTION_KEY"]) {
    if (!env[key]) throw new Error("Missing configuration: " + key);
  }
}
let schemaReady = null;
let schemaReadyAt = 0;
function ensureSchema(env) {
  // Idempotent and read-first: only writes when something is actually
  // missing, so a warm database costs zero D1 writes per cold start.
  // If creation is blocked (for example the free tier daily write limit),
  // existing routes keep serving and creation retries on a later isolate.
  if (schemaReady && Date.now() - schemaReadyAt < 300000) return schemaReady;
  schemaReadyAt = Date.now();
  schemaReady = (async () => {
    const tables = new Set(((await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'").all()).results || []).map(r => r.name));
    const info = await env.DB.prepare("PRAGMA table_info(assets)").all();
    const columns = new Set((info.results || []).map(row => row.name));
    const wanted = { path: "TEXT", size_bytes: "INTEGER", md5_checksum: "TEXT", modified_at: "TEXT" };
    for (const [name, type] of Object.entries(wanted)) {
      if (!columns.has(name)) await env.DB.prepare("ALTER TABLE assets ADD COLUMN " + name + " " + type).run();
    }
    const creates = {
      annotations: `CREATE TABLE IF NOT EXISTS annotations (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL, asset_id TEXT NOT NULL,
          rating INTEGER NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'none',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (user_id, asset_id))`,
      groups: `CREATE TABLE IF NOT EXISTS groups (
          id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, user_id TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
          cover_asset_id TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
      group_items: `CREATE TABLE IF NOT EXISTS group_items (
          group_id TEXT NOT NULL, asset_id TEXT NOT NULL UNIQUE,
          position INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (group_id, asset_id))`,
      shares: `CREATE TABLE IF NOT EXISTS shares (
          id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '',
          source_type TEXT NOT NULL DEFAULT 'selection', source_label TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')), expires_at TEXT, revoked_at TEXT)`,
      share_items: `CREATE TABLE IF NOT EXISTS share_items (
          share_id TEXT NOT NULL, asset_id TEXT NOT NULL,
          position INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (share_id, asset_id))`,
      duplicate_decisions: `CREATE TABLE IF NOT EXISTS duplicate_decisions (
          id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, user_id TEXT NOT NULL,
          md5_checksum TEXT NOT NULL, keep_asset_id TEXT,
          status TEXT NOT NULL DEFAULT 'decided',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (workspace_id, md5_checksum))`,
      albums: `CREATE TABLE IF NOT EXISTS albums (
          id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, user_id TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
          cover_asset_id TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
      album_items: `CREATE TABLE IF NOT EXISTS album_items (
          album_id TEXT NOT NULL, asset_id TEXT NOT NULL,
          position INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (album_id, asset_id))`,
      asset_tags: `CREATE TABLE IF NOT EXISTS asset_tags (
          workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, asset_id TEXT NOT NULL,
          tag TEXT NOT NULL, tag_key TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'manual',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (workspace_id, asset_id, tag_key))`,
      share_feedback: `CREATE TABLE IF NOT EXISTS share_feedback (
          id TEXT PRIMARY KEY, share_id TEXT NOT NULL, asset_id TEXT NOT NULL,
          reviewer_id TEXT NOT NULL, reviewer_name TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'none', comment TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (share_id, asset_id, reviewer_id))`
    };
    let createdAny = false;
    for (const [name, sql] of Object.entries(creates)) {
      if (!tables.has(name)) {
        try { await env.DB.prepare(sql).run(); createdAny = true; }
        catch (error) { console.error("Bruma schema create deferred for " + name + ":", error); }
      }
    }
    if (createdAny) {
      for (const sql of [
        "CREATE INDEX IF NOT EXISTS idx_annotations_user ON annotations (user_id)",
        "CREATE INDEX IF NOT EXISTS idx_assets_gallery ON assets (gallery_id)",
        "CREATE INDEX IF NOT EXISTS idx_groups_workspace ON groups (workspace_id)",
        "CREATE INDEX IF NOT EXISTS idx_group_items_group ON group_items (group_id, position)",
        "CREATE INDEX IF NOT EXISTS idx_shares_workspace ON shares (workspace_id, created_at)",
        "CREATE INDEX IF NOT EXISTS idx_share_items_share ON share_items (share_id, position)",
        "CREATE INDEX IF NOT EXISTS idx_share_feedback_share ON share_feedback (share_id, asset_id)",
        "CREATE INDEX IF NOT EXISTS idx_duplicate_decisions_workspace ON duplicate_decisions (workspace_id, status)",
        "CREATE INDEX IF NOT EXISTS idx_albums_workspace ON albums (workspace_id, updated_at)",
        "CREATE INDEX IF NOT EXISTS idx_album_items_album ON album_items (album_id, position)",
        "CREATE INDEX IF NOT EXISTS idx_album_items_asset ON album_items (asset_id)",
        "CREATE INDEX IF NOT EXISTS idx_asset_tags_workspace ON asset_tags (workspace_id, tag_key)",
        "CREATE INDEX IF NOT EXISTS idx_asset_tags_asset ON asset_tags (asset_id)"
      ]) {
        try { await env.DB.prepare(sql).run(); }
        catch (error) { console.error("Bruma index create deferred:", error); }
      }
    }
  })().catch(error => { schemaReady = null; throw error; });
  return schemaReady;
}
function redirect(url, headers = {}) {
  return new Response(null, { status: 302, headers: { Location: url, ...headers } });
}
async function startOAuth(env) {
  const state = token();
  await env.DB.prepare("INSERT INTO oauth_states (state_hash, expires_at) VALUES (?, ?)")
    .bind(await digest(state), new Date(Date.now() + 600000).toISOString()).run();
  const cb = env.WORKER_URL + "/auth/google/callback";
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  Object.entries({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: cb,
    response_type: "code",
    scope: "openid email profile https://www.googleapis.com/auth/drive.readonly",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state
  }).forEach(([k, v]) => u.searchParams.set(k, v));
  return redirect(u.toString(), {
    "Set-Cookie": "bruma_oauth_state=" + encodeURIComponent(state) + "; Path=/auth/google/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=600",
    "Cache-Control": "no-store"
  });
}
async function userFromGoogle(env, profile) {
  await env.DB.prepare(`
    INSERT INTO users (id, google_id, email, name)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(google_id) DO UPDATE SET email = excluded.email, name = excluded.name
  `).bind(token(16), profile.sub, profile.email, profile.name || "").run();
  const user = await env.DB.prepare("SELECT id, email, name FROM users WHERE google_id = ?")
    .bind(profile.sub).first();
  if (!user) throw new HttpError(500, "Could not create user");
  let workspace = await env.DB.prepare("SELECT id FROM workspaces WHERE owner_id = ? ORDER BY created_at LIMIT 1")
    .bind(user.id).first();
  if (!workspace) {
    const id = token(16);
    await env.DB.prepare("INSERT INTO workspaces (id, owner_id, name) VALUES (?, ?, ?)")
      .bind(id, user.id, "Meu workspace").run();
    workspace = { id };
  }
  return { user, workspace };
}
async function saveConnection(env, workspaceId, tokens) {
  const access = await encrypt(tokens.access_token, env.TOKEN_ENCRYPTION_KEY);
  const refresh = tokens.refresh_token ? await encrypt(tokens.refresh_token, env.TOKEN_ENCRYPTION_KEY) : null;
  const expires = new Date(Date.now() + (Number(tokens.expires_in) || 3600) * 1000).toISOString();
  const old = await env.DB.prepare("SELECT id FROM cloud_connections WHERE workspace_id = ? AND provider = 'google_drive' LIMIT 1")
    .bind(workspaceId).first();
  if (old) {
    await env.DB.prepare(`
      UPDATE cloud_connections
      SET access_token_encrypted = ?, refresh_token_encrypted = COALESCE(?, refresh_token_encrypted),
          token_expires_at = ?, updated_at = datetime('now')
      WHERE id = ?
    `).bind(access, refresh, expires, old.id).run();
    return old.id;
  }
  const id = token(16);
  await env.DB.prepare(`
    INSERT INTO cloud_connections (id, workspace_id, provider, access_token_encrypted, refresh_token_encrypted, token_expires_at)
    VALUES (?, ?, 'google_drive', ?, ?, ?)
  `).bind(id, workspaceId, access, refresh, expires).run();
  return id;
}
async function finishOAuth(req, env) {
  const u = new URL(req.url);
  const state = u.searchParams.get("state");
  const code = u.searchParams.get("code");
  if (u.searchParams.has("error")) throw new HttpError(400, "Google authorization cancelled");
  if (!state || !code || cookie(req, "bruma_oauth_state") !== state) throw new HttpError(400, "Invalid OAuth state");
  const hash = await digest(state);
  const saved = await env.DB.prepare("SELECT state_hash FROM oauth_states WHERE state_hash = ? AND expires_at > ?")
    .bind(hash, new Date().toISOString()).first();
  if (!saved) throw new HttpError(400, "Expired OAuth state");
  await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash = ?").bind(hash).run();

  const callback = env.WORKER_URL + "/auth/google/callback";
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callback, grant_type: "authorization_code"
    })
  });
  const tokens = await response.json();
  if (!response.ok || !tokens.access_token) throw new HttpError(400, "Google token exchange failed");

  const profileResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: "Bearer " + tokens.access_token }
  });
  const profile = await profileResponse.json();
  if (!profileResponse.ok || !profile.sub || !profile.email) throw new HttpError(400, "Could not retrieve Google profile");

  const { user, workspace } = await userFromGoogle(env, profile);
  await saveConnection(env, workspace.id, tokens);

  const oneTime = token();
  await env.DB.prepare("INSERT INTO auth_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await digest(oneTime), user.id, new Date(Date.now() + 300000).toISOString()).run();
  const app = new URL(env.APP_URL);
  app.searchParams.set("bruma_code", oneTime);
  return redirect(app.toString(), { "Set-Cookie": clearCookie, "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" });
}
async function auth(req, env) {
  checkOrigin(req, env);
  const value = req.headers.get("Authorization") || "";
  const bearer = value.startsWith("Bearer ") ? value.slice(7) : "";
  if (!bearer) throw new HttpError(401, "Missing session token");
  const user = await env.DB.prepare(`
    SELECT users.id AS user_id, users.email, users.name
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).bind(await digest(bearer), new Date().toISOString()).first();
  if (!user) throw new HttpError(401, "Invalid or expired session");
  return { user, bearer };
}
async function exchange(req, env) {
  checkOrigin(req, env);
  const body = await req.json().catch(() => ({}));
  if (typeof body.code !== "string" || body.code.length < 40) throw new HttpError(400, "Invalid authorization code");
  const hash = await digest(body.code);
  const found = await env.DB.prepare("SELECT user_id FROM auth_codes WHERE code_hash = ? AND expires_at > ?")
    .bind(hash, new Date().toISOString()).first();
  if (!found) throw new HttpError(401, "Expired or invalid authorization code");
  await env.DB.prepare("DELETE FROM auth_codes WHERE code_hash = ?").bind(hash).run();
  const session = token();
  const expiry = new Date(Date.now() + 7 * 86400000).toISOString();
  await env.DB.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)")
    .bind(token(16), found.user_id, await digest(session), expiry).run();
  return json({ success: true, token: session, expires_at: expiry });
}
async function driveAccess(env, workspaceId) {
  const conn = await env.DB.prepare(`
    SELECT id, access_token_encrypted, refresh_token_encrypted, token_expires_at
    FROM cloud_connections WHERE workspace_id = ? AND provider = 'google_drive' LIMIT 1
  `).bind(workspaceId).first();
  if (!conn) throw new HttpError(409, "Google Drive is not connected");
  if (conn.access_token_encrypted && Date.parse(conn.token_expires_at || "") > Date.now() + 60000) {
    return { conn, access: await decrypt(conn.access_token_encrypted, env.TOKEN_ENCRYPTION_KEY) };
  }
  if (!conn.refresh_token_encrypted) throw new HttpError(401, "Drive authorization expired. Reconnect Google.");
  const refresh = await decrypt(conn.refresh_token_encrypted, env.TOKEN_ENCRYPTION_KEY);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refresh, grant_type: "refresh_token"
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new HttpError(401, "Could not refresh Drive authorization. Reconnect Google.");
  await env.DB.prepare("UPDATE cloud_connections SET access_token_encrypted = ?, token_expires_at = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(await encrypt(data.access_token, env.TOKEN_ENCRYPTION_KEY),
      new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000).toISOString(), conn.id).run();
  return { conn, access: data.access_token };
}
async function workspaceFor(env, userId) {
  const w = await env.DB.prepare("SELECT id, name FROM workspaces WHERE owner_id = ? ORDER BY created_at LIMIT 1")
    .bind(userId).first();
  if (!w) throw new HttpError(404, "Workspace not found");
  return w;
}
async function driveJson(access, url) {
  const res = await fetch(url, { headers: { Authorization: "Bearer " + access } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status === 401 ? 401 : 502, body.error?.message || "Google Drive API error");
  return body;
}
const SYNC_FOLDERS_PER_CALL = 10;

async function collectBatch(access, queue) {
  // Processes a bounded number of folders per invocation so a huge Drive tree
  // stays inside Worker subrequest limits. The remaining queue goes back to
  // the frontend, which calls again until done.
  const folderType = "application/vnd.google-apps.folder";
  const pending = [...queue];
  const files = [];
  let scanned = 0;
  while (pending.length && scanned < SYNC_FOLDERS_PER_CALL) {
    const folder = pending.shift();
    scanned++;
    let page = null;
    do {
      const p = new URLSearchParams({
        q: "'" + folder.id.replace(/'/g, "\\'") + "' in parents and trashed = false",
        fields: "nextPageToken,files(id,name,mimeType,thumbnailLink,imageMediaMetadata,size,md5Checksum,modifiedTime)",
        pageSize: "1000"
      });
      if (page) p.set("pageToken", page);
      const result = await driveJson(access, "https://www.googleapis.com/drive/v3/files?" + p);
      for (const file of result.files || []) {
        const path = folder.path + "/" + file.name;
        if (file.mimeType === folderType) pending.push({ id: file.id, path });
        else files.push({ ...file, path });
      }
      page = result.nextPageToken || null;
    } while (page);
  }
  return { files, queue: pending, foldersScanned: scanned };
}

async function saveFiles(env, galleryId, files) {
  const statements = files.map(file => env.DB.prepare(`
    INSERT INTO assets (id, gallery_id, provider_file_id, filename, thumbnail_url, width, height,
      mime_type, path, size_bytes, md5_checksum, modified_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider_file_id) DO UPDATE SET
      gallery_id = excluded.gallery_id,
      filename = excluded.filename,
      thumbnail_url = excluded.thumbnail_url,
      width = excluded.width,
      height = excluded.height,
      mime_type = excluded.mime_type,
      path = excluded.path,
      size_bytes = excluded.size_bytes,
      md5_checksum = excluded.md5_checksum,
      modified_at = excluded.modified_at,
      updated_at = datetime('now')
  `).bind(
    token(16), galleryId, file.id, file.name, file.thumbnailLink || null,
    file.imageMediaMetadata?.width || null, file.imageMediaMetadata?.height || null,
    file.mimeType || null, file.path,
    file.size ? Number(file.size) : null, file.md5Checksum || null, file.modifiedTime || null
  ));
  for (let i = 0; i < statements.length; i += 100) {
    await env.DB.batch(statements.slice(i, i + 100));
  }
}

async function sync(req, env, user) {
  const body = await req.json().catch(() => ({}));
  const folder = typeof body.folder_id === "string" ? body.folder_id.trim() : "";
  if (!folder || folder.length > 512) throw new HttpError(400, "Valid folder_id required");
  const workspace = await workspaceFor(env, user.user_id);
  const { conn, access } = await driveAccess(env, workspace.id);
  let queue = Array.isArray(body.queue)
    ? body.queue.filter(item => item && typeof item.id === "string" && typeof item.path === "string").slice(0, 20000)
    : null;
  let gallery = await env.DB.prepare("SELECT id FROM galleries WHERE workspace_id = ? AND folder_id = ? LIMIT 1")
    .bind(workspace.id, folder).first();
  if (!queue) {
    // First call of a sync: verify the folder exists and is accessible before creating a gallery.
    const folderInfo = await driveJson(access, "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(folder) + "?fields=id,name,mimeType,trashed");
    if (folderInfo.mimeType !== "application/vnd.google-apps.folder" || folderInfo.trashed) {
      throw new HttpError(400, "The selected Google Drive item is not an available folder");
    }
    if (!gallery) {
      const id = token(16);
      await env.DB.prepare(`
        INSERT INTO galleries (id, workspace_id, cloud_connection_id, title, slug, folder_id)
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(id, workspace.id, conn.id, folderInfo.name || "Pasta do Drive",
        "drive-" + (await digest(folder)).slice(0, 12), folder).run();
      gallery = { id };
    }
    queue = [{ id: folder, path: folderInfo.name || "Drive" }];
  }
  if (!gallery) throw new HttpError(409, "Gallery not found. Start the sync again.");
  await env.DB.prepare("UPDATE galleries SET cloud_connection_id = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(conn.id, gallery.id).run();
  const { files, queue: pending, foldersScanned } = await collectBatch(access, queue);
  await saveFiles(env, gallery.id, files);
  return json({
    success: true, gallery_id: gallery.id, folder_id: folder,
    folders_scanned: foldersScanned, files_saved: files.length,
    queue: pending, done: pending.length === 0
  });
}

async function listGalleries(env, user) {
  const w = await workspaceFor(env, user.user_id);
  const rows = await env.DB.prepare(`
    SELECT g.id, g.title, g.slug, g.folder_id, g.created_at, g.updated_at, COUNT(a.id) AS asset_count
    FROM galleries g LEFT JOIN assets a ON a.gallery_id = g.id
    WHERE g.workspace_id = ? GROUP BY g.id ORDER BY g.updated_at DESC
  `).bind(w.id).all();
  return json({ workspace: w, galleries: rows.results || [] });
}
async function listAssets(env, user, id) {
  const w = await workspaceFor(env, user.user_id);
  const gallery = await env.DB.prepare("SELECT id FROM galleries WHERE id = ? AND workspace_id = ?")
    .bind(id, w.id).first();
  if (!gallery) throw new HttpError(404, "Gallery not found");
  const rows = await env.DB.prepare(`
    SELECT id, provider_file_id, filename, thumbnail_url, width, height, mime_type,
      path, size_bytes, md5_checksum, modified_at, created_at
    FROM assets WHERE gallery_id = ? ORDER BY filename COLLATE NOCASE
  `).bind(id).all();
  return json({ assets: rows.results || [] });
}
async function deleteGallery(env, user, id) {
  const w = await workspaceFor(env, user.user_id);
  const result = await env.DB.prepare("DELETE FROM galleries WHERE id = ? AND workspace_id = ?")
    .bind(id, w.id).run();
  if (!result.meta?.changes) throw new HttpError(404, "Gallery not found");
  return json({ success: true });
}
async function listAllAssets(req, env, user) {
  const w = await workspaceFor(env, user.user_id);
  const u = new URL(req.url);
  const limit = Math.min(Math.max(Number(u.searchParams.get("limit")) || 5000, 1), 10000);
  const offset = Math.max(Number(u.searchParams.get("offset")) || 0, 0);
  const rows = await env.DB.prepare(`
    SELECT a.id, a.provider_file_id, a.filename, a.thumbnail_url, a.width, a.height,
      a.mime_type, a.path, a.size_bytes, a.md5_checksum, a.modified_at, a.created_at,
      COALESCE(an.rating, 0) AS rating,
      COALESCE(an.favorite, 0) AS favorite,
      COALESCE(an.status, 'none') AS status
    FROM assets a
    JOIN galleries g ON g.id = a.gallery_id
    LEFT JOIN annotations an ON an.asset_id = a.id AND an.user_id = ?
    WHERE g.workspace_id = ?
    ORDER BY a.path COLLATE NOCASE, a.filename COLLATE NOCASE
    LIMIT ? OFFSET ?
  `).bind(user.user_id, w.id, limit, offset).all();
  return json({ assets: rows.results || [], limit, offset });
}

async function listAnnotations(env, user) {
  const rows = await env.DB.prepare(`
    SELECT asset_id, rating, favorite, status, updated_at
    FROM annotations WHERE user_id = ?
  `).bind(user.user_id).all();
  return json({ annotations: rows.results || [] });
}

async function putAnnotation(req, env, user, assetId) {
  const body = await req.json().catch(() => ({}));
  const rating = Number(body.rating);
  const status = body.status;
  if (!Number.isInteger(rating) || rating < 0 || rating > 5) {
    throw new HttpError(400, "rating must be an integer from 0 to 5");
  }
  if (!["none", "approved", "rejected"].includes(status)) {
    throw new HttpError(400, "status must be none, approved or rejected");
  }
  const favorite = body.favorite ? 1 : 0;
  const w = await workspaceFor(env, user.user_id);
  const asset = await env.DB.prepare(`
    SELECT a.id FROM assets a JOIN galleries g ON g.id = a.gallery_id
    WHERE a.id = ? AND g.workspace_id = ?
  `).bind(assetId, w.id).first();
  if (!asset) throw new HttpError(404, "Asset not found");
  await env.DB.prepare(`
    INSERT INTO annotations (id, user_id, asset_id, rating, favorite, status)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, asset_id) DO UPDATE SET
      rating = excluded.rating,
      favorite = excluded.favorite,
      status = excluded.status,
      updated_at = datetime('now')
  `).bind(token(16), user.user_id, assetId, rating, favorite, status).run();
  return json({ success: true, asset_id: assetId, rating, favorite: !!favorite, status });
}

/* ---------- grupos virtuais (pilha de versoes, so no D1) ---------- */
async function groupRow(env, workspaceId, groupId) {
  const g = await env.DB.prepare(
    "SELECT id, name, description, cover_asset_id, created_at, updated_at FROM groups WHERE id = ? AND workspace_id = ?"
  ).bind(groupId, workspaceId).first();
  if (!g) throw new HttpError(404, "Group not found");
  return g;
}
async function groupPayload(env, workspaceId, group) {
  const rows = await env.DB.prepare(
    "SELECT asset_id, position FROM group_items WHERE group_id = ? ORDER BY position ASC, created_at ASC"
  ).bind(group.id).all();
  return { ...group, items: (rows.results || []).map(r => ({ asset_id: r.asset_id, position: r.position })) };
}
async function validateAssetIds(env, workspaceId, raw, { min = 1, max = 500 } = {}) {
  if (!Array.isArray(raw)) throw new HttpError(400, "asset_ids must be an array");
  const ids = [...new Set(raw.filter(x => typeof x === "string" && x.length <= 128))];
  if (ids.length < min || ids.length > max) throw new HttpError(400, "asset_ids must contain " + min + " to " + max + " items");
  const marks = ids.map(() => "?").join(",");
  const rows = await env.DB.prepare(
    "SELECT a.id FROM assets a JOIN galleries g ON g.id = a.gallery_id WHERE g.workspace_id = ? AND a.id IN (" + marks + ")"
  ).bind(workspaceId, ...ids).all();
  if ((rows.results || []).length !== ids.length) throw new HttpError(404, "One or more assets were not found in this workspace");
  return ids;
}
async function assertUngrouped(env, ids, exceptGroupId = null) {
  const marks = ids.map(() => "?").join(",");
  const rows = await env.DB.prepare(
    "SELECT asset_id, group_id FROM group_items WHERE asset_id IN (" + marks + ")"
  ).bind(...ids).all();
  const clash = (rows.results || []).find(r => r.group_id !== exceptGroupId);
  if (clash) throw new HttpError(409, "One or more assets already belong to another group");
}
const cleanText = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
async function listGroups(env, user) {
  const w = await workspaceFor(env, user.user_id);
  const rows = await env.DB.prepare(
    "SELECT id, name, description, cover_asset_id, created_at, updated_at FROM groups WHERE workspace_id = ? ORDER BY updated_at DESC"
  ).bind(w.id).all();
  const groups = [];
  for (const g of rows.results || []) groups.push(await groupPayload(env, w.id, g));
  return json({ groups });
}
async function createGroup(req, env, user) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  const ids = await validateAssetIds(env, w.id, body.asset_ids, { min: 2 });
  await assertUngrouped(env, ids);
  const id = token(16);
  await env.DB.prepare(
    "INSERT INTO groups (id, workspace_id, user_id, name, description, cover_asset_id) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(id, w.id, user.user_id, cleanText(body.name, 160), cleanText(body.description, 2000), ids[ids.length - 1]).run();
  const statements = ids.map((assetId, i) => env.DB.prepare(
    "INSERT INTO group_items (group_id, asset_id, position) VALUES (?, ?, ?)"
  ).bind(id, assetId, i));
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  return json({ success: true, group: await groupPayload(env, w.id, await groupRow(env, w.id, id)) }, 201);
}
async function updateGroup(req, env, user, groupId) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  const group = await groupRow(env, w.id, groupId);
  const name = body.name === undefined ? group.name : cleanText(body.name, 160);
  const description = body.description === undefined ? group.description : cleanText(body.description, 2000);
  let cover = group.cover_asset_id;
  if (body.cover_asset_id !== undefined) {
    const item = await env.DB.prepare(
      "SELECT asset_id FROM group_items WHERE group_id = ? AND asset_id = ?"
    ).bind(groupId, String(body.cover_asset_id)).first();
    if (!item) throw new HttpError(400, "Cover must be an item of this group");
    cover = item.asset_id;
  }
  await env.DB.prepare(
    "UPDATE groups SET name = ?, description = ?, cover_asset_id = ?, updated_at = datetime('now') WHERE id = ? AND workspace_id = ?"
  ).bind(name, description, cover, groupId, w.id).run();
  return json({ success: true, group: await groupPayload(env, w.id, await groupRow(env, w.id, groupId)) });
}
async function deleteGroup(env, user, groupId) {
  const w = await workspaceFor(env, user.user_id);
  await groupRow(env, w.id, groupId);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM group_items WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM groups WHERE id = ? AND workspace_id = ?").bind(groupId, w.id)
  ]);
  return json({ success: true });
}
async function addGroupItems(req, env, user, groupId) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  await groupRow(env, w.id, groupId);
  const ids = await validateAssetIds(env, w.id, body.asset_ids);
  await assertUngrouped(env, ids, groupId);
  const current = await env.DB.prepare(
    "SELECT asset_id, COALESCE(MAX(position), -1) AS max_pos FROM group_items WHERE group_id = ?"
  ).bind(groupId).first();
  const existing = new Set(((await env.DB.prepare(
    "SELECT asset_id FROM group_items WHERE group_id = ?").bind(groupId).all()).results || []).map(r => r.asset_id));
  const fresh = ids.filter(id => !existing.has(id));
  let pos = Number(current?.max_pos ?? -1) + 1;
  const statements = fresh.map(assetId => env.DB.prepare(
    "INSERT INTO group_items (group_id, asset_id, position) VALUES (?, ?, ?)"
  ).bind(groupId, assetId, pos++));
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  await env.DB.prepare("UPDATE groups SET updated_at = datetime('now') WHERE id = ?").bind(groupId).run();
  return json({ success: true, added: fresh.length, group: await groupPayload(env, w.id, await groupRow(env, w.id, groupId)) });
}
async function removeGroupItem(env, user, groupId, assetId) {
  const w = await workspaceFor(env, user.user_id);
  const group = await groupRow(env, w.id, groupId);
  const result = await env.DB.prepare(
    "DELETE FROM group_items WHERE group_id = ? AND asset_id = ?"
  ).bind(groupId, assetId).run();
  if (!result.meta?.changes) throw new HttpError(404, "Item not found in this group");
  const remaining = await env.DB.prepare(
    "SELECT asset_id FROM group_items WHERE group_id = ? ORDER BY position ASC"
  ).bind(groupId).all();
  const left = (remaining.results || []).map(r => r.asset_id);
  if (left.length === 0) {
    await env.DB.prepare("DELETE FROM groups WHERE id = ? AND workspace_id = ?").bind(groupId, w.id).run();
    return json({ success: true, group: null });
  }
  const cover = left.includes(group.cover_asset_id) ? group.cover_asset_id : left[left.length - 1];
  await env.DB.prepare(
    "UPDATE groups SET cover_asset_id = ?, updated_at = datetime('now') WHERE id = ?"
  ).bind(cover, groupId).run();
  return json({ success: true, group: await groupPayload(env, w.id, await groupRow(env, w.id, groupId)) });
}
async function reorderGroup(req, env, user, groupId) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  await groupRow(env, w.id, groupId);
  const ids = await validateAssetIds(env, w.id, body.asset_ids);
  const current = ((await env.DB.prepare(
    "SELECT asset_id FROM group_items WHERE group_id = ?").bind(groupId).all()).results || []).map(r => r.asset_id);
  if (ids.length !== current.length || ids.some(id => !current.includes(id))) {
    throw new HttpError(400, "Order must list every item of this group exactly once");
  }
  const statements = ids.map((assetId, i) => env.DB.prepare(
    "UPDATE group_items SET position = ? WHERE group_id = ? AND asset_id = ?"
  ).bind(i, groupId, assetId));
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  await env.DB.prepare("UPDATE groups SET updated_at = datetime('now') WHERE id = ?").bind(groupId).run();
  return json({ success: true, group: await groupPayload(env, w.id, await groupRow(env, w.id, groupId)) });
}

/* ---------- links de aprovacao (snapshot, token com hash) ---------- */
const SHARE_MAX_ITEMS = 5000;
async function resolveShareItems(env, workspaceId, body) {
  const type = body.source_type;
  if (type === "selection") {
    const ids = await validateAssetIds(env, workspaceId, body.asset_ids, { min: 1, max: 1000 });
    return { type, label: cleanText(body.source_label, 200) || "Seleção", ids };
  }
  if (type === "group") {
    const group = await groupRow(env, workspaceId, String(body.group_id || ""));
    const rows = await env.DB.prepare(
      "SELECT asset_id FROM group_items WHERE group_id = ? ORDER BY position ASC, created_at ASC LIMIT ?"
    ).bind(group.id, SHARE_MAX_ITEMS).all();
    const ids = (rows.results || []).map(r => r.asset_id);
    if (!ids.length) throw new HttpError(400, "Group has no items to share");
    return { type, label: group.name || "Grupo sem nome", ids };
  }
  if (type === "collection") {
    const label = cleanText(body.collection, 300);
    const parts = label.split(" / ");
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new HttpError(400, "collection must look like Area / Collection");
    const like = "%/" + parts[0].replace(/[%_\\]/g, "\\$&") + "/" + parts[1].replace(/[%_\\]/g, "\\$&") + "/%";
    const rows = await env.DB.prepare(`
      SELECT a.id FROM assets a JOIN galleries g ON g.id = a.gallery_id
      WHERE g.workspace_id = ? AND a.path LIKE ? ESCAPE '\\'
      ORDER BY a.path COLLATE NOCASE LIMIT ?
    `).bind(workspaceId, like, SHARE_MAX_ITEMS).all();
    const ids = (rows.results || []).map(r => r.id);
    if (!ids.length) throw new HttpError(404, "Collection not found or empty");
    return { type, label, ids };
  }
  throw new HttpError(400, "source_type must be selection, group or collection");
}
async function createShare(req, env, user) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  const { type, label, ids } = await resolveShareItems(env, w.id, body);
  let expiresAt = null;
  if (body.expires_in_days !== undefined && body.expires_in_days !== null && body.expires_in_days !== 0) {
    const days = Number(body.expires_in_days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, "expires_in_days must be 1 to 365");
    expiresAt = new Date(Date.now() + days * 86400000).toISOString();
  }
  const publicToken = token(32);
  const id = token(16);
  await env.DB.prepare(`
    INSERT INTO shares (id, workspace_id, user_id, token_hash, title, source_type, source_label, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(id, w.id, user.user_id, await digest(publicToken),
    cleanText(body.title, 200) || label, type, label, expiresAt).run();
  const statements = ids.map((assetId, i) => env.DB.prepare(
    "INSERT INTO share_items (share_id, asset_id, position) VALUES (?, ?, ?)"
  ).bind(id, assetId, i));
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  return json({
    success: true,
    share: { id, title: cleanText(body.title, 200) || label, source_type: type, source_label: label,
      item_count: ids.length, expires_at: expiresAt, snapshot: true },
    token: publicToken,
    url: env.APP_URL + "?share=" + publicToken
  }, 201);
}
async function shareSummary(env, share) {
  const counts = await env.DB.prepare(`
    SELECT
      (SELECT COUNT(*) FROM share_items WHERE share_id = ?) AS item_count,
      SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
      SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
      SUM(CASE WHEN comment <> '' THEN 1 ELSE 0 END) AS comments,
      COUNT(DISTINCT reviewer_id) AS reviewers
    FROM share_feedback WHERE share_id = ?
  `).bind(share.id, share.id).first();
  return { ...share, item_count: counts?.item_count || 0, approved: counts?.approved || 0,
    rejected: counts?.rejected || 0, comments: counts?.comments || 0, reviewers: counts?.reviewers || 0 };
}
async function listShares(env, user) {
  const w = await workspaceFor(env, user.user_id);
  const rows = await env.DB.prepare(`
    SELECT id, title, source_type, source_label, created_at, expires_at, revoked_at
    FROM shares WHERE workspace_id = ? ORDER BY created_at DESC
  `).bind(w.id).all();
  const shares = [];
  for (const share of rows.results || []) shares.push(await shareSummary(env, share));
  return json({ shares });
}
async function shareFeedback(env, user, shareId) {
  const w = await workspaceFor(env, user.user_id);
  const share = await env.DB.prepare(`
    SELECT id, title, source_type, source_label, created_at, expires_at, revoked_at
    FROM shares WHERE id = ? AND workspace_id = ?
  `).bind(shareId, w.id).first();
  if (!share) throw new HttpError(404, "Share not found");
  const rows = await env.DB.prepare(`
    SELECT f.asset_id, a.filename, f.reviewer_id, f.reviewer_name, f.status, f.comment, f.updated_at
    FROM share_feedback f JOIN assets a ON a.id = f.asset_id
    WHERE f.share_id = ? ORDER BY f.updated_at DESC LIMIT 5000
  `).bind(shareId).all();
  return json({ share: await shareSummary(env, share), feedback: rows.results || [] });
}
async function revokeShare(env, user, shareId) {
  const w = await workspaceFor(env, user.user_id);
  const result = await env.DB.prepare(
    "UPDATE shares SET revoked_at = datetime('now') WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL"
  ).bind(shareId, w.id).run();
  if (!result.meta?.changes) throw new HttpError(404, "Share not found or already revoked");
  return json({ success: true, revoked: true });
}
async function publicShare(env, publicToken) {
  if (!/^[a-f0-9]{64}$/.test(publicToken || "")) throw new HttpError(404, "Link inválido.");
  const share = await env.DB.prepare(
    "SELECT id, title, source_label, expires_at, revoked_at FROM shares WHERE token_hash = ?"
  ).bind(await digest(publicToken)).first();
  if (!share) throw new HttpError(404, "Link inválido.");
  if (share.revoked_at) throw new HttpError(410, "Este link foi revogado por quem compartilhou.");
  if (share.expires_at && Date.parse(share.expires_at) <= Date.now()) throw new HttpError(410, "Este link expirou.");
  return share;
}
async function getPublicShare(req, env, publicToken) {
  checkOrigin(req, env);
  const share = await publicShare(env, publicToken);
  const rows = await env.DB.prepare(`
    SELECT a.id, a.provider_file_id, a.filename, a.thumbnail_url, a.width, a.height,
      a.mime_type, a.size_bytes
    FROM share_items si JOIN assets a ON a.id = si.asset_id
    WHERE si.share_id = ? ORDER BY si.position ASC LIMIT ?
  `).bind(share.id, SHARE_MAX_ITEMS).all();
  const reviewerId = cleanText(new URL(req.url).searchParams.get("reviewer_id"), 64);
  let mine = [];
  if (reviewerId) {
    const fb = await env.DB.prepare(
      "SELECT asset_id, status, comment, reviewer_name FROM share_feedback WHERE share_id = ? AND reviewer_id = ?"
    ).bind(share.id, reviewerId).all();
    mine = fb.results || [];
  }
  return json({ share: { title: share.title, source_label: share.source_label, expires_at: share.expires_at },
    items: rows.results || [], my_feedback: mine });
}
async function postPublicFeedback(req, env, publicToken) {
  checkOrigin(req, env);
  const share = await publicShare(env, publicToken);
  const body = await req.json().catch(() => ({}));
  const assetId = typeof body.asset_id === "string" ? body.asset_id : "";
  const status = body.status === undefined ? "none" : body.status;
  const comment = cleanText(body.comment, 1000);
  const reviewerName = cleanText(body.reviewer_name, 80);
  const reviewerId = cleanText(body.reviewer_id, 64);
  if (!assetId || assetId.length > 128) throw new HttpError(400, "asset_id required");
  if (!["none", "approved", "rejected"].includes(status)) throw new HttpError(400, "status must be none, approved or rejected");
  if (!reviewerId) throw new HttpError(400, "reviewer_id required");
  const item = await env.DB.prepare(
    "SELECT asset_id FROM share_items WHERE share_id = ? AND asset_id = ?"
  ).bind(share.id, assetId).first();
  if (!item) throw new HttpError(404, "Item is not part of this link");
  if (status === "none" && !comment) {
    await env.DB.prepare("DELETE FROM share_feedback WHERE share_id = ? AND asset_id = ? AND reviewer_id = ?")
      .bind(share.id, assetId, reviewerId).run();
    return json({ success: true, asset_id: assetId, status, comment });
  }
  await env.DB.prepare(`
    INSERT INTO share_feedback (id, share_id, asset_id, reviewer_id, reviewer_name, status, comment)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(share_id, asset_id, reviewer_id) DO UPDATE SET
      reviewer_name = excluded.reviewer_name, status = excluded.status,
      comment = excluded.comment, updated_at = datetime('now')
  `).bind(token(16), share.id, assetId, reviewerId, reviewerName, status, comment).run();
  return json({ success: true, asset_id: assetId, status, comment });
}


/* ---------- decisoes de duplicatas (so no D1, Drive somente leitura) ---------- */
async function listDuplicateDecisions(env, user) {
  const w = await workspaceFor(env, user.user_id);
  let rows;
  try {
    rows = await env.DB.prepare(
      "SELECT md5_checksum, keep_asset_id, status, updated_at FROM duplicate_decisions WHERE workspace_id = ?"
    ).bind(w.id).all();
  } catch (error) {
    // Tabela pode nascer depois da cota diaria do D1; nao quebra a tela.
    console.error("Bruma duplicate decisions deferred:", error);
    return json({ decisions: [], deferred: true });
  }
  return json({ decisions: rows.results || [] });
}
async function putDuplicateDecision(req, env, user, md5) {
  const body = await req.json().catch(() => ({}));
  const status = body.status === "skipped" ? "skipped" : "decided";
  if (!/^[a-f0-9]{16,64}$/i.test(md5)) throw new HttpError(400, "md5 invalido");
  const w = await workspaceFor(env, user.user_id);
  let keepId = null;
  if (status === "decided") {
    keepId = String(body.keep_asset_id || "");
    const asset = await env.DB.prepare(`
      SELECT a.id FROM assets a JOIN galleries g ON g.id = a.gallery_id
      WHERE a.id = ? AND g.workspace_id = ? AND a.md5_checksum = ?
    `).bind(keepId, w.id, md5).first();
    if (!asset) throw new HttpError(400, "A copia escolhida nao pertence a este grupo de duplicatas");
  }
  try {
    await env.DB.prepare(`
      INSERT INTO duplicate_decisions (id, workspace_id, user_id, md5_checksum, keep_asset_id, status)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, md5_checksum) DO UPDATE SET
        user_id = excluded.user_id, keep_asset_id = excluded.keep_asset_id,
        status = excluded.status, updated_at = datetime('now')
    `).bind(token(16), w.id, user.user_id, md5, keepId, status).run();
  } catch (error) {
    console.error("Bruma duplicate decision write deferred:", error);
    throw new HttpError(503, "O banco atingiu a cota diaria de escrita. A decisao ficou neste navegador e sincroniza depois das 21h de Brasilia.");
  }
  return json({ success: true, md5_checksum: md5, keep_asset_id: keepId, status });
}
async function deleteDuplicateDecision(env, user, md5) {
  const w = await workspaceFor(env, user.user_id);
  try {
    await env.DB.prepare(
      "DELETE FROM duplicate_decisions WHERE workspace_id = ? AND md5_checksum = ?"
    ).bind(w.id, md5).run();
  } catch (error) {
    console.error("Bruma duplicate decision delete deferred:", error);
    throw new HttpError(503, "O banco atingiu a cota diaria de escrita. Tente desfazer depois das 21h de Brasilia.");
  }
  return json({ success: true, md5_checksum: md5 });
}


/* ---------- albuns virtuais e tags (muitos para muitos, so no D1) ---------- */
async function albumRow(env, workspaceId, albumId) {
  const a = await env.DB.prepare(
    "SELECT id, name, description, cover_asset_id, created_at, updated_at FROM albums WHERE id = ? AND workspace_id = ?"
  ).bind(albumId, workspaceId).first();
  if (!a) throw new HttpError(404, "Album not found");
  return a;
}
async function albumPayload(env, album) {
  const rows = await env.DB.prepare(
    "SELECT asset_id, position FROM album_items WHERE album_id = ? ORDER BY position ASC, created_at ASC"
  ).bind(album.id).all();
  const items = (rows.results || []).map(r => ({ asset_id: r.asset_id, position: r.position }));
  return { ...album, items, item_count: items.length };
}
async function listAlbums(env, user) {
  const w = await workspaceFor(env, user.user_id);
  let rows;
  try {
    rows = await env.DB.prepare(
      "SELECT id, name, description, cover_asset_id, created_at, updated_at FROM albums WHERE workspace_id = ? ORDER BY updated_at DESC"
    ).bind(w.id).all();
  } catch (error) {
    console.error("Bruma albums deferred:", error);
    return json({ albums: [], deferred: true });
  }
  const albums = [];
  for (const a of rows.results || []) albums.push(await albumPayload(env, a));
  return json({ albums });
}
async function createAlbum(req, env, user) {
  const body = await req.json().catch(() => ({}));
  const name = cleanText(body.name, 160);
  if (!name) throw new HttpError(400, "Album name is required");
  const w = await workspaceFor(env, user.user_id);
  const ids = Array.isArray(body.asset_ids) && body.asset_ids.length
    ? await validateAssetIds(env, w.id, body.asset_ids, { min: 1, max: 500 }) : [];
  const id = token(16);
  await env.DB.prepare(
    "INSERT INTO albums (id, workspace_id, user_id, name, description, cover_asset_id) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(id, w.id, user.user_id, name, cleanText(body.description, 2000), ids[0] || null).run();
  const statements = ids.map((assetId, i) => env.DB.prepare(
    "INSERT OR IGNORE INTO album_items (album_id, asset_id, position) VALUES (?, ?, ?)"
  ).bind(id, assetId, i));
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  return json({ success: true, album: await albumPayload(env, await albumRow(env, w.id, id)) }, 201);
}
async function updateAlbum(req, env, user, albumId) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  const album = await albumRow(env, w.id, albumId);
  const name = body.name === undefined ? album.name : cleanText(body.name, 160);
  if (!name) throw new HttpError(400, "Album name is required");
  const description = body.description === undefined ? album.description : cleanText(body.description, 2000);
  let cover = album.cover_asset_id;
  if (body.cover_asset_id !== undefined) {
    if (body.cover_asset_id === null) cover = null;
    else {
      const item = await env.DB.prepare(
        "SELECT asset_id FROM album_items WHERE album_id = ? AND asset_id = ?"
      ).bind(albumId, String(body.cover_asset_id)).first();
      if (!item) throw new HttpError(400, "Cover must be an item of this album");
      cover = item.asset_id;
    }
  }
  await env.DB.prepare(
    "UPDATE albums SET name = ?, description = ?, cover_asset_id = ?, updated_at = datetime('now') WHERE id = ? AND workspace_id = ?"
  ).bind(name, description, cover, albumId, w.id).run();
  return json({ success: true, album: await albumPayload(env, await albumRow(env, w.id, albumId)) });
}
async function deleteAlbum(env, user, albumId) {
  const w = await workspaceFor(env, user.user_id);
  await albumRow(env, w.id, albumId);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM album_items WHERE album_id = ?").bind(albumId),
    env.DB.prepare("DELETE FROM albums WHERE id = ? AND workspace_id = ?").bind(albumId, w.id)
  ]);
  return json({ success: true });
}
async function addAlbumItems(req, env, user, albumId) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  const album = await albumRow(env, w.id, albumId);
  const ids = await validateAssetIds(env, w.id, body.asset_ids, { min: 1, max: 500 });
  const current = await env.DB.prepare(
    "SELECT COALESCE(MAX(position), -1) AS max_pos FROM album_items WHERE album_id = ?"
  ).bind(albumId).first();
  let pos = Number(current?.max_pos ?? -1) + 1;
  const statements = ids.map(assetId => env.DB.prepare(
    "INSERT OR IGNORE INTO album_items (album_id, asset_id, position) VALUES (?, ?, ?)"
  ).bind(albumId, assetId, pos++));
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  const cover = album.cover_asset_id || ids[0];
  await env.DB.prepare(
    "UPDATE albums SET cover_asset_id = ?, updated_at = datetime('now') WHERE id = ?"
  ).bind(cover, albumId).run();
  return json({ success: true, album: await albumPayload(env, await albumRow(env, w.id, albumId)) });
}
async function removeAlbumItem(env, user, albumId, assetId) {
  const w = await workspaceFor(env, user.user_id);
  const album = await albumRow(env, w.id, albumId);
  const result = await env.DB.prepare(
    "DELETE FROM album_items WHERE album_id = ? AND asset_id = ?"
  ).bind(albumId, assetId).run();
  if (!result.meta?.changes) throw new HttpError(404, "Item not found in this album");
  let cover = album.cover_asset_id;
  if (cover === assetId) {
    const next = await env.DB.prepare(
      "SELECT asset_id FROM album_items WHERE album_id = ? ORDER BY position ASC LIMIT 1"
    ).bind(albumId).first();
    cover = next?.asset_id || null;
  }
  await env.DB.prepare(
    "UPDATE albums SET cover_asset_id = ?, updated_at = datetime('now') WHERE id = ?"
  ).bind(cover, albumId).run();
  return json({ success: true, album: await albumPayload(env, await albumRow(env, w.id, albumId)) });
}
const tagKeyOf = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/\s+/g, " ").trim();
function cleanTags(raw) {
  if (!Array.isArray(raw)) throw new HttpError(400, "tags must be an array");
  const seen = new Map();
  for (const value of raw) {
    const tag = cleanText(value, 60).replace(/\s+/g, " ");
    const key = tagKeyOf(tag);
    if (tag && key && !seen.has(key)) seen.set(key, tag);
  }
  const tags = [...seen.entries()].map(([key, tag]) => ({ tag, key }));
  if (!tags.length || tags.length > 20) throw new HttpError(400, "tags must contain 1 to 20 valid tags");
  return tags;
}
async function listTags(env, user) {
  const w = await workspaceFor(env, user.user_id);
  let rows;
  try {
    rows = await env.DB.prepare(
      "SELECT asset_id, tag, tag_key, source FROM asset_tags WHERE workspace_id = ? ORDER BY tag_key ASC"
    ).bind(w.id).all();
  } catch (error) {
    console.error("Bruma tags deferred:", error);
    return json({ tags: [], assignments: [], deferred: true });
  }
  const assignments = rows.results || [];
  const counts = new Map();
  for (const r of assignments) {
    const cur = counts.get(r.tag_key) || { tag: r.tag, tag_key: r.tag_key, count: 0, source: r.source };
    cur.count++;
    counts.set(r.tag_key, cur);
  }
  return json({ tags: [...counts.values()].sort((a, b) => b.count - a.count), assignments });
}
async function addTags(req, env, user, source) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  const tags = cleanTags(body.tags);
  const ids = await validateAssetIds(env, w.id, body.asset_ids, { min: 1, max: 500 });
  if (ids.length * tags.length > 5000) throw new HttpError(400, "Too many tag assignments in one call");
  const statements = [];
  for (const assetId of ids) for (const { tag, key } of tags) {
    statements.push(env.DB.prepare(
      "INSERT OR IGNORE INTO asset_tags (workspace_id, user_id, asset_id, tag, tag_key, source) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(w.id, user.user_id, assetId, tag, key, source));
  }
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  return json({ success: true, asset_ids: ids, tags: tags.map(t => t.tag), source });
}
async function removeTags(req, env, user) {
  const body = await req.json().catch(() => ({}));
  const w = await workspaceFor(env, user.user_id);
  const tags = cleanTags(body.tags);
  const ids = await validateAssetIds(env, w.id, body.asset_ids, { min: 1, max: 500 });
  const statements = [];
  for (const assetId of ids) for (const { key } of tags) {
    statements.push(env.DB.prepare(
      "DELETE FROM asset_tags WHERE workspace_id = ? AND asset_id = ? AND tag_key = ?"
    ).bind(w.id, assetId, key));
  }
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  return json({ success: true, asset_ids: ids, tags: tags.map(t => t.tag) });
}

async function route(req, env) {
  const u = new URL(req.url);
  if (req.method === "OPTIONS") {
    if (req.headers.get("Origin") !== env.APP_ORIGIN) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (u.pathname === "/health" && req.method === "GET") {
    // Public, read-only health check. It verifies the D1 binding without exposing data.
    try {
      const result = await env.DB.prepare("SELECT 1 AS ok").first();
      if (result?.ok !== 1) throw new Error("D1 health query returned an unexpected result");
      return json({ app: "Bruma API", status: "online", database: "connected", version: "d1-v6", build: "bruma-albuns-tags-20261227" });
    } catch (error) {
      console.error("Bruma D1 health check failed:", error);
      return json({ app: "Bruma API", status: "degraded", database: "unavailable" }, 503);
    }
  }
  if (u.pathname === "/auth/google" && req.method === "GET") return startOAuth(env);
  if (u.pathname === "/auth/google/callback" && req.method === "GET") {
    try { return await finishOAuth(req, env); }
    catch (e) {
      const app = new URL(env.APP_URL);
      app.searchParams.set("error", e.status === 400 ? "oauth_failed" : "server_error");
      app.searchParams.set("error_description", e.message || "Google authorization failed");
      return redirect(app.toString(), {
        "Set-Cookie": clearCookie,
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store"
      });
    }
  }
  if (u.pathname === "/auth/exchange" && req.method === "POST") return exchange(req, env);
  const publicFeedback = u.pathname.match(/^\/api\/public\/shares\/([^/]+)\/feedback$/);
  if (publicFeedback && req.method === "POST") return postPublicFeedback(req, env, decodeURIComponent(publicFeedback[1]));
  const publicGet = u.pathname.match(/^\/api\/public\/shares\/([^/]+)$/);
  if (publicGet && req.method === "GET") return getPublicShare(req, env, decodeURIComponent(publicGet[1]));
  const { user, bearer } = await auth(req, env);
  if (u.pathname === "/auth/me" && req.method === "GET") return json({ user });
  if (u.pathname === "/auth/logout" && req.method === "POST") {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(bearer)).run();
    return json({ success: true });
  }
  if (u.pathname === "/api/galleries" && req.method === "GET") return listGalleries(env, user);
  if (u.pathname === "/api/assets" && req.method === "GET") return listAllAssets(req, env, user);
  if (u.pathname === "/api/annotations" && req.method === "GET") return listAnnotations(env, user);
  const annotation = u.pathname.match(/^\/api\/annotations\/([^/]+)$/);
  if (annotation && req.method === "PUT") return putAnnotation(req, env, user, decodeURIComponent(annotation[1]));
  if (u.pathname === "/api/sync" && req.method === "POST") return sync(req, env, user);
  if (u.pathname === "/api/groups" && req.method === "GET") return listGroups(env, user);
  if (u.pathname === "/api/groups" && req.method === "POST") return createGroup(req, env, user);
  const groupOrder = u.pathname.match(/^\/api\/groups\/([^/]+)\/order$/);
  if (groupOrder && req.method === "PUT") return reorderGroup(req, env, user, decodeURIComponent(groupOrder[1]));
  const groupItems = u.pathname.match(/^\/api\/groups\/([^/]+)\/items$/);
  if (groupItems && req.method === "POST") return addGroupItems(req, env, user, decodeURIComponent(groupItems[1]));
  const groupItem = u.pathname.match(/^\/api\/groups\/([^/]+)\/items\/([^/]+)$/);
  if (groupItem && req.method === "DELETE") return removeGroupItem(env, user, decodeURIComponent(groupItem[1]), decodeURIComponent(groupItem[2]));
  const group = u.pathname.match(/^\/api\/groups\/([^/]+)$/);
  if (group && req.method === "PUT") return updateGroup(req, env, user, decodeURIComponent(group[1]));
  if (group && req.method === "DELETE") return deleteGroup(env, user, decodeURIComponent(group[1]));
  if (u.pathname === "/api/albums" && req.method === "GET") return listAlbums(env, user);
  if (u.pathname === "/api/albums" && req.method === "POST") return createAlbum(req, env, user);
  const albumItems = u.pathname.match(/^\/api\/albums\/([^/]+)\/items$/);
  if (albumItems && req.method === "POST") return addAlbumItems(req, env, user, decodeURIComponent(albumItems[1]));
  const albumItem = u.pathname.match(/^\/api\/albums\/([^/]+)\/items\/([^/]+)$/);
  if (albumItem && req.method === "DELETE") return removeAlbumItem(env, user, decodeURIComponent(albumItem[1]), decodeURIComponent(albumItem[2]));
  const album = u.pathname.match(/^\/api\/albums\/([^/]+)$/);
  if (album && req.method === "PUT") return updateAlbum(req, env, user, decodeURIComponent(album[1]));
  if (album && req.method === "DELETE") return deleteAlbum(env, user, decodeURIComponent(album[1]));
  if (u.pathname === "/api/tags" && req.method === "GET") return listTags(env, user);
  if (u.pathname === "/api/tags" && req.method === "POST") return addTags(req, env, user, "manual");
  if (u.pathname === "/api/tags/remove" && req.method === "POST") return removeTags(req, env, user);
  if (u.pathname === "/api/tags/import" && req.method === "POST") return addTags(req, env, user, "imported");
  if (u.pathname === "/api/duplicates/decisions" && req.method === "GET") return listDuplicateDecisions(env, user);
  const dupDecision = u.pathname.match(/^\/api\/duplicates\/decisions\/([^/]+)$/);
  if (dupDecision && req.method === "PUT") return putDuplicateDecision(req, env, user, decodeURIComponent(dupDecision[1]));
  if (dupDecision && req.method === "DELETE") return deleteDuplicateDecision(env, user, decodeURIComponent(dupDecision[1]));
  if (u.pathname === "/api/shares" && req.method === "GET") return listShares(env, user);
  if (u.pathname === "/api/shares" && req.method === "POST") return createShare(req, env, user);
  const shareFb = u.pathname.match(/^\/api\/shares\/([^/]+)\/feedback$/);
  if (shareFb && req.method === "GET") return shareFeedback(env, user, decodeURIComponent(shareFb[1]));
  const shareOne = u.pathname.match(/^\/api\/shares\/([^/]+)$/);
  if (shareOne && req.method === "DELETE") return revokeShare(env, user, decodeURIComponent(shareOne[1]));
  const assets = u.pathname.match(/^\/api\/galleries\/([^/]+)\/assets$/);
  if (assets && req.method === "GET") return listAssets(env, user, decodeURIComponent(assets[1]));
  const del = u.pathname.match(/^\/api\/galleries\/([^/]+)$/);
  if (del && req.method === "DELETE") return deleteGallery(env, user, decodeURIComponent(del[1]));
  return json({ error: "Not found" }, 404);
}
export default {
  async fetch(req, env) {
    try {
      requireConfig(env);
      await ensureSchema(env);
      return await route(req, env);
    } catch (e) {
      console.error("Bruma API error:", e);
      return json({ error: e.message || "Internal server error" }, e.status || 500);
    }
  }
};
