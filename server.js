import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const {
  DIFY_API_KEY,
  DIFY_API_URL = 'https://api.dify.ai/v1',
  PORT = 3000,
  APP_TITLE = 'Lumi',
} = process.env;

if (!DIFY_API_KEY) {
  console.error('❌ Falta DIFY_API_KEY. Copia .env.example a .env y complétalo.');
  process.exit(1);
}

const BASE = DIFY_API_URL.replace(/\/+$/, '');
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

/* ------------------------------------------------------------------ */
/* Páginas: "/" es la presentación y "/chat" el chat.                  */
/* El marcador %APP_TITLE% del HTML se sustituye por el nombre del bot. */
/* ------------------------------------------------------------------ */
const htmlEscape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SAFE_TITLE = htmlEscape(APP_TITLE);

const page = (file) => (req, res, next) =>
  fs.readFile(path.join(__dirname, 'views', file), 'utf8')
    .then((html) => res.type('html').send(html.replaceAll('%APP_TITLE%', SAFE_TITLE)))
    .catch(next);

app.get('/', page('index.html'));
app.get('/chat', page('chat.html'));

app.use(express.static(path.join(__dirname, 'public'), { index: false }));
// Librerías del navegador servidas localmente (sin depender de un CDN)
app.get('/vendor/marked.min.js', (req, res) =>
  res.sendFile(path.join(__dirname, 'node_modules/marked/marked.min.js')));
app.get('/vendor/purify.min.js', (req, res) =>
  res.sendFile(path.join(__dirname, 'node_modules/dompurify/dist/purify.min.js')));

/* ------------------------------------------------------------------ */
/* Identidad del usuario: cookie HttpOnly con un id anónimo.           */
/* Si tu web ya tiene login, sustituye req.uid por el id de tu usuario. */
/* ------------------------------------------------------------------ */
app.use('/api', (req, res, next) => {
  const match = /(?:^|;\s*)uid=([\w-]{8,64})/.exec(req.headers.cookie || '');
  let uid = match?.[1];
  if (!uid) {
    uid = crypto.randomUUID();
    res.setHeader(
      'Set-Cookie',
      `uid=${uid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`
    );
  }
  req.uid = uid;
  next();
});

/* ------------------------------------------------------------------ */
/* Cliente para la Service API de Dify                                 */
/* ------------------------------------------------------------------ */
function dify(pathname, { method = 'GET', query, body, signal } = {}) {
  const url = new URL(BASE + pathname);
  for (const [k, v] of Object.entries(query || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  }
  return fetch(url, {
    method,
    signal,
    headers: {
      Authorization: `Bearer ${DIFY_API_KEY}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function safeFilename(rawName, fallback = 'archivo') {
  let name = String(rawName || fallback);
  try {
    name = decodeURIComponent(name);
  } catch { /* conservar si no estaba codificado */ }
  const clean = path.basename(name).replace(/[\r\n\0<>:"/\\|?*]/g, '_').trim();
  return (clean || fallback).slice(0, 120);
}

function difyMultipart(pathname, { buffer, mime, filename, uid }) {
  const form = new FormData();
  const cleanMime = String(mime || 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
  form.append('file', new Blob([buffer], { type: cleanMime }), safeFilename(filename));
  form.append('user', uid);

  return fetch(BASE + pathname, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${DIFY_API_KEY}`,
    },
    body: form,
  });
}

// Reenvía la respuesta JSON de Dify tal cual (incluidos los errores).
async function relay(res, r) {
  const text = await r.text();
  res.status(r.status).type('application/json').send(text || '{}');
}

// Envuelve handlers async y devuelve 502 si Dify no responde.
const route = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.status(502).json({ message: 'No se pudo conectar con Dify' });
    } else {
      res.end();
    }
  }
};

// Evita que un id manipulado altere la ruta hacia Dify.
const ID_RE = /^[\w-]{1,64}$/;
app.param('id', (req, res, next, id) =>
  ID_RE.test(id) ? next() : res.status(400).json({ message: 'id no válido' })
);

const ALLOWED_FILE_TYPES = new Set(['document', 'image', 'audio', 'video', 'custom']);
const ALLOWED_RATINGS = new Set(['like', 'dislike']);

