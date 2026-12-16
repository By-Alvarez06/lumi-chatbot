/* ==================================================================
 * Frontal de chat para Dify (Lumi)
 * Habla solo con nuestro backend (/api/*); la API Key nunca llega aquí.
 * ================================================================== */

const $ = (sel) => document.querySelector(sel);
const els = {
  layout: $('#layout'),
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
  btnToggleSidebar: $('#btnToggleSidebar'),
  btnTheme: $('#btnTheme'),
  sidebar: $('#sidebar'),
  backdrop: $('#backdrop'),
  convSearch: $('#convSearch'),
  convList: $('#convList'),
  modalBackdrop: $('#modalBackdrop'),
  modalDialog: $('#modalDialog'),
  modalTitle: $('#modalTitle'),
  modalMessage: $('#modalMessage'),
  modalInputWrap: $('#modalInputWrap'),
  modalInput: $('#modalInput'),
  modalCancel: $('#modalCancel'),
  modalConfirm: $('#modalConfirm'),
  toastContainer: $('#toastContainer'),
};

const SIDEBAR_STORAGE_KEY = 'lumi-sidebar-collapsed';

const state = {
  appTitle: els.title?.textContent || 'Lumi',
  conversationId: '',
  conversations: [],
  searchQuery: '',
  sidebarCollapsed: false,
  streaming: false,
  taskId: null,
  controller: null,
};

/* ---------------- Utilidades ---------------- */

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function formatTime(tsMs) {
  const date = tsMs ? new Date(tsMs) : new Date();
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('No se pudo copiar al portapapeles');
}

function showToast(message, type = 'info') {
  if (!els.toastContainer) return;
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 3200);
}

/**
 * Separa bloques de razonamiento <think>...</think> (incluidos bloques abiertos
 * durante streaming) del texto final de respuesta.
 */
function parseAnswer(rawText) {
  const text = String(rawText || '');
  const thinkingParts = [];
  let isThinking = false;

  let content = text.replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner) => {
    const clean = inner.trim();
    if (clean) thinkingParts.push(clean);
    return '';
  });

  const openIdx = content.search(/<think>/i);
  if (openIdx !== -1) {
    isThinking = true;
    const partial = content.slice(openIdx + 7).trim();
    if (partial) thinkingParts.push(partial);
    content = content.slice(0, openIdx);
  }

  return {
    thinking: thinkingParts.join('\n\n'),
    content: content.trimStart(),
    isThinking,
  };
}

function renderMarkdown(text) {
  if (window.marked && window.DOMPurify) {
    return DOMPurify.sanitize(marked.parse(text, { breaks: true }));
  }
  return escapeHtml(text).replace(/\n/g, '<br>');
}

function enhanceCodeBlocks(container) {
  const blocks = container.querySelectorAll('pre');
  for (const pre of blocks) {
    if (pre.parentElement?.classList.contains('code-block')) continue;
    const codeEl = pre.querySelector('code');
    const rawCode = (codeEl ? codeEl.textContent : pre.textContent) || '';
    const langMatch = codeEl?.className.match(/language-([\w+-]+)/i);
    const lang = langMatch ? langMatch[1] : '';

    if (codeEl && window.LumiHighlight) {
      codeEl.innerHTML = window.LumiHighlight.highlight(rawCode, lang);
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';

    const header = document.createElement('div');
    header.className = 'code-header';

    const label = document.createElement('span');
    label.textContent = window.LumiHighlight ? window.LumiHighlight.formatLabel(lang) : (lang || 'Código');

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'code-copy-btn';
    copyBtn.textContent = 'Copiar';
    copyBtn.onclick = async () => {
      try {
        await copyToClipboard(rawCode);
        copyBtn.textContent = '¡Copiado!';
        copyBtn.classList.add('copied');
        setTimeout(() => {
          copyBtn.textContent = 'Copiar';
          copyBtn.classList.remove('copied');
        }, 1600);
      } catch {
        showToast('No se pudo copiar el código', 'error');
      }
    };

    header.append(label, copyBtn);
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.append(header, pre);
  }
}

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

/* ---------------- Modal accesible ---------------- */

function openModal({ mode, title, message = '', initialValue = '', confirmText = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    els.modalTitle.textContent = title;

    if (message) {
      els.modalMessage.textContent = message;
      els.modalMessage.hidden = false;
    } else {
      els.modalMessage.hidden = true;
    }

    const isRename = mode === 'rename';
    els.modalInputWrap.hidden = !isRename;
    if (isRename) {
      els.modalInput.value = initialValue;
    }

    els.modalConfirm.textContent = confirmText;
    els.modalConfirm.classList.toggle('danger', Boolean(danger));
    els.modalBackdrop.hidden = false;

    const cleanup = (result) => {
      els.modalBackdrop.hidden = true;
      els.modalCancel.removeEventListener('click', onCancel);
      els.modalConfirm.removeEventListener('click', onConfirm);
      els.modalBackdrop.removeEventListener('click', onBackdrop);
      els.modalInput.removeEventListener('keydown', onInputKey);
      document.removeEventListener('keydown', onDocKey);
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
      resolve(result);
    };

    const onCancel = () => cleanup(isRename ? null : false);
    const onConfirm = () => cleanup(isRename ? els.modalInput.value : true);
    const onBackdrop = (e) => {
      if (e.target === els.modalBackdrop) onCancel();
    };
    const onInputKey = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onConfirm();
      }
    };
    const onDocKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };

    els.modalCancel.addEventListener('click', onCancel);
    els.modalConfirm.addEventListener('click', onConfirm);
    els.modalBackdrop.addEventListener('click', onBackdrop);
    els.modalInput.addEventListener('keydown', onInputKey);
    document.addEventListener('keydown', onDocKey);

    setTimeout(() => {
      if (isRename) {
        els.modalInput.focus();
        els.modalInput.select();
      } else {
        els.modalConfirm.focus();
      }
    }, 0);
  });
}

