import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { loadEnvFile } from 'node:process';
import { createMediaLibrary, mediaPath } from './media.js';
import { createSupabaseStore } from './supabase-store.js';

try {
  loadEnvFile(new URL('./.env', import.meta.url));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const data = new URL('./data/', import.meta.url);
async function createLocalStore() {
  await mkdir(data, { recursive: true });
  const db = new DatabaseSync(new URL('mural.sqlite', data));
  db.exec(`CREATE TABLE IF NOT EXISTS stories (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL,
    image TEXT NOT NULL, story TEXT NOT NULL,
    published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  const media = await createMediaLibrary(db, new URL('media/', data));
  db.exec(`CREATE TABLE IF NOT EXISTS mural_cover (
    slot INTEGER PRIMARY KEY CHECK (slot = 1), media_id TEXT NOT NULL REFERENCES media(id)
  )`);
  return {
    media,
    getCover: db.prepare('SELECT media_id FROM mural_cover WHERE slot = 1'),
    setCover: db.prepare(`INSERT INTO mural_cover (slot, media_id) VALUES (1, ?)
      ON CONFLICT(slot) DO UPDATE SET media_id = excluded.media_id`),
    clearCover: db.prepare('DELETE FROM mural_cover WHERE slot = 1'),
    list: db.prepare(`SELECT stories.*, media.type AS mediaType FROM stories
      LEFT JOIN media ON stories.image = '/media/' || media.id ORDER BY stories.id DESC`),
    insert: db.prepare('INSERT INTO stories (title, category, image, story) VALUES (?, ?, ?, ?)'),
    update: db.prepare('UPDATE stories SET title = ?, category = ?, image = ?, story = ? WHERE id = ?'),
    remove: db.prepare('DELETE FROM stories WHERE id = ?'),
  };
}

const { SUPABASE_URL: supabaseUrl, SUPABASE_SECRET_KEY: supabaseKey } = process.env;
const onRender = process.env.RENDER === 'true';
const onVercel = process.env.VERCEL === '1';
if ((onRender || onVercel) && (!supabaseUrl || !supabaseKey)) {
  throw new Error('Configure SUPABASE_URL e SUPABASE_SECRET_KEY no Render.');
}
const useSupabase = Boolean(supabaseUrl || supabaseKey);
const { media, getCover, setCover, clearCover, list, insert, update, remove } = useSupabase
  ? await createSupabaseStore(supabaseUrl, supabaseKey, onVercel ? new URL('file:///tmp/delmar-upload/') : new URL('upload-temp/', data))
  : await createLocalStore();
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/admin', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);
const categories = ['Mutirões', 'Educação ambiental', 'Comunidade'];
const adminPassword = process.env.DELMAR_ADMIN_PASSWORD;

async function serveLogo(res) {
  for (const [extension, type] of [['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg']]) {
    try {
      const image = await readFile(new URL(`./public/logo-delmar.${extension}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
      return res.end(image);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  res.writeHead(204);
  res.end();
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function validImage(value) {
  if (!value) return true;
  const id = mediaPath.exec(value)?.[1];
  if (id) return Boolean(await media.find.get(id));
  return URL.canParse(value) && new URL(value).protocol === 'https:';
}

function isAdmin(req) {
  if (!adminPassword) return false;
  const expected = Buffer.from(`Bearer ${encodeURIComponent(adminPassword)}`);
  const received = Buffer.from(req.headers.authorization ?? '', 'latin1');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export async function handler(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (path === '/logo-delmar' && req.method === 'GET') return await serveLogo(res);
    if (path === '/api/acoes' && req.method === 'GET') return json(res, 200, await list.all());
    if (path === '/api/capa' && req.method === 'GET') {
      const cover = await getCover.get();
      return json(res, 200, {
        mediaId: cover?.media_id ?? null,
        mediaType: cover ? (await media.find.get(cover.media_id))?.type ?? null : null,
      });
    }
    const mediaId = mediaPath.exec(path)?.[1];
    if (mediaId && ['GET', 'HEAD'].includes(req.method)) {
      if (await media.serve(req, res, mediaId, isAdmin(req) || (await getCover.get())?.media_id === mediaId)) return;
      return json(res, 404, { error: 'Arquivo não encontrado.' });
    }
    if (path === '/api/admin/media' && ['GET', 'POST'].includes(req.method)) {
      if (!isAdmin(req)) return json(res, 401, { error: 'Entre no painel novamente.' });
      if (req.method === 'GET') return json(res, 200, await media.list.all());
      if (onVercel && Number(req.headers['content-length']) > 4_000_000) return json(res, 413, { error: 'Nesta hospedagem, envie arquivos de até 4 MB.' });
      const { status, media: item, error } = await media.upload(req);
      return json(res, status, item ?? { error });
    }
    if (path === '/api/admin/media/direct' && req.method === 'POST') {
      if (!isAdmin(req)) return json(res, 401, { error: 'Entre no painel novamente.' });
      if (!media.prepareUpload) return json(res, 200, { direct: false });
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) return json(res, 413, { error: 'Dados do arquivo muito grandes.' });
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return json(res, 400, { error: 'Envie um JSON válido.' }); }
      const result = body?.id ? await media.finishUpload(body) : await media.prepareUpload(body);
      return json(res, result.status, result.media ?? { error: result.error });
    }
    const storyId = /^\/api\/acoes\/([1-9]\d{0,14})$/.exec(path)?.[1];
    const isLogin = path === '/api/admin/login' && req.method === 'POST';
    const isCreate = path === '/api/acoes' && req.method === 'POST';
    const isUpdate = storyId && req.method === 'PUT';
    const isDelete = storyId && req.method === 'DELETE';
    const isCoverUpdate = path === '/api/capa' && req.method === 'PUT';
    if (isLogin || isCreate || isUpdate || isDelete || isCoverUpdate) {
      if (!adminPassword) return json(res, 503, { error: 'Preencha DELMAR_ADMIN_PASSWORD no arquivo .env e reinicie o servidor.' });
      if (!isAdmin(req)) {
        return json(res, 401, { error: 'Senha de publicação inválida.' });
      }
      if (isLogin) return json(res, 200, { ok: true });
      if (isDelete) {
        const { changes } = await remove.run(Number(storyId));
        return changes ? json(res, 200, { ok: true }) : json(res, 404, { error: 'Ação não encontrada.' });
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) return json(res, 413, { error: 'O conteúdo excede o tamanho permitido.' });
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return json(res, 400, { error: 'Envie um JSON válido.' }); }
      if (isCoverUpdate) {
        if (body?.mediaId === null) {
          await clearCover.run();
          return json(res, 200, { mediaId: null });
        }
        const item = typeof body?.mediaId === 'string' ? await media.find.get(body.mediaId) : undefined;
        if (!item || !(item.type.startsWith('image/') || item.type === 'video/mp4')) {
          return json(res, 400, { error: 'Escolha uma foto ou um vídeo MP4 da biblioteca.' });
        }
        await setCover.run(item.id);
        return json(res, 200, { mediaId: item.id });
      }
      const fields = ['title', 'category', 'image', 'story'];
      if (!body || fields.some((key) => typeof body[key] !== 'string')) {
        return json(res, 400, { error: 'Preencha os campos da ação.' });
      }
      const [title, category, image, story] = fields.map((key) => body[key].trim());
      if (!title || title.length > 100 || !categories.includes(category) || image.length > 2048 || !story || story.length > 3000 || !(await validImage(image))) {
        return json(res, 400, { error: 'Confira o título, a categoria, o link HTTPS e o texto.' });
      }
      if (isUpdate) {
        const { changes } = await update.run(title, category, image, story, Number(storyId));
        return changes ? json(res, 200, { id: Number(storyId) }) : json(res, 404, { error: 'Ação não encontrada.' });
      }
      const { lastInsertRowid } = await insert.run(title, category, image, story);
      return json(res, 201, { id: lastInsertRowid });
    }
    if (req.method === 'GET' && assets.has(path)) {
      const [name, type] = assets.get(path);
      const content = await readFile(new URL(`./public/${name}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'X-Content-Type-Options': 'nosniff' });
      return res.end(content);
    }
    return json(res, 404, { error: 'Página não encontrada.' });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) return json(res, 500, { error: 'Não foi possível concluir a solicitação.' });
    res.end();
  }
}

if (!onVercel) {
const server = createServer({ requestTimeout: 0 }, handler);
const port = Number(process.env.PORT ?? 3000);
const host = onRender ? '0.0.0.0' : '127.0.0.1';
server.listen(port, host, () => console.log(
  `Mural Delmar em ${process.env.RENDER_EXTERNAL_URL ?? `http://127.0.0.1:${server.address().port}`} (${useSupabase ? 'Supabase' : 'SQLite local'})`,
));

}
