import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { DatabaseSync } from 'node:sqlite';

const root = resolve(process.argv[2] ?? '.');
const apply = process.argv.includes('--apply');
const maxBytes = 50_000_000;
const bucket = 'delmar-media';

async function migrate() {
  const db = new DatabaseSync(join(root, 'data', 'mural.sqlite'), { readOnly: true });
  let stories, media, cover;
  db.exec('BEGIN');
  try {
    stories = db.prepare('SELECT id, title, category, image, story, published_at FROM stories ORDER BY id').all();
    media = db.prepare('SELECT id, name, type, size FROM media ORDER BY rowid').all();
    cover = db.prepare('SELECT slot, media_id FROM mural_cover WHERE slot = 1').get();
  } finally {
    db.close();
  }

  for (const item of media) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(item.id)) {
      throw new Error('O banco local contém um identificador de mídia inválido.');
    }
    const file = await stat(join(root, 'data', 'media', item.id));
    if (!file.isFile() || file.size !== item.size || file.size > maxBytes) {
      throw new Error(`Confira o arquivo "${item.name}". Ele deve existir, corresponder ao cadastro e ter até 50 MB.`);
    }
  }
  console.log(`${stories.length} publicações, ${media.length} mídias e ${cover ? 'uma' : 'nenhuma'} capa personalizada.`);
  if (!apply) return;

  loadEnvFile(join(root, '.env'));
  const key = process.env.SUPABASE_SECRET_KEY;
  const url = process.env.SUPABASE_URL;
  if (!key?.startsWith('sb_secret_') || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url ?? '')) {
    throw new Error('Defina SUPABASE_URL e SUPABASE_SECRET_KEY no .env do Delmar.');
  }

  async function request(path, options = {}) {
    const response = await fetch(url + path, {
      ...options,
      redirect: 'error',
      headers: { apikey: key, ...options.headers },
    });
    if (!response.ok) throw new Error(`Supabase devolveu HTTP ${response.status} em ${path.split('?')[0]}.`);
    return response;
  }

  // Check the tables and private bucket before transferring any files.
  for (const table of ['stories', 'media', 'mural_cover']) {
    await request(`/rest/v1/${table}?select=*&limit=0`);
  }
  const storage = await request(`/storage/v1/bucket/${bucket}`).then((response) => response.json());
  if (storage.public !== false) throw new Error('O bucket delmar-media precisa ser privado.');

  async function insert(table, keyColumn, rows) {
    for (let index = 0; index < rows.length; index += 100) {
      await request(`/rest/v1/${table}?on_conflict=${keyColumn}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify(rows.slice(index, index + 100)),
      });
    }
  }

  for (const item of media) {
    const file = createReadStream(join(root, 'data', 'media', item.id));
    const path = `/storage/v1/object/${bucket}/${item.id}`;
    try {
      await request(path, {
        method: 'POST',
        headers: { 'Content-Type': item.type, 'Content-Length': String(item.size), 'x-upsert': 'true' },
        body: file,
        duplex: 'half',
      });
    } finally {
      file.destroy();
    }
  }
  await insert('media', 'id', media);
  await insert('stories', 'id', stories.map((item) => ({
    ...item,
    published_at: item.published_at.replace(' ', 'T') + 'Z',
  })));
  if (cover) await insert('mural_cover', 'slot', [cover]);
  console.log('Transferência concluída. Os arquivos locais continuam no computador.');
  console.log('Antes de criar novas publicações no Supabase, execute no SQL Editor:');
  console.log("select setval('public.stories_id_seq', coalesce((select max(id) from public.stories), 0) + 1, false);");
}

migrate().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