/* ---------------- Mensajes ---------------- */

const USER_AVATAR_SVG =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>' +
  '</svg>';

const CHEVRON_SVG =
  '<svg class="think-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="m9 18 6-6-6-6"/></svg>';

const COPY_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

const REGEN_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M8 16H3v5"/></svg>';

function addMessage(role, text = '', options = {}) {
  els.empty.hidden = true;
  const { timestamp, userQuery = '', isStreaming = false } = options;

  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;

  const avatar = document.createElement('div');
  avatar.className = 'msg-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  if (role === 'bot') {
    const img = document.createElement('img');
    img.src = '/logo.svg';
    img.alt = '';
    avatar.appendChild(img);
  } else {
    avatar.innerHTML = USER_AVATAR_SVG;
  }

  const body = document.createElement('div');
  body.className = 'msg-body';

  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  const author = document.createElement('span');
  author.className = 'msg-author';
  author.textContent = role === 'bot' ? state.appTitle : 'Tú';
  const timeEl = document.createElement('time');
  timeEl.className = 'msg-time';
  timeEl.textContent = formatTime(timestamp);
  meta.append(author, timeEl);

  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  let contentEl = null;
  let thinkBox = null;
  let thinkSummaryLabel = null;
  let thinkContent = null;
  let actionsEl = null;
  let rawState = String(text || '');

  if (role === 'user') {
    bubble.textContent = rawState;
    body.append(meta, bubble);
  } else {
    contentEl = document.createElement('div');
    contentEl.className = 'msg-content';
    bubble.appendChild(contentEl);

    actionsEl = document.createElement('div');
    actionsEl.className = 'msg-actions' + (isStreaming || !rawState ? ' is-hidden' : '');

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.className = 'msg-action-btn';
    btnCopy.innerHTML = `${COPY_SVG}<span>Copiar</span>`;
    btnCopy.onclick = async () => {
      const clean = parseAnswer(rawState).content || rawState;
      if (!clean) return;
      try {
        await copyToClipboard(clean);
        btnCopy.classList.add('copied');
        btnCopy.querySelector('span').textContent = '¡Copiado!';
        setTimeout(() => {
          btnCopy.classList.remove('copied');
          btnCopy.querySelector('span').textContent = 'Copiar';
        }, 1600);
      } catch {
        showToast('No se pudo copiar la respuesta', 'error');
      }
    };
    actionsEl.appendChild(btnCopy);

    if (userQuery) {
      const btnRegen = document.createElement('button');
      btnRegen.type = 'button';
      btnRegen.className = 'msg-action-btn btn-regen-msg';
      btnRegen.innerHTML = `${REGEN_SVG}<span>Regenerar</span>`;
      btnRegen.disabled = state.streaming;
      btnRegen.onclick = () => {
        if (!state.streaming) send(userQuery);
      };
      actionsEl.appendChild(btnRegen);
    }

    body.append(meta, bubble, actionsEl);
  }

  wrap.append(avatar, body);
  els.messages.appendChild(wrap);

  const ensureThinkBox = () => {
    if (thinkBox) return;
    thinkBox = document.createElement('details');
    thinkBox.className = 'think-box';

    const summary = document.createElement('summary');
    summary.innerHTML = CHEVRON_SVG + '<span class="think-dot" aria-hidden="true"></span>';
    thinkSummaryLabel = document.createElement('span');
    summary.appendChild(thinkSummaryLabel);

    thinkContent = document.createElement('div');
    thinkContent.className = 'think-content';

    thinkBox.append(summary, thinkContent);
    bubble.insertBefore(thinkBox, contentEl);
  };

  const update = (nextText, { streaming = false, forceScroll = false } = {}) => {
    if (role !== 'bot') return;
    rawState = String(nextText || '');
    const parsed = parseAnswer(rawState);

    if (parsed.thinking || parsed.isThinking) {
      ensureThinkBox();
      thinkBox.classList.toggle('is-thinking', parsed.isThinking && streaming);
      thinkSummaryLabel.textContent =
        parsed.isThinking && streaming ? 'Pensando…' : 'Proceso de pensamiento';
      thinkContent.textContent = parsed.thinking || '…';
    } else if (thinkBox) {
      thinkBox.remove();
      thinkBox = null;
    }

    if (parsed.content) {
      contentEl.innerHTML = renderMarkdown(parsed.content);
      enhanceCodeBlocks(contentEl);
    } else if (!parsed.thinking && !parsed.isThinking) {
      contentEl.innerHTML = '<div class="typing"><span></span><span></span><span></span></div>';
    } else {
      contentEl.innerHTML = '';
    }

    if (actionsEl) {
      actionsEl.classList.toggle('is-hidden', streaming || !parsed.content);
    }
    scrollToBottom(forceScroll);
  };

  if (role === 'bot') {
    update(rawState, { streaming: isStreaming, forceScroll: true });
  } else {
    scrollToBottom(true);
  }

  return { wrap, body, bubble, contentEl, actionsEl, update };
}