function normalizeFileUploadConfig(fu) {
  const enabled = Boolean(fu?.enabled || fu?.image?.enabled);
  const allowedTypes = Array.isArray(fu?.allowed_file_types) && fu.allowed_file_types.length
    ? fu.allowed_file_types
    : fu?.image?.enabled
      ? ['image']
      : ['document', 'image'];
  const allowedExtensions = Array.isArray(fu?.allowed_file_extensions)
    ? fu.allowed_file_extensions
    : [];
  const rawLimit = Number(fu?.number_limits ?? fu?.image?.number_limits ?? 5);
  const numberLimits = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 10) : 5;

  return {
    enabled,
    number_limits: numberLimits,
    allowed_file_types: allowedTypes,
    allowed_file_extensions: allowedExtensions,
  };
}

function sanitizeFiles(rawFiles) {
  if (!Array.isArray(rawFiles)) return [];
  const out = [];
  for (const f of rawFiles.slice(0, 10)) {
    if (!f || typeof f !== 'object') continue;
    const type = typeof f.type === 'string' && ALLOWED_FILE_TYPES.has(f.type) ? f.type : 'document';
    const uploadFileId = typeof f.upload_file_id === 'string' && ID_RE.test(f.upload_file_id)
      ? f.upload_file_id
      : '';
    if (!uploadFileId) continue;
    out.push({
      type,
      transfer_method: 'local_file',
      upload_file_id: uploadFileId,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Endpoints que consume el frontal                                    */
/* ------------------------------------------------------------------ */

// Configuración pública del frontal + parámetros de la app de Dify
app.get('/api/config', route(async (req, res) => {
  const r = await dify('/parameters', { query: { user: req.uid } });
  const params = r.ok ? await r.json() : {};
  res.json({
    title: APP_TITLE,
    opening_statement: params.opening_statement || '',
    suggested_questions: params.suggested_questions || [],
    suggested_questions_after_answer: Boolean(params.suggested_questions_after_answer?.enabled),
    speech_to_text: Boolean(params.speech_to_text?.enabled),
    text_to_speech: Boolean(params.text_to_speech?.enabled),
    retriever_resource: params.retriever_resource?.enabled !== false,
    user_input_form: Array.isArray(params.user_input_form) ? params.user_input_form : [],
    file_upload: normalizeFileUploadConfig(params.file_upload),
  });
}));

// Lista de conversaciones del usuario
app.get('/api/conversations', route(async (req, res) => {
  const r = await dify('/conversations', {
    query: { user: req.uid, limit: 50, sort_by: '-updated_at' },
  });
  await relay(res, r);
}));

// Historial de una conversación
app.get('/api/conversations/:id/messages', route(async (req, res) => {
  const r = await dify('/messages', {
    query: {
      user: req.uid,
      conversation_id: req.params.id,
      limit: 100,
      first_id: ID_RE.test(req.query.first_id || '') ? req.query.first_id : undefined,
    },
  });
  await relay(res, r);
}));

// Renombrar conversación
app.post('/api/conversations/:id/name', route(async (req, res) => {
  const name = String(req.body?.name || '').slice(0, 100);
  const r = await dify(`/conversations/${req.params.id}/name`, {
    method: 'POST',
    body: { name, auto_generate: !name, user: req.uid },
  });
  await relay(res, r);
}));

// Borrar conversación
app.delete('/api/conversations/:id', route(async (req, res) => {
  const r = await dify(`/conversations/${req.params.id}`, {
    method: 'DELETE',
    body: { user: req.uid },
  });
  if (r.status === 204) return res.status(204).end();
  await relay(res, r);
}));

// Enviar mensaje con respuesta en streaming (SSE)
app.post('/api/chat', route(async (req, res) => {
  const { query, conversation_id = '', inputs = {}, files = [] } = req.body || {};
  if (typeof query !== 'string' || !query.trim()) {
    return res.status(400).json({ message: 'El mensaje está vacío' });
  }

  const safeFiles = sanitizeFiles(files);

  // Si el navegador corta la conexión, cortamos también la petición a Dify.
  const ac = new AbortController();
  res.on('close', () => ac.abort());

  const r = await dify('/chat-messages', {
    method: 'POST',
    signal: ac.signal,
    body: {
      inputs: typeof inputs === 'object' && inputs && !Array.isArray(inputs) ? inputs : {},
      query: query.slice(0, 8000),
      response_mode: 'streaming',
      conversation_id: ID_RE.test(conversation_id) ? conversation_id : '',
      user: req.uid,
      ...(safeFiles.length ? { files: safeFiles } : {}),
    },
  });

  if (!r.ok || !r.body) return relay(res, r);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // evita que nginx acumule el stream
  });
  Readable.fromWeb(r.body)
    .on('error', () => res.end())
    .pipe(res);
}));

// Detener una respuesta en curso
app.post('/api/chat/:id/stop', route(async (req, res) => {
  const r = await dify(`/chat-messages/${req.params.id}/stop`, {
    method: 'POST',
    body: { user: req.uid },
  });
  await relay(res, r);
}));

// Valoración de una respuesta (like / dislike / null)
app.post('/api/messages/:id/feedbacks', route(async (req, res) => {
  const rawRating = req.body?.rating ?? null;
  if (rawRating !== null && (typeof rawRating !== 'string' || !ALLOWED_RATINGS.has(rawRating))) {
    return res.status(400).json({ message: 'Valoración no válida' });
  }
  const content = typeof req.body?.content === 'string' ? req.body.content.trim().slice(0, 500) : '';
  const r = await dify(`/messages/${req.params.id}/feedbacks`, {
    method: 'POST',
    body: {
      rating: rawRating,
      user: req.uid,
      ...(content ? { content } : {}),
    },
  });
  await relay(res, r);
}));

// Preguntas sugeridas de seguimiento tras una respuesta
app.get('/api/messages/:id/suggested', route(async (req, res) => {
  const r = await dify(`/messages/${req.params.id}/suggested`, {
    query: { user: req.uid },
  });
  await relay(res, r);
}));

// Subida de documentos / imágenes hacia Dify
app.post(
  '/api/files/upload',
  express.raw({ type: '*/*', limit: '15mb' }),
  route(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ message: 'El archivo está vacío' });
    }
    const r = await difyMultipart('/files/upload', {
      buffer: req.body,
      mime: req.headers['content-type'] || 'application/octet-stream',
      filename: req.headers['x-file-name'] || 'documento',
      uid: req.uid,
    });
    await relay(res, r);
  })
);

