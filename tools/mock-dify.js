/**
 * Simulador mínimo de la Service API de Dify, para probar el frontal
 * sin una app real. Uso:
 *   npm run mock            (escucha en http://localhost:5001/v1)
 *   DIFY_API_URL=http://localhost:5001/v1 DIFY_API_KEY=test npm start
 */
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = process.env.MOCK_PORT || 5001;
const conversations = new Map(); // id -> { id, name, user, created_at, updated_at, messages: [] }
const now = () => Math.floor(Date.now() / 1000);

const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
};
const readBody = (req) =>
  new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } });
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname.replace(/^\/v1/, '');

  if (!req.headers.authorization?.startsWith('Bearer ')) {
    return json(res, 401, { code: 'unauthorized', message: 'Falta la API Key' });
  }

  if (req.method === 'GET' && p === '/parameters') {
    return json(res, 200, {
      opening_statement: '¡Hola! Soy un bot de prueba (simulador de Dify). Pregúntame lo que quieras.',
      suggested_questions: ['¿Qué puedes hacer?', 'Muéstrame una tabla en Markdown'],
    });
  }

  if (req.method === 'GET' && p === '/conversations') {
    const user = url.searchParams.get('user');
    const data = [...conversations.values()]
      .filter((c) => c.user === user)
      .sort((a, b) => b.updated_at - a.updated_at)
      .map(({ messages, user, ...c }) => c);
    return json(res, 200, { data, has_more: false, limit: 50 });
  }

  if (req.method === 'GET' && p === '/messages') {
    const c = conversations.get(url.searchParams.get('conversation_id'));
    if (!c || c.user !== url.searchParams.get('user')) {
      return json(res, 404, { code: 'not_found', message: 'Conversation Not Exists.' });
    }
    return json(res, 200, { data: c.messages, has_more: false, limit: 100 });
  }

  let m;
  if (req.method === 'POST' && (m = p.match(/^\/conversations\/([\w-]+)\/name$/))) {
    const body = await readBody(req);
    const c = conversations.get(m[1]);
    if (!c) return json(res, 404, { message: 'Conversation Not Exists.' });
    c.name = body.auto_generate ? c.messages[0]?.query.slice(0, 30) || c.name : body.name;
    return json(res, 200, { id: c.id, name: c.name });
  }

  if (req.method === 'DELETE' && (m = p.match(/^\/conversations\/([\w-]+)$/))) {
    conversations.delete(m[1]);
    res.writeHead(204);
    return res.end();
  }

  if (req.method === 'POST' && /^\/chat-messages\/[\w-]+\/stop$/.test(p)) {
    return json(res, 200, { result: 'success' });
  }

  if (req.method === 'POST' && p === '/chat-messages') {
    const body = await readBody(req);
    let c = conversations.get(body.conversation_id);
    if (!c) {
      const id = crypto.randomUUID();
      c = { id, name: 'Nueva conversación', user: body.user, created_at: now(), updated_at: now(), messages: [] };
      conversations.set(id, c);
      setTimeout(() => (c.name = body.query.slice(0, 30)), 1000); // título "auto-generado"
    }
    const message_id = crypto.randomUUID();
    const task_id = crypto.randomUUID();
    const lower = body.query.toLowerCase();
    const answer = lower.includes('tabla')
      ? 'Aquí tienes una tabla:\n\n| Plan | Precio |\n|---|---|\n| Básico | $10 |\n| Pro | $25 |\n\n¿Algo más?'
      : lower.includes('razona') || lower.includes('piensa')
        ? '<think>Analizando la pregunta paso a paso...\nVerificando ejemplos de código...</think>\n\nAquí tienes un ejemplo tras analizarlo:\n\n```js\nfunction saludar(nombre) {\n  return `Hola, ${nombre}`;\n}\nconsole.log(saludar("Lumi"));\n```'
        : `Has dicho: **${body.query}**.\n\nEsta respuesta viene del *simulador*; con tu API Key real responderá tu bot de Dify.\n\n\`\`\`js\nconsole.log("streaming ok");\n\`\`\``;

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
    let aborted = false;
    res.on('close', () => (aborted = true));

    send({ event: 'workflow_started', task_id, conversation_id: c.id, message_id });
    send({ event: 'node_started', task_id, conversation_id: c.id, data: { title: 'Buscando en la base de conocimiento' } });
    await sleep(600);
    for (const chunk of answer.match(/.{1,6}/gs)) {
      if (aborted) return;
      send({ event: 'message', task_id, conversation_id: c.id, message_id, answer: chunk, created_at: now() });
      await sleep(25);
    }
    c.messages.push({ id: message_id, conversation_id: c.id, query: body.query, answer, created_at: now() });
    c.updated_at = now();
    send({ event: 'message_end', task_id, conversation_id: c.id, message_id, metadata: {} });
    return res.end();
  }

  json(res, 404, { message: 'Not found' });
}).listen(PORT, () => console.log(`🧪 Mock de Dify en http://localhost:${PORT}/v1`));