function setStatus(msgObj, text) {
  const container = msgObj.body || msgObj.wrap;
  let el = container.querySelector('.status');
  if (!text) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    el.className = 'status';
    if (msgObj.actionsEl && msgObj.actionsEl.parentElement === container) {
      container.insertBefore(el, msgObj.actionsEl);
    } else {
      container.appendChild(el);
    }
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
  for (const btn of els.messages.querySelectorAll('.btn-regen-msg')) {
    btn.disabled = on;
  }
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
  const botMsg = addMessage('bot', '', { userQuery: query, isStreaming: true });

  const isNew = !state.conversationId;
  let answer = '';
  let failed = false;
  state.controller = new AbortController();
  setStreaming(true);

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
          setStatus(botMsg, '');
          botMsg.update(answer, { streaming: true });
          break;
        case 'message_replace': // moderación de contenido
          answer = ev.answer || '';
          botMsg.update(answer, { streaming: true });
          break;
        case 'agent_thought':
          if (ev.tool) setStatus(botMsg, `Usando herramienta: ${ev.tool}…`);
          break;
        case 'node_started':    // chatflow: muestra el paso en curso
          if (!answer && ev.data?.title) setStatus(botMsg, `${ev.data.title}…`);
          break;
        case 'error':
          throw new Error(ev.message || 'Error en Dify');
        case 'message_end':
          setStatus(botMsg, '');
          break;
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      failed = true;
      botMsg.wrap.classList.add('error');
      botMsg.contentEl.textContent = `⚠️ ${err.message}`;
    }
  } finally {
    if (!answer && !failed) {
      botMsg.contentEl.innerHTML = '<em>Respuesta detenida.</em>';
    } else if (!failed) {
      botMsg.update(answer, { streaming: false });
    }
    setStatus(botMsg, '');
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
  const term = state.searchQuery.trim().toLowerCase();
  const filtered = term
    ? state.conversations.filter((c) => (c.name || 'Nueva conversación').toLowerCase().includes(term))
    : state.conversations;

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'conv-empty';
    empty.textContent = term ? 'No se encontraron conversaciones' : 'Sin conversaciones todavía';
    els.convList.appendChild(empty);
    return;
  }

  for (const c of filtered) {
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
    rename.setAttribute('aria-label', 'Renombrar conversación');
    rename.textContent = '✎';
    rename.onclick = () => renameConversation(c);

    const del = document.createElement('button');
    del.className = 'icon-btn danger';
    del.type = 'button';
    del.title = 'Eliminar';
    del.setAttribute('aria-label', 'Eliminar conversación');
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
  const loader = addMessage('bot', '', { isStreaming: true });
  try {
    const data = await api(`/api/conversations/${id}/messages`);
    loader.wrap.remove();
    const msgs = (data.data || []).slice().sort((a, b) => a.created_at - b.created_at);
    for (const m of msgs) {
      const ts = m.created_at ? m.created_at * 1000 : undefined;
      if (m.query) addMessage('user', m.query, { timestamp: ts });
      if (m.answer) addMessage('bot', m.answer, { timestamp: ts, userQuery: m.query || '' });
    }
    if (!msgs.length) els.empty.hidden = false;
    scrollToBottom(true);
  } catch (err) {
    loader.wrap.classList.add('error');
    loader.contentEl.textContent = `⚠️ ${err.message}`;
  }
}

