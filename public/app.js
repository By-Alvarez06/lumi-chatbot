/* ==================================================================
 * Frontal de chat para Dify
 * Habla solo con nuestro backend (/api/*); la API Key nunca llega aquí.
 * ================================================================== */

const $ = (sel) => document.querySelector(sel);
const els = {
  title: $('#title'),
  messages: $('#messages'),
  empty: $('#empty'),
  welcome: $('#welcome'),
  suggestions: $('#suggestions'),
  input: $('#input'),
  composer: $('#composer'),
  btnSend: $('#btnSend'),
  btnNew: $('#btnNew'),
  btnMenu: $('#btnMenu'),
  sidebar: $('#sidebar'),
  backdrop: $('#backdrop'),
  convList: $('#convList'),
};

const state = {
  conversationId: '',
  conversations: [],
  streaming: false,
  taskId: null,
  controller: null,
};

/* ---------------- Utilidades ---------------- */

const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderMarkdown(text) {
  if (window.marked && window.DOMPurify) {
    return DOMPurify.sanitize(marked.parse(text, { breaks: true }));
  }
  return escapeHtml(text).replace(/\n/g, '<br>');
}

// Las apps tipo "Agent" con razonamiento pueden incluir bloques <think>; los ocultamos.
const cleanAnswer = (text) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart();

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Error ${res.status}`);
  return data;
}

const scrollToBottom = (force = false) => {
  const m = els.messages;
  const nearBottom = m.scrollHeight - m.scrollTop - m.clientHeight < 120;
  if (force || nearBottom) m.scrollTop = m.scrollHeight;
};

function autoresize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 200) + 'px';
}

/* ---------------- Mensajes ---------------- */

function addMessage(role, text = '') {
  els.empty.hidden = true;
  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (role === 'user') bubble.textContent = text;
  else if (text) bubble.innerHTML = renderMarkdown(cleanAnswer(text));
  else bubble.innerHTML = '<div class="typing"><span></span><span></span><span></span></div>';
  wrap.appendChild(bubble);
  els.messages.appendChild(wrap);
  scrollToBottom(true);
  return { wrap, bubble };
}

function setStatus(wrap, text) {
  let el = wrap.querySelector('.status');
  if (!text) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    el.className = 'status';
    wrap.appendChild(el);
  }
  el.textContent = text;
}

function clearMessages() {
  els.messages.querySelectorAll('.msg').forEach((n) => n.remove());
  els.empty.hidden = false;
}

/* ---------------- Lectura del stream SSE ---------------- */

async function* readSSE(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r/g, '');
    let idx;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (!data) continue;
      try { yield JSON.parse(data); } catch { /* bloque incompleto o ping */ }
    }
  }
}

/* ---------------- Envío ---------------- */

function setStreaming(on) {
  state.streaming = on;
  els.btnSend.classList.toggle('stop', on);
  els.btnSend.textContent = on ? '■' : '➤';
  els.btnSend.setAttribute('aria-label', on ? 'Detener' : 'Enviar');
  updateSendButton();
}

function updateSendButton() {
  els.btnSend.disabled = !state.streaming && !els.input.value.trim();
}

async function send(text) {
  const query = text.trim();
  if (!query || state.streaming) return;

  els.input.value = '';
  autoresize();
  addMessage('user', query);
  const { wrap, bubble } = addMessage('bot');

  const isNew = !state.conversationId;
  let answer = '';
  let failed = false;
  state.controller = new AbortController();
  setStreaming(true);

  const render = () => {
    bubble.innerHTML = renderMarkdown(cleanAnswer(answer)) ||
      '<div class="typing"><span></span><span></span><span></span></div>';
    scrollToBottom();
  };

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, conversation_id: state.conversationId }),
      signal: state.controller.signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Error ${res.status}`);
    }

    for await (const ev of readSSE(res)) {
      if (ev.conversation_id && !state.conversationId) state.conversationId = ev.conversation_id;
      if (ev.task_id) state.taskId = ev.task_id;

      switch (ev.event) {
        case 'message':        // apps de chat / chatflow
        case 'agent_message':  // apps tipo agente
          answer += ev.answer || '';
          setStatus(wrap, '');
          render();
          break;
        case 'message_replace': // moderación de contenido
          answer = ev.answer || '';
          render();
          break;
        case 'agent_thought':
          if (ev.tool) setStatus(wrap, `Usando herramienta: ${ev.tool}…`);
          break;
        case 'node_started':    // chatflow: muestra el paso en curso
          if (!answer && ev.data?.title) setStatus(wrap, `${ev.data.title}…`);
          break;
        case 'error':
          throw new Error(ev.message || 'Error en Dify');
        case 'message_end':
          setStatus(wrap, '');
          break;
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      failed = true;
      wrap.classList.add('error');
      bubble.textContent = `⚠️ ${err.message}`;
    }
  } finally {
    if (!answer && !failed) bubble.innerHTML = '<em>Respuesta detenida.</em>';
    setStatus(wrap, '');
    state.taskId = null;
    state.controller = null;
    setStreaming(false);
    els.input.focus();
  }

  if (isNew && state.conversationId) {
    await loadConversations();
    // Dify genera el título de forma asíncrona; refrescamos de nuevo en breve.
    setTimeout(loadConversations, 2500);
  }
}

