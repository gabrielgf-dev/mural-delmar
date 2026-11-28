import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, stat, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

const formats = {
  'image/jpeg': (bytes) => bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])),
  'image/png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  'image/webp': (bytes) => bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  'video/mp4': (bytes) => bytes.toString('ascii', 4, 8) === 'ftyp',
  'video/webm': (bytes) => bytes.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')),
};

export const mediaPath = /^\/media\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/;
const minimumPhotoSide = 480;

export async function streamMediaResponse(source, response) {
  let clientClosedFirst = false;
  function onClose() {
    clientClosedFirst = !response.writableFinished && !source.errored &&
      (!source.closed || source.readableEnded);
  }
  response.once('close', onClose);
  try {
    await pipeline(source, response);
  } catch (error) {
    if (!clientClosedFirst || error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
  } finally {
    response.removeListener('close', onClose);
  }
}

async function jpegDimensions(handle) {
  const segment = Buffer.alloc(9);
  let offset = 2;
  while (true) {
    const { bytesRead } = await handle.read(segment, 0, segment.length, offset);
    if (bytesRead < 4 || segment[0] !== 0xff) return null;
    const marker = segment[1];
    if (marker === 0xff) {
      offset++;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return null;
    const length = segment.readUInt16BE(2);
    if (length < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (bytesRead < 9 || length < 8) return null;
      return [segment.readUInt16BE(7), segment.readUInt16BE(5)];
    }
    offset += length + 2;
  }
}

function photoDimensions(type, header, handle) {
  if (type === 'image/jpeg') return jpegDimensions(handle);
  if (type === 'image/png' && header.toString('ascii', 12, 16) === 'IHDR') {
    return [header.readUInt32BE(16), header.readUInt32BE(20)];
  }
  if (type !== 'image/webp') return null;
  switch (header.toString('ascii', 12, 16)) {
    case 'VP8X':
      return [header.readUIntLE(24, 3) + 1, header.readUIntLE(27, 3) + 1];
    case 'VP8L': {
      if (header[20] !== 0x2f) return null;
      const dimensions = header.readUInt32LE(21);
      return [(dimensions & 0x3fff) + 1, ((dimensions >>> 14) & 0x3fff) + 1];
    }
    case 'VP8 ':
      if (!header.subarray(23, 26).equals(Buffer.from([0x9d, 0x01, 0x2a]))) return null;
      return [header.readUInt16LE(26) & 0x3fff, header.readUInt16LE(28) & 0x3fff];
    default:
      return null;
  }
}

export function createMediaUpload(directory, save, maxBytes = Infinity) {
  return async function upload(req) {
    const type = req.headers['content-type'];
    if (Number(req.headers['content-length']) > maxBytes) {
      return { status: 413, error: 'O Supabase gratuito aceita arquivos de até 50 MB.' };
    }
    let name;
    try { name = decodeURIComponent(req.headers['x-file-name'] ?? '').trim(); }
    catch { return { status: 400, error: 'Nome de arquivo inválido.' }; }
    if (!name || name.length > 255 || !Object.hasOwn(formats, type)) {
      return { status: 415, error: 'Escolha uma foto JPEG, PNG ou WebP, ou um vídeo MP4 ou WebM.' };
    }
    const id = randomUUID();
    const file = new URL(id, directory);
    let keepLocalFile = false;
    try {
      // Stream browser uploads to disk without buffering the file in memory.
      await pipeline(req, createWriteStream(file, { flags: 'wx' }));
      const handle = await open(file, 'r');
      const header = Buffer.alloc(30);
      try {
        await handle.read(header);
        if (!formats[type](header)) return { status: 415, error: 'O formato do arquivo não corresponde ao informado.' };
        if (type.startsWith('image/')) {
          const dimensions = await photoDimensions(type, header, handle);
          if (!dimensions?.every((side) => side > 0)) {
            return { status: 415, error: 'Não foi possível ler as dimensões da foto.' };
          }
          if (Math.min(...dimensions) < minimumPhotoSide) {
            return { status: 422, error: `A foto tem ${dimensions.join(' × ')} pixels. Envie uma com pelo menos ${minimumPhotoSide} pixels de largura e de altura.` };
          }
        }
      } finally {
        await handle.close();
      }
      const { size } = await stat(file);
      if (size > maxBytes) return { status: 413, error: 'O Supabase gratuito aceita arquivos de até 50 MB.' };
      const media = { id, name, type, size };
      keepLocalFile = await save(media, file);
      return { status: 201, media };
    } finally {
      if (!keepLocalFile) {
        await unlink(file).catch((error) => {
          if (error.code !== 'ENOENT') console.error(error);
        });
      }
    }
  };
}

export async function createMediaLibrary(db, directory) {
  await mkdir(directory, { recursive: true });
  db.exec(`CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL
  )`);
  const find = db.prepare('SELECT * FROM media WHERE id = ?');
  const list = db.prepare('SELECT * FROM media ORDER BY rowid DESC');
  const add = db.prepare('INSERT INTO media (id, name, type, size) VALUES (?, ?, ?, ?)');
  const published = db.prepare('SELECT 1 FROM stories WHERE image = ? LIMIT 1');
  const fileFor = (id) => new URL(id, directory);
  const upload = createMediaUpload(directory, ({ id, name, type, size }) => {
    add.run(id, name, type, size);
    return true;
  });

  async function serve(req, res, id, admin) {
    const item = find.get(id);
    if (!item || (!admin && !published.get(`/media/${id}`))) return false;
    const file = fileFor(id);
    const handle = await open(file, 'r').catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!handle) return false;

    try {
      const range = req.headers.range;
      let start = 0;
      let end = item.size - 1;
      const headers = {
        'Content-Type': item.type,
        'Content-Length': item.size,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, no-cache',
        'X-Content-Type-Options': 'nosniff',
      };
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match?.[1]) {
          start = Number(match[1]);
          if (match[2]) end = Math.min(end, Number(match[2]));
        } else if (match?.[2]) {
          start = Math.max(0, item.size - Number(match[2]));
        }
        if ((!match?.[1] && !match?.[2]) || !Number.isSafeInteger(start) || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${item.size}` });
          res.end();
          return true;
        }
        headers['Content-Range'] = `bytes ${start}-${end}/${item.size}`;
        headers['Content-Length'] = end - start + 1;
      }
      res.writeHead(range ? 206 : 200, headers);
      if (req.method === 'HEAD') res.end();
      else await streamMediaResponse(createReadStream(file, { fd: handle, autoClose: false, start, end }), res);
      return true;
    } finally {
      await handle.close();
    }
  }

  return { find, list, upload, serve };
}
