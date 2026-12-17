/**
 * Simulador de la Service API de Dify para desarrollo y pruebas de integración.
 * Uso:
 *   npm run mock            (escucha en http://localhost:5001/v1)
 *   DIFY_API_URL=http://localhost:5001/v1 DIFY_API_KEY=test npm start
 */
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = process.env.MOCK_PORT || 5001;
const conversations = new Map(); // id -> { id, name, user, created_at, updated_at, messages: [] }
const uploadedFiles = new Map(); // id -> { id, name, size, mime_type }
const now = () => Math.floor(Date.now() / 1000);

const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
};

const readRaw = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });

const readBody = async (req) => {
  const buf = await readRaw(req);
  try {
    return JSON.parse(buf.toString('utf8') || '{}');
  } catch {
    return {};
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// WAV PCM mínimo válido de 44 bytes (silencio corto para pruebas TTS)
function createSilentWav() {
  const buf = Buffer.alloc(44);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(0, 40);
  return buf;
}

const MOCK_CITATIONS = [
  {
    position: 1,
    dataset_name: 'Deontología Periodística',
    document_name: 'Código Deontológico del Periodismo (Art. 2 y 7)',
    score: 0.92,
    content:
      'El respeto a la verdad, la contrastación de fuentes y la protección del secreto profesional constituyen deberes esenciales cuando existe interés público relevante.',
  },
  {
    position: 2,
    dataset_name: 'Marco Legal y Derechos',
    document_name: 'Guía sobre Derecho a la Información e Intimidad',
    score: 0.86,
    content:
      'La ponderación entre libertad de información y derecho al honor o intimidad exige verificar la veracidad diligente, relevancia pública y proporcionalidad en la difusión de datos.',
  },
];

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname.replace(/^\/v1/, '');

  if (!req.headers.authorization?.startsWith('Bearer ')) {
    return json(res, 401, { code: 'unauthorized', message: 'Falta la API Key' });
  }

  if (req.method === 'GET' && p === '/parameters') {
    return json(res, 200, {
      opening_statement:
        'Hola, soy Lumi (simulador). Estoy diseñado para analizar, explicar y resolver consultas sobre dilemas éticos vinculados con la inteligencia artificial, el periodismo y la comunicación.',
      suggested_questions: [
        '¿Es ético ilustrar una noticia real con una imagen generada por inteligencia artificial?',
        '¿Qué criterios éticos aplican al publicar una filtración de interés público?',
        '¿Cómo ponderar el derecho a la información frente a la privacidad y los sesgos algorítmicos?',
      ],
      suggested_questions_after_answer: { enabled: true },
      speech_to_text: { enabled: true },
      text_to_speech: { enabled: true },
      retriever_resource: { enabled: true },
      user_input_form: [
        {
          select: {
            label: 'Enfoque del análisis',
            variable: 'enfoque',
            required: false,
            default: 'Equilibrado (Ética + Legal)',
            options: ['Equilibrado (Ética + Legal)', 'Deontología Periodística', 'Marco Legal'],
          },
        },
        {
          'text-input': {
            label: 'Jurisdicción o país (opcional)',
            variable: 'jurisdiccion',
            required: false,
            max_length: 80,
            default: '',
          },
        },
      ],
      file_upload: {
        enabled: true,
        number_limits: 5,
        allowed_file_types: ['document', 'image'],
        allowed_file_extensions: ['.pdf', '.txt', '.md', '.doc', '.docx', '.png', '.jpg'],
      },
    });
  }

  if (req.method === 'GET' && p === '/conversations') {
    const user = url.searchParams.get('user');
    const data = [...conversations.values()]
      .filter((c) => c.user === user)
      .sort((a, b) => b.updated_at - a.updated_at)
      .map(({ messages, user: _u, ...c }) => c);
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

  if (req.method === 'POST' && (m = p.match(/^\/messages\/([\w-]+)\/feedbacks$/))) {
    const body = await readBody(req);
    const msgId = m[1];
    for (const c of conversations.values()) {
      const found = c.messages.find((msg) => msg.id === msgId);
      if (found) {
        found.feedback = body.rating ? { rating: body.rating } : null;
      }
    }
    return json(res, 200, { result: 'success' });
  }

  if (req.method === 'GET' && (m = p.match(/^\/messages\/([\w-]+)\/suggested$/))) {
    return json(res, 200, {
      result: 'success',
      data: [
        '¿Qué riesgos legales existen si no se anonimiza a terceros?',
        '¿Cómo redactar una nota aclaratoria proporcional?',
      ],
    });
  }

  if (req.method === 'POST' && p === '/files/upload') {
    const raw = await readRaw(req);
    const rawStr = raw.toString('latin1');
    const nameMatch = rawStr.match(/filename="([^"]+)"/);
    const name = nameMatch ? nameMatch[1] : 'documento.txt';
    const id = crypto.randomUUID();
    const record = {
      id,
      name,
      size: raw.length,
      extension: name.includes('.') ? name.split('.').pop().toLowerCase() : 'txt',
      mime_type: 'text/plain',
      created_by: 'mock',
      created_at: now(),
    };
    uploadedFiles.set(id, record);
    return json(res, 201, record);
  }

  if (req.method === 'POST' && p === '/audio-to-text') {
    await readRaw(req);
    return json(res, 200, {
      text: 'Consulta dictada: ¿cómo actuar ante una fuente confidencial en un caso de interés público?',
    });
  }

  if (req.method === 'POST' && p === '/text-to-speech') {
    await readRaw(req);
    const wav = createSilentWav();
    res.writeHead(200, {
      'Content-Type': 'audio/wav',
      'Content-Length': String(wav.length),
    });
    return res.end(wav);
  }

  if (req.method === 'POST' && p === '/chat-messages') {
    const body = await readBody(req);
    let c = conversations.get(body.conversation_id);
    if (!c) {
      const id = crypto.randomUUID();
      c = { id, name: 'Nueva conversación', user: body.user, created_at: now(), updated_at: now(), messages: [] };
      conversations.set(id, c);
      setTimeout(() => (c.name = body.query.slice(0, 30)), 1000);
    }
    const message_id = crypto.randomUUID();
    const task_id = crypto.randomUUID();
    const lower = String(body.query || '').toLowerCase();

    const contextSummary = [];
    if (body.inputs?.enfoque) contextSummary.push(`Enfoque: **${body.inputs.enfoque}**`);
    if (body.inputs?.jurisdiccion) contextSummary.push(`Jurisdicción: **${body.inputs.jurisdiccion}**`);
    const fileNames = Array.isArray(body.files)
      ? body.files.map((f) => uploadedFiles.get(f.upload_file_id)?.name || f.upload_file_id)
      : [];
    if (fileNames.length) contextSummary.push(`Documentos adjuntos: ${fileNames.join(', ')}`);

    const headerNote = contextSummary.length ? `\n\n> ${contextSummary.join(' · ')}` : '';

    const answer = lower.includes('tabla')
      ? `Aquí tienes una tabla comparativa de análisis:${headerNote}\n\n| Criterio | Enfoque Deontológico | Enfoque Legal |\n|---|---|---|\n| Interés público | Prioriza el derecho de la ciudadanía a saber | Exige relevancia pública verificable |\n| Protección de fuentes | Secreto profesional estricto | Sujeto a garantías procesales |\n\n¿Deseas profundizar en algún punto?`
      : lower.includes('razona') || lower.includes('piensa')
        ? `<think>Identificando los bienes jurídicos y principios éticos en tensión...\nRevisando estándares de verificación periodística y proporcionalidad...</think>\n\n**Análisis preliminar del dilema**${headerNote}\n\n1. **Veracidad y contrastación:** antes de difundir, contrasta al menos dos fuentes independientes.\n2. **Proporcionalidad:** publica únicamente los datos estrictamente necesarios para el interés público.\n3. **Derecho de réplica:** ofrece oportunidad de respuesta previa a las personas aludidas.`
        : `Has planteado: **${body.query}**.${headerNote}\n\nDesde una perspectiva **ética, periodística y legal**, conviene evaluar:\n\n- **Interés público legítimo** frente a la exposición innecesaria de datos personales.\n- **Verificación diligente** de los hechos y custodia documental de las fuentes.\n\n*Nota: esta respuesta incluye citas de conocimiento simuladas para validar el frontal.*`;

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
    let aborted = false;
    res.on('close', () => (aborted = true));

    send({ event: 'workflow_started', task_id, conversation_id: c.id, message_id });
    send({ event: 'node_started', task_id, conversation_id: c.id, data: { title: 'Consultando fuentes normativas y deontológicas' } });
    await sleep(300);
    for (const chunk of answer.match(/.{1,12}/gs) || [answer]) {
      if (aborted) return;
      send({ event: 'message', task_id, conversation_id: c.id, message_id, answer: chunk, created_at: now() });
      await sleep(15);
    }

    const messageFiles = fileNames.map((name) => ({ name }));
    c.messages.push({
      id: message_id,
      conversation_id: c.id,
      query: body.query,
      answer,
      created_at: now(),
      message_files: messageFiles,
      retriever_resources: MOCK_CITATIONS,
      feedback: null,
    });
    c.updated_at = now();
    send({
      event: 'message_end',
      task_id,
      conversation_id: c.id,
      message_id,
      metadata: { retriever_resources: MOCK_CITATIONS },
    });
    return res.end();
  }

  json(res, 404, { message: 'Not found' });
}).listen(PORT, () => console.log(`🧪 Mock de Dify en http://localhost:${PORT}/v1`));