async function stop() {
  const taskId = state.taskId;
  state.controller?.abort();
  if (taskId) {
    try {
      await api(`/api/chat/${taskId}/stop`, { method: 'POST' });
    } catch { /* si ya terminó, no importa */ }
  }
}

/* ---------------- Conversaciones ---------------- */

async function loadConversations() {
  try {
    const data = await api('/api/conversations');
    state.conversations = data.data || [];
  } catch (err) {
    console.warn('No se pudieron cargar las conversaciones:', err.message);
  }
  renderConversations();
}

function renderConversations() {
  els.convList.innerHTML = '';
  if (!state.conversations.length) {
    els.convList.innerHTML = '<div class="conv-empty">Sin conversaciones todavía</div>';
    return;
  }
  for (const c of state.conversations) {
    const item = document.createElement('div');
    item.className = 'conv-item' + (c.id === state.conversationId ? ' active' : '');

    const name = document.createElement('button');
    name.className = 'conv-name';
    name.type = 'button';
    name.textContent = c.name || 'Nueva conversación';
    name.title = name.textContent;
    name.onclick = () => openConversation(c.id);

    const actions = document.createElement('div');
    actions.className = 'conv-actions';

    const rename = document.createElement('button');
    rename.className = 'icon-btn';
    rename.type = 'button';
    rename.title = 'Renombrar';
    rename.textContent = '✎';
    rename.onclick = () => renameConversation(c);

    const del = document.createElement('button');
    del.className = 'icon-btn danger';
    del.type = 'button';
    del.title = 'Eliminar';
    del.textContent = '🗑';
    del.onclick = () => deleteConversation(c);

    actions.append(rename, del);
    item.append(name, actions);
    els.convList.appendChild(item);
  }
}

async function openConversation(id) {
  if (state.streaming) await stop();
  state.conversationId = id;
  renderConversations();
  closeSidebar();
  clearMessages();
  const { bubble } = addMessage('bot');
  try {
    const data = await api(`/api/conversations/${id}/messages`);
    bubble.parentElement.remove();
    const msgs = (data.data || []).slice().sort((a, b) => a.created_at - b.created_at);
    for (const m of msgs) {
      if (m.query) addMessage('user', m.query);
      if (m.answer) addMessage('bot', m.answer);
    }
    if (!msgs.length) els.empty.hidden = false;
    scrollToBottom(true);
  } catch (err) {
    bubble.parentElement.classList.add('error');
    bubble.textContent = `⚠️ ${err.message}`;
  }
}

async function renameConversation(c) {
  const name = prompt('Nuevo nombre de la conversación:', c.name || '');
  if (name === null) return;
  try {
    await api(`/api/conversations/${c.id}/name`, {
      method: 'POST',
      body: JSON.stringify({ name: name.trim() }),
    });
    await loadConversations();
  } catch (err) {
    alert(`No se pudo renombrar: ${err.message}`);
  }
}

async function deleteConversation(c) {
  if (!confirm(`¿Eliminar "${c.name || 'esta conversación'}"?`)) return;
  try {
    await api(`/api/conversations/${c.id}`, { method: 'DELETE' });
    if (c.id === state.conversationId) newChat();
    await loadConversations();
  } catch (err) {
    alert(`No se pudo eliminar: ${err.message}`);
  }
}

async function newChat() {
  if (state.streaming) await stop();
  state.conversationId = '';
  clearMessages();
  renderConversations();
  closeSidebar();
  els.input.focus();
}

/* ---------------- Sidebar móvil ---------------- */

const closeSidebar = () => els.sidebar.classList.remove('open');
els.btnMenu.onclick = () => els.sidebar.classList.add('open');
els.backdrop.onclick = closeSidebar;

/* ---------------- Inicio ---------------- */

async function loadConfig() {
  try {
    const cfg = await api('/api/config');
    if (cfg.title) {
      els.title.textContent = cfg.title;
      document.title = cfg.title;
    }
    if (cfg.opening_statement) els.welcome.textContent = cfg.opening_statement;
    els.suggestions.innerHTML = '';
    for (const q of cfg.suggested_questions || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = q;
      b.onclick = () => send(q);
      els.suggestions.appendChild(b);
    }
  } catch (err) {
    console.warn('No se pudo cargar la configuración:', err.message);
  }
}

els.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  state.streaming ? stop() : send(els.input.value);
});

els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!state.streaming) send(els.input.value);
  }
});
els.input.addEventListener('input', () => { autoresize(); updateSendButton(); });
els.btnNew.onclick = newChat;

updateSendButton();
loadConfig();
loadConversations();
els.input.focus();