async function renameConversation(c) {
  const nextName = await openModal({
    mode: 'rename',
    title: 'Renombrar conversación',
    initialValue: c.name || '',
    confirmText: 'Guardar',
  });
  if (nextName === null) return;
  try {
    await api(`/api/conversations/${c.id}/name`, {
      method: 'POST',
      body: JSON.stringify({ name: nextName.trim() }),
    });
    await loadConversations();
    showToast('Conversación renombrada', 'success');
  } catch (err) {
    showToast(`No se pudo renombrar: ${err.message}`, 'error');
  }
}

async function deleteConversation(c) {
  const confirmed = await openModal({
    mode: 'confirm',
    title: 'Eliminar conversación',
    message: `¿Seguro que deseas eliminar "${c.name || 'esta conversación'}"? Esta acción no se puede deshacer.`,
    confirmText: 'Eliminar',
    danger: true,
  });
  if (!confirmed) return;
  try {
    await api(`/api/conversations/${c.id}`, { method: 'DELETE' });
    if (c.id === state.conversationId) newChat();
    await loadConversations();
    showToast('Conversación eliminada', 'info');
  } catch (err) {
    showToast(`No se pudo eliminar: ${err.message}`, 'error');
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

/* ---------------- Sidebar (móvil y escritorio) ---------------- */

const closeSidebar = () => els.sidebar.classList.remove('open');
els.btnMenu.onclick = () => els.sidebar.classList.add('open');
els.backdrop.onclick = closeSidebar;

function setSidebarCollapsed(collapsed) {
  state.sidebarCollapsed = Boolean(collapsed);
  els.layout.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  if (els.btnToggleSidebar) {
    const label = state.sidebarCollapsed ? 'Mostrar barra lateral' : 'Ocultar barra lateral';
    els.btnToggleSidebar.setAttribute('aria-label', label);
    els.btnToggleSidebar.setAttribute('title', label);
    els.btnToggleSidebar.setAttribute('aria-expanded', state.sidebarCollapsed ? 'false' : 'true');
  }
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, state.sidebarCollapsed ? '1' : '0');
  } catch { /* sin almacenamiento */ }
}

if (els.btnToggleSidebar) {
  els.btnToggleSidebar.onclick = () => setSidebarCollapsed(!state.sidebarCollapsed);
}

try {
  if (window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1') {
    setSidebarCollapsed(true);
  }
} catch { /* sin almacenamiento */ }

if (els.convSearch) {
  els.convSearch.addEventListener('input', () => {
    state.searchQuery = els.convSearch.value;
    renderConversations();
  });
}

/* ---------------- Tarjetas de sugerencias e inicio ---------------- */

const SUGGESTION_ICONS = [
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a7 7 0 0 1 7 7c0 2.5-1.3 4.5-3 6v2H8v-2c-1.7-1.5-3-3.5-3-6a7 7 0 0 1 7-7z"/><path d="M9 21h6"/></svg>',
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/></svg>',
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
];

async function loadConfig() {
  try {
    const cfg = await api('/api/config');
    if (cfg.title) {
      state.appTitle = cfg.title;
      els.title.textContent = cfg.title;
      document.title = cfg.title;
    }
    if (cfg.opening_statement) els.welcome.textContent = cfg.opening_statement;
    els.suggestions.innerHTML = '';
    const questions = cfg.suggested_questions || [];
    questions.forEach((q, idx) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'suggestion-card';

      const icon = document.createElement('span');
      icon.className = 'suggestion-icon';
      icon.innerHTML = SUGGESTION_ICONS[idx % SUGGESTION_ICONS.length];

      const title = document.createElement('span');
      title.className = 'suggestion-title';
      title.textContent = q;

      const cta = document.createElement('span');
      cta.className = 'suggestion-cta';
      cta.textContent = 'Preguntar →';

      card.append(icon, title, cta);
      card.onclick = () => send(q);
      els.suggestions.appendChild(card);
    });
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

if (window.LumiTheme) {
  window.LumiTheme.bindToggle(els.btnTheme);
}

updateSendButton();
loadConfig();
loadConversations();
els.input.focus();