// Transcripción de audio a texto
app.post(
  '/api/audio-to-text',
  express.raw({ type: '*/*', limit: '15mb' }),
  route(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ message: 'No se recibió audio' });
    }
    const r = await difyMultipart('/audio-to-text', {
      buffer: req.body,
      mime: req.headers['content-type'] || 'audio/webm',
      filename: req.headers['x-file-name'] || 'audio.webm',
      uid: req.uid,
    });
    await relay(res, r);
  })
);

// Síntesis de texto a voz
app.post('/api/text-to-speech', route(async (req, res) => {
  const rawMessageId = req.body?.message_id;
  const messageId = typeof rawMessageId === 'string' && ID_RE.test(rawMessageId) ? rawMessageId : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 4000) : '';

  if (!messageId && !text) {
    return res.status(400).json({ message: 'Falta message_id o text para generar audio' });
  }

  const r = await dify('/text-to-speech', {
    method: 'POST',
    body: {
      ...(messageId ? { message_id: messageId } : {}),
      ...(text ? { text } : {}),
      user: req.uid,
    },
  });

  if (!r.ok || !r.body) return relay(res, r);

  res.writeHead(200, {
    'Content-Type': r.headers.get('content-type') || 'audio/mpeg',
    'Cache-Control': 'no-store',
  });
  Readable.fromWeb(r.body)
    .on('error', () => res.end())
    .pipe(res);
}));

// Healthcheck para que el hosting detecte que la app está viva
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', app: APP_TITLE });
});

app.listen(PORT, () => {
  console.log(`✅ Chat listo en http://localhost:${PORT}  →  Dify: ${BASE}`);
});
