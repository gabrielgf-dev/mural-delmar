import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createMediaUpload, mediaPath, streamMediaResponse } from './media.js';

export async function createSupabaseStore(url, key, temporaryDirectory) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url ?? '') || !key?.startsWith('sb_secret_')) {
    throw new Error('Confira SUPABASE_URL e SUPABASE_SECRET_KEY no .env.');
  }
  await mkdir(temporaryDirectory, { recursive: true });
  const bucket = 'delmar-media';

  const request = (path, options = {}) => fetch(url + path, {
    ...options,
    redirect: 'error',
    headers: { apikey: key, ...options.headers },
  });

  async function rows(table, query, { method = 'GET', body, prefer } = {}) {
    const response = await request(`/rest/v1/${table}?${new URLSearchParams(query)}`, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(prefer && { Prefer: prefer }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Supabase: HTTP ${response.status} na tabela ${table}.`);
    const text = await response.text();
    return text.trim() ? JSON.parse(text) : [];
  }

  async function allRows(table, query) {
    const results = [];
    for (let offset = 0; ; offset += 100) {
      const page = await rows(table, { ...query, limit: 100, offset });
      results.push(...page);
      if (page.length < 100) return results;
    }
  }

  async function findMedia(id) {
    if (!mediaPath.test(`/media/${id}`)) return undefined;
    return (await rows('media', { id: `eq.${id}`, limit: 1 }))[0];
  }
  const getCover = async () => (await rows('mural_cover', { slot: 'eq.1', limit: 1 }))[0];
  const upload = createMediaUpload(temporaryDirectory, async (item, file) => {
    const stream = createReadStream(file);
    try {
      const object = await request(`/storage/v1/object/${bucket}/${item.id}`, {
        method: 'POST',
        headers: { 'Content-Type': item.type, 'Content-Length': String(item.size) },
        body: stream,
        duplex: 'half',
      });
      if (!object.ok) throw new Error(`Supabase Storage: HTTP ${object.status} ao enviar mídia.`);
      await object.body?.cancel();
    } finally {
      stream.destroy();
    }
    try {
      await rows('media', {}, { method: 'POST', body: item });
    } catch (error) {
      // An ambiguous response can mean that the metadata was saved.
      const stored = await findMedia(item.id).catch(() => null);
      if (!stored) throw error;
    }
    return false;
  }, 50_000_000);

  const allowedTypes = new Set(['image/jpeg','image/png','image/webp','video/mp4','video/webm']);
  function validUpload(item) {
    return item && typeof item.name === 'string' && item.name.trim() && item.name.length <= 255 &&
      allowedTypes.has(item.type) && Number.isSafeInteger(item.size) && item.size > 0 && item.size <= 50_000_000;
  }
  function signedUrl(path, signed) {
    const target = new URL(signed.startsWith('/storage/v1/') ? signed : '/storage/v1' + signed, url);
    if (target.origin !== url || target.pathname !== '/storage/v1' + path || !target.searchParams.has('token')) {
      throw new Error('URL assinada inválida.');
    }
    return target.toString();
  }
  async function prepareUpload(item) {
    if (!validUpload(item)) return { status: 400, error: 'Arquivo inválido ou acima de 50 MB.' };
    const id = randomUUID();
    const path = `/object/upload/sign/${bucket}/${id}`;
    const response = await request('/storage/v1' + path, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-upsert': 'false' }, body: '{}' });
    if (!response.ok) throw new Error(`Supabase: HTTP ${response.status} ao autorizar envio.`);
    const data = await response.json();
    return { status: 200, media: { id, uploadUrl: signedUrl(path, data.url) } };
  }
  async function finishUpload(item) {
    if (!validUpload(item) || !mediaPath.test('/media/' + item.id)) return { status: 400, error: 'Arquivo inválido.' };
    const existing = await findMedia(item.id);
    if (existing) return { status: 201, media: existing };
    const remote = await request(`/storage/v1/object/authenticated/${bucket}/${item.id}`, { headers: { 'Accept-Encoding': 'identity' } });
    if (!remote.ok || !remote.body) { await remote.body?.cancel(); return { status: 400, error: 'Arquivo ainda não encontrado.' }; }
    const actualType = remote.headers.get('content-type')?.split(';')[0];
    const size = Number(remote.headers.get('content-length'));
    if (actualType !== item.type || (size && size !== item.size)) {
      await remote.body.cancel();
      return { status: 415, error: 'Tipo ou tamanho do arquivo não confere.' };
    }
    const stream = Readable.fromWeb(remote.body);
    stream.headers = { 'content-type': actualType, 'content-length': String(size || item.size), 'x-file-name': encodeURIComponent(item.name) };
    const validate = createMediaUpload(temporaryDirectory, async (checked) => {
      if (checked.size !== item.size) throw new Error('Tamanho do arquivo não confere.');
      await rows('media', {}, { method: 'POST', body: { ...checked, id: item.id } });
      return false;
    }, 50_000_000);
    const result = await validate(stream);
    if (result.media) result.media.id = item.id;
    if (result.status !== 201) {
      await request(`/storage/v1/object/${bucket}/${item.id}`, { method: 'DELETE' }).then(r => r.body?.cancel()).catch(() => {});
    }
    return result;
  }
  async function serve(req, res, id, privileged) {
    const item = await findMedia(id);
    if (!item) return false;
    if (!privileged) {
      const published = await rows('stories', { image: `eq./media/${id}`, select: 'id', limit: 1 });
      if (!published.length) return false;
    }
    if (process.env.VERCEL === '1') {
      const path = `/object/sign/${bucket}/${id}`;
      const response = await request('/storage/v1' + path, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }) });
      if (!response.ok) throw new Error(`Supabase: HTTP ${response.status} ao abrir mídia.`);
      const data = await response.json();
      res.writeHead(307, { Location: signedUrl(path, data.signedURL ?? data.signedUrl), 'Cache-Control': 'private, no-store' });
      res.end();
      return true;
    }
    const remote = await request(`/storage/v1/object/authenticated/${bucket}/${id}`, {
      method: req.method,
      headers: { 'Accept-Encoding': 'identity', ...(req.headers.range && { Range: req.headers.range }) },
    });
    if (remote.status === 404) {
      await remote.body?.cancel();
      return false;
    }
    if (!remote.ok && remote.status !== 416) {
      await remote.body?.cancel();
      throw new Error(`Supabase Storage: HTTP ${remote.status} ao abrir mídia.`);
    }
    const headers = {
      'Content-Type': item.type,
      'Cache-Control': 'private, no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
    };
    for (const header of ['Content-Length', 'Content-Range']) {
      const value = remote.headers.get(header);
      if (value !== null) headers[header] = value;
    }
    res.writeHead(remote.status, headers);
    if (remote.body) await streamMediaResponse(Readable.fromWeb(remote.body), res);
    else res.end();
    return true;
  }

  async function listStories() {
    const [stories, media] = await Promise.all([
      allRows('stories', { order: 'id.desc' }),
      allRows('media', { select: 'id,type', order: 'id.asc' }),
    ]);
    const types = new Map(media.map(({ id, type }) => [id, type]));
    return stories.map((story) => ({ ...story, mediaType: types.get(mediaPath.exec(story.image)?.[1]) ?? null }));
  }

  return {
    media: { find: { get: findMedia }, list: { all: () => allRows('media', { order: 'name.asc,id.asc' }) }, upload, serve, prepareUpload, finishUpload },
    getCover: { get: getCover },
    setCover: { run: (id) => rows('mural_cover', { on_conflict: 'slot' }, {
      method: 'POST', body: { slot: 1, media_id: id }, prefer: 'resolution=merge-duplicates,return=minimal',
    }) },
    clearCover: { run: () => rows('mural_cover', { slot: 'eq.1' }, { method: 'DELETE' }) },
    list: { all: listStories },
    insert: { async run(title, category, image, story) {
      const [item] = await rows('stories', { select: 'id' }, {
        method: 'POST', body: { title, category, image, story }, prefer: 'return=representation',
      });
      return { lastInsertRowid: item.id };
    } },
    update: { async run(title, category, image, story, id) {
      const items = await rows('stories', { id: `eq.${id}`, select: 'id' }, {
        method: 'PATCH', body: { title, category, image, story }, prefer: 'return=representation',
      });
      return { changes: items.length };
    } },
    remove: { async run(id) {
      const items = await rows('stories', { id: `eq.${id}`, select: 'id' }, {
        method: 'DELETE', prefer: 'return=representation',
      });
      return { changes: items.length };
    } },
  };
}
