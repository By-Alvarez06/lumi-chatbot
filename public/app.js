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
  btnAttach: $('#btnAttach'),
  fileInput: $('#fileInput'),
  attachmentsBar: $('#attachmentsBar'),
  btnMic: $('#btnMic'),
  btnNew: $('#btnNew'),
  btnMenu: $('#btnMenu'),
  btnToggleSidebar: $('#btnToggleSidebar'),
  btnScope: $('#btnScope'),
  btnContext: $('#btnContext'),
  btnCloseContext: $('#btnCloseContext'),
  contextPanel: $('#contextPanel'),
  contextFields: $('#contextFields'),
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
const INPUTS_STORAGE_KEY = 'lumi-inputs';

const state = {
  appTitle: els.title?.textContent || 'Lumi',
  conversationId: '',
  conversations: [],
  searchQuery: '',
  sidebarCollapsed: false,
  streaming: false,
  taskId: null,
  controller: null,
  config: {
    suggestedQuestionsAfterAnswer: false,
    speechToText: false,
    textToSpeech: false,
    retrieverResource: true,
    userInputForm: [],
    fileUpload: {
      enabled: false,
      number_limits: 5,
      allowed_file_types: ['document', 'image'],
      allowed_file_extensions: [],
    },
  },
  inputs: {},
  attachments: [],
  recording: {
    active: false,
    mediaRecorder: null,
    chunks: [],
    stream: null,
  },
  audioPlayer: {
    audio: null,
    url: null,
    btn: null,
  },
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
    const isInfo = mode === 'info';
    els.modalInputWrap.hidden = !isRename;
    els.modalCancel.hidden = isInfo;
    if (isRename) {
      els.modalInput.value = initialValue;
    }

    els.modalConfirm.textContent = confirmText;
    els.modalConfirm.classList.toggle('danger', Boolean(danger));
    els.modalBackdrop.hidden = false;

    const cleanup = (result) => {
      els.modalBackdrop.hidden = true;
      els.modalCancel.hidden = false;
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

/* ---------------- Contexto dinámico (inputs de Dify) ---------------- */

function readSavedInputs() {
  try {
    const raw = window.sessionStorage.getItem(INPUTS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveInputs() {
  try {
    window.sessionStorage.setItem(INPUTS_STORAGE_KEY, JSON.stringify(state.inputs));
  } catch { /* almacenamiento no disponible */ }
}

function setContextPanelOpen(open) {
  if (!els.contextPanel || !els.btnContext) return;
  els.contextPanel.hidden = !open;
  els.btnContext.classList.toggle('active', open);
  els.btnContext.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function parseInputFormItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (item['text-input']) return { kind: 'text', ...item['text-input'] };
  if (item.paragraph) return { kind: 'paragraph', ...item.paragraph };
  if (item.select) return { kind: 'select', ...item.select };
  if (item.number) return { kind: 'number', ...item.number };
  return null;
}

function renderContextForm(formItems) {
  if (!els.contextFields || !els.btnContext) return;
  els.contextFields.innerHTML = '';
  const parsedItems = formItems.map(parseInputFormItem).filter((f) => f && f.variable);

  if (!parsedItems.length) {
    els.btnContext.hidden = true;
    setContextPanelOpen(false);
    return;
  }

  const saved = readSavedInputs();
  els.btnContext.hidden = false;

  for (const field of parsedItems) {
    const wrap = document.createElement('div');
    wrap.className = 'context-field';

    const label = document.createElement('label');
    const id = `ctx-${field.variable}`;
    label.setAttribute('for', id);
    label.textContent = field.label || field.variable;
    if (field.required) {
      const req = document.createElement('span');
      req.className = 'context-req';
      req.textContent = '*';
      label.appendChild(req);
    }

    const initial =
      saved[field.variable] !== undefined
        ? saved[field.variable]
        : field.default !== undefined
          ? field.default
          : '';
    state.inputs[field.variable] = initial;

    let control;
    if (field.kind === 'select') {
      control = document.createElement('select');
      if (!field.required) {
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = 'Sin especificar';
        control.appendChild(emptyOpt);
      }
      for (const optVal of field.options || []) {
        const opt = document.createElement('option');
        opt.value = String(optVal);
        opt.textContent = String(optVal);
        control.appendChild(opt);
      }
      control.value = String(initial);
    } else if (field.kind === 'paragraph') {
      control = document.createElement('textarea');
      control.rows = 2;
      control.value = String(initial);
      if (field.max_length) control.maxLength = Number(field.max_length);
    } else {
      control = document.createElement('input');
      control.type = field.kind === 'number' ? 'number' : 'text';
      control.value = String(initial);
      if (field.max_length) control.maxLength = Number(field.max_length);
      control.placeholder = field.label || '';
    }

    control.id = id;
    control.addEventListener('input', () => {
      state.inputs[field.variable] = control.value;
      saveInputs();
    });
    control.addEventListener('change', () => {
      state.inputs[field.variable] = control.value;
      saveInputs();
    });

    wrap.append(label, control);
    els.contextFields.appendChild(wrap);
  }
}

function validateRequiredInputs() {
  const parsed = (state.config.userInputForm || []).map(parseInputFormItem).filter(Boolean);
  for (const field of parsed) {
    if (!field.required) continue;
    const val = state.inputs[field.variable];
    if (val === undefined || val === null || String(val).trim() === '') {
      setContextPanelOpen(true);
      const inputEl = document.getElementById(`ctx-${field.variable}`);
      inputEl?.focus();
      showToast(`Completa el parámetro requerido: ${field.label || field.variable}`, 'error');
      return false;
    }
  }
  return true;
}

if (els.btnContext) {
  els.btnContext.onclick = () => setContextPanelOpen(els.contextPanel.hidden);
}
if (els.btnCloseContext) {
  els.btnCloseContext.onclick = () => setContextPanelOpen(false);
}

/* ---------------- Adjuntos de documentos / imágenes ---------------- */

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg']);
const AUDIO_EXTS = new Set(['mp3', 'mp4', 'mpeg', 'mpga', 'm4a', 'wav', 'webm']);
const VIDEO_EXTS = new Set(['mp4', 'mov', 'mpeg', 'mpga']);

function detectDifyFileType(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (file.type.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image';
  if (file.type.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio';
  if (file.type.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';
  return 'document';
}

function renderAttachments() {
  if (!els.attachmentsBar) return;
  els.attachmentsBar.innerHTML = '';
  if (!state.attachments.length) {
    els.attachmentsBar.hidden = true;
    return;
  }
  els.attachmentsBar.hidden = false;

  for (const att of state.attachments) {
    const chip = document.createElement('div');
    chip.className = 'attachment-chip' + (att.status === 'error' ? ' error' : '');

    const ext = document.createElement('span');
    ext.className = 'attachment-chip-ext';
    ext.textContent = att.ext || 'DOC';

    const name = document.createElement('span');
    name.className = 'attachment-chip-name';
    name.textContent = att.name;
    name.title = att.name;

    chip.append(ext, name);

    if (att.status === 'uploading') {
      const st = document.createElement('span');
      st.className = 'attachment-chip-status';
      st.textContent = 'Subiendo…';
      chip.appendChild(st);
    } else if (att.status === 'error') {
      const st = document.createElement('span');
      st.className = 'attachment-chip-status';
      st.textContent = 'Error';
      chip.appendChild(st);
    }

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'attachment-chip-remove';
    removeBtn.setAttribute('aria-label', `Quitar ${att.name}`);
    removeBtn.textContent = '✕';
    removeBtn.onclick = () => {
      state.attachments = state.attachments.filter((a) => a.localId !== att.localId);
      renderAttachments();
      updateSendButton();
    };

    chip.appendChild(removeBtn);
    els.attachmentsBar.appendChild(chip);
  }
}

async function uploadFiles(fileList) {
  if (!state.config.fileUpload.enabled) return;
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const limit = state.config.fileUpload.number_limits || 5;
  const remaining = limit - state.attachments.length;
  if (remaining <= 0) {
    showToast(`Máximo ${limit} archivos por mensaje`, 'error');
    return;
  }

  const batch = files.slice(0, remaining);
  if (files.length > remaining) {
    showToast(`Solo se adjuntaron ${remaining} archivo(s) por el límite de ${limit}`, 'info');
  }

  for (const file of batch) {
    const ext = (file.name.split('.').pop() || 'DOC').toUpperCase().slice(0, 5);
    const att = {
      localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: file.name,
      ext,
      type: detectDifyFileType(file),
      uploadFileId: '',
      status: 'uploading',
    };
    state.attachments.push(att);
    renderAttachments();

    try {
      const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) {
        throw new Error(data.message || `Error ${res.status}`);
      }
      att.uploadFileId = data.id;
      att.status = 'ready';
    } catch (err) {
      att.status = 'error';
      showToast(`No se pudo subir "${file.name}": ${err.message}`, 'error');
    }
    renderAttachments();
    updateSendButton();
  }
}

if (els.btnAttach && els.fileInput) {
  els.btnAttach.onclick = () => els.fileInput.click();
  els.fileInput.addEventListener('change', () => {
    uploadFiles(els.fileInput.files);
    els.fileInput.value = '';
  });
}

if (els.composer) {
  ['dragenter', 'dragover'].forEach((evName) => {
    els.composer.addEventListener(evName, (e) => {
      if (!state.config.fileUpload.enabled) return;
      e.preventDefault();
      els.composer.classList.add('is-dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evName) => {
    els.composer.addEventListener(evName, (e) => {
      if (!state.config.fileUpload.enabled) return;
      e.preventDefault();
      els.composer.classList.remove('is-dragover');
    });
  });
  els.composer.addEventListener('drop', (e) => {
    if (!state.config.fileUpload.enabled) return;
    if (e.dataTransfer?.files?.length) uploadFiles(e.dataTransfer.files);
  });
}

/* ---------------- Voz: Audio-to-Text y Text-to-Speech ---------------- */

function stopPlayingAudio() {
  const { audio, url, btn } = state.audioPlayer;
  if (audio) {
    audio.pause();
    audio.src = '';
  }
  if (url) URL.revokeObjectURL(url);
  if (btn) {
    btn.classList.remove('is-playing');
    const lbl = btn.querySelector('span');
    if (lbl) lbl.textContent = 'Escuchar';
  }
  state.audioPlayer = { audio: null, url: null, btn: null };
}

async function toggleSpeechPlayback(btn, { messageId, text }) {
  if (state.audioPlayer.btn === btn) {
    stopPlayingAudio();
    return;
  }
  stopPlayingAudio();

  const lbl = btn.querySelector('span');
  btn.disabled = true;
  if (lbl) lbl.textContent = 'Cargando…';

  try {
    const res = await fetch('/api/text-to-speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_id: messageId, text }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Error ${res.status}`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);

    state.audioPlayer = { audio, url, btn };
    btn.classList.add('is-playing');
    if (lbl) lbl.textContent = 'Detener';

    audio.addEventListener('ended', stopPlayingAudio);
    audio.addEventListener('error', () => {
      stopPlayingAudio();
      showToast('No se pudo reproducir el audio', 'error');
    });
    await audio.play();
  } catch (err) {
    stopPlayingAudio();
    showToast(`No se pudo generar voz: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function toggleRecording() {
  if (!state.config.speechToText) return;

  if (state.recording.active && state.recording.mediaRecorder) {
    state.recording.mediaRecorder.stop();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder !== 'function') {
    showToast('Tu navegador no soporta grabación de audio', 'error');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    const chunks = [];

    state.recording = { active: true, mediaRecorder: recorder, chunks, stream };
    els.btnMic.classList.add('is-recording');
    els.btnMic.setAttribute('aria-label', 'Detener grabación');
    els.btnMic.setAttribute('title', 'Detener grabación');

    recorder.addEventListener('dataavailable', (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    });

    recorder.addEventListener('stop', async () => {
      stream.getTracks().forEach((t) => t.stop());
      els.btnMic.classList.remove('is-recording');
      els.btnMic.setAttribute('aria-label', 'Dictar por voz');
      els.btnMic.setAttribute('title', 'Dictar por voz');
      state.recording = { active: false, mediaRecorder: null, chunks: [], stream: null };

      const mime = recorder.mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type: mime });
      if (!blob.size) return;

      els.btnMic.disabled = true;
      try {
        const res = await fetch('/api/audio-to-text', {
          method: 'POST',
          headers: {
            'Content-Type': mime,
            'X-File-Name': 'dictado.webm',
          },
          body: blob,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Error ${res.status}`);
        if (data.text) {
          const prev = els.input.value;
          els.input.value = prev ? `${prev.trimEnd()} ${data.text}` : data.text;
          autoresize();
          updateSendButton();
          els.input.focus();
        }
      } catch (err) {
        showToast(`Error al transcribir audio: ${err.message}`, 'error');
      } finally {
        els.btnMic.disabled = false;
      }
    });

    recorder.start();
  } catch (err) {
    showToast(`No se pudo acceder al micrófono: ${err.message}`, 'error');
  }
}

if (els.btnMic) {
  els.btnMic.onclick = toggleRecording;
}

/* ---------------- Mensajes, citas RAG, feedback y follow-ups ---------------- */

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

const LIKE_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>';

const DISLIKE_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg>';

const SPEAKER_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';

function clearFollowups() {
  els.messages.querySelectorAll('.followups').forEach((n) => n.remove());
}

function addMessage(role, text = '', options = {}) {
  els.empty.hidden = true;
  const {
    timestamp,
    userQuery = '',
    isStreaming = false,
    messageId: initialMsgId = '',
    feedback: initialFeedback = null,
    attachments = [],
    citations = [],
  } = options;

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
  let citationsBox = null;
  let actionsEl = null;
  let btnLike = null;
  let btnDislike = null;
  let btnSpeak = null;
  let rawState = String(text || '');
  let messageId = initialMsgId || '';
  let currentFeedback = initialFeedback || null;

  if (role === 'user') {
    if (attachments.length) {
      const filesRow = document.createElement('div');
      filesRow.className = 'msg-attachments';
      for (const f of attachments) {
        const pill = document.createElement('span');
        pill.className = 'msg-file-pill';
        pill.textContent = `📎 ${f.name || f.filename || 'Documento'}`;
        filesRow.appendChild(pill);
      }
      body.append(meta, filesRow, bubble);
    } else {
      body.append(meta, bubble);
    }
    bubble.textContent = rawState;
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

    const syncFeedbackButtons = () => {
      if (!btnLike || !btnDislike) return;
      const show = Boolean(messageId);
      btnLike.hidden = !show;
      btnDislike.hidden = !show;
      btnLike.classList.toggle('active-like', currentFeedback === 'like');
      btnDislike.classList.toggle('active-dislike', currentFeedback === 'dislike');
      btnLike.setAttribute('aria-pressed', currentFeedback === 'like' ? 'true' : 'false');
      btnDislike.setAttribute('aria-pressed', currentFeedback === 'dislike' ? 'true' : 'false');
    };

    const submitFeedback = async (nextRating) => {
      if (!messageId) return;
      const target = currentFeedback === nextRating ? null : nextRating;
      btnLike.disabled = true;
      btnDislike.disabled = true;
      try {
        await api(`/api/messages/${messageId}/feedbacks`, {
          method: 'POST',
          body: JSON.stringify({ rating: target }),
        });
        currentFeedback = target;
        syncFeedbackButtons();
        if (target === 'like') showToast('Gracias por valorar la respuesta', 'success');
        else if (target === 'dislike') showToast('Valoración registrada para mejorar', 'info');
      } catch (err) {
        showToast(`No se pudo enviar la valoración: ${err.message}`, 'error');
      } finally {
        btnLike.disabled = false;
        btnDislike.disabled = false;
      }
    };

    btnLike = document.createElement('button');
    btnLike.type = 'button';
    btnLike.className = 'msg-action-btn';
    btnLike.innerHTML = `${LIKE_SVG}<span>Útil</span>`;
    btnLike.onclick = () => submitFeedback('like');

    btnDislike = document.createElement('button');
    btnDislike.type = 'button';
    btnDislike.className = 'msg-action-btn';
    btnDislike.innerHTML = `${DISLIKE_SVG}<span>Mejorable</span>`;
    btnDislike.onclick = () => submitFeedback('dislike');

    actionsEl.append(btnLike, btnDislike);
    syncFeedbackButtons();

    if (state.config.textToSpeech) {
      btnSpeak = document.createElement('button');
      btnSpeak.type = 'button';
      btnSpeak.className = 'msg-action-btn';
      btnSpeak.innerHTML = `${SPEAKER_SVG}<span>Escuchar</span>`;
      btnSpeak.onclick = () => {
        const clean = parseAnswer(rawState).content || rawState;
        toggleSpeechPlayback(btnSpeak, { messageId, text: clean });
      };
      actionsEl.appendChild(btnSpeak);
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

  const setCitations = (resources) => {
    if (role !== 'bot') return;
    if (citationsBox) {
      citationsBox.remove();
      citationsBox = null;
    }
    if (!state.config.retrieverResource || !Array.isArray(resources) || !resources.length) {
      return;
    }

    citationsBox = document.createElement('details');
    citationsBox.className = 'citations-box';

    const summary = document.createElement('summary');
    summary.innerHTML = CHEVRON_SVG;
    const sumText = document.createElement('span');
    sumText.textContent = `Fuentes consultadas (${resources.length})`;
    summary.appendChild(sumText);

    const list = document.createElement('div');
    list.className = 'citation-list';

    resources.forEach((resItem, idx) => {
      const card = document.createElement('article');
      card.className = 'citation-card';

      const head = document.createElement('div');
      head.className = 'citation-head';

      const badge = document.createElement('span');
      badge.className = 'citation-index';
      badge.textContent = `#${resItem.position || idx + 1}`;

      const docName = document.createElement('span');
      docName.className = 'citation-doc';
      docName.textContent = resItem.document_name || 'Documento de referencia';

      head.append(badge, docName);

      if (resItem.dataset_name) {
        const ds = document.createElement('span');
        ds.className = 'citation-dataset';
        ds.textContent = resItem.dataset_name;
        head.appendChild(ds);
      }

      if (typeof resItem.score === 'number' && !Number.isNaN(resItem.score)) {
        const sc = document.createElement('span');
        sc.className = 'citation-score';
        const pct = resItem.score <= 1 ? Math.round(resItem.score * 100) : Math.round(resItem.score);
        sc.textContent = `${pct}% relevancia`;
        head.appendChild(sc);
      }

      card.appendChild(head);

      if (resItem.content) {
        const excerpt = document.createElement('blockquote');
        excerpt.className = 'citation-excerpt';
        excerpt.textContent = resItem.content.trim();
        card.appendChild(excerpt);
      }

      list.appendChild(card);
    });

    citationsBox.append(summary, list);
    bubble.appendChild(citationsBox);
    scrollToBottom();
  };

  const setFollowups = (questions) => {
    if (role !== 'bot' || !Array.isArray(questions) || !questions.length) return;
    clearFollowups();
    const row = document.createElement('div');
    row.className = 'followups';
    for (const q of questions) {
      if (typeof q !== 'string' || !q.trim()) continue;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'followup-btn';
      chip.textContent = `${q.trim()} →`;
      chip.onclick = () => send(q.trim());
      row.appendChild(chip);
    }
    if (row.childElementCount) {
      body.appendChild(row);
      scrollToBottom();
    }
  };

  const setMessageId = (id) => {
    messageId = id || '';
    if (btnLike && btnDislike) {
      const show = Boolean(messageId);
      btnLike.hidden = !show;
      btnDislike.hidden = !show;
    }
  };

  const setFeedback = (rating) => {
    currentFeedback = rating || null;
    if (btnLike && btnDislike) {
      btnLike.classList.toggle('active-like', currentFeedback === 'like');
      btnDislike.classList.toggle('active-dislike', currentFeedback === 'dislike');
      btnLike.setAttribute('aria-pressed', currentFeedback === 'like' ? 'true' : 'false');
      btnDislike.setAttribute('aria-pressed', currentFeedback === 'dislike' ? 'true' : 'false');
    }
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
    if (citations.length) setCitations(citations);
  } else {
    scrollToBottom(true);
  }

  return {
    wrap,
    body,
    bubble,
    contentEl,
    actionsEl,
    update,
    setMessageId,
    setFeedback,
    setCitations,
    setFollowups,
  };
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
  stopPlayingAudio();
  clearFollowups();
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
  const hasUploading = state.attachments.some((a) => a.status === 'uploading');
  const hasText = Boolean(els.input.value.trim());
  els.btnSend.disabled = !state.streaming && (!hasText || hasUploading);
}

async function send(text) {
  const query = text.trim();
  if (state.streaming) return;
  if (!query) {
    if (state.attachments.some((a) => a.status === 'ready')) {
      showToast('Escribe una pregunta o instrucción junto al documento', 'info');
      els.input.focus();
    }
    return;
  }
  if (state.attachments.some((a) => a.status === 'uploading')) {
    showToast('Espera a que termine de subir el documento', 'info');
    return;
  }
  if (!validateRequiredInputs()) return;

  const readyAttachments = state.attachments.filter((a) => a.status === 'ready' && a.uploadFileId);
  const filesPayload = readyAttachments.map((a) => ({
    type: a.type,
    transfer_method: 'local_file',
    upload_file_id: a.uploadFileId,
  }));

  clearFollowups();
  els.input.value = '';
  autoresize();
  state.attachments = [];
  renderAttachments();

  addMessage('user', query, { attachments: readyAttachments });
  const botMsg = addMessage('bot', '', { userQuery: query, isStreaming: true });

  const isNew = !state.conversationId;
  let answer = '';
  let lastMessageId = '';
  let retrieverResources = [];
  let failed = false;
  state.controller = new AbortController();
  setStreaming(true);

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        conversation_id: state.conversationId,
        inputs: state.inputs,
        ...(filesPayload.length ? { files: filesPayload } : {}),
      }),
      signal: state.controller.signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Error ${res.status}`);
    }

    for await (const ev of readSSE(res)) {
      if (ev.conversation_id && !state.conversationId) state.conversationId = ev.conversation_id;
      if (ev.task_id) state.taskId = ev.task_id;
      if (ev.message_id) lastMessageId = ev.message_id;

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
          if (Array.isArray(ev.metadata?.retriever_resources)) {
            retrieverResources = ev.metadata.retriever_resources;
          }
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
      botMsg.setMessageId(lastMessageId);
      botMsg.update(answer, { streaming: false });
      if (retrieverResources.length) botMsg.setCitations(retrieverResources);
    }
    setStatus(botMsg, '');
    state.taskId = null;
    state.controller = null;
    setStreaming(false);
    els.input.focus();
  }

  if (!failed && state.config.suggestedQuestionsAfterAnswer && lastMessageId) {
    try {
      const sug = await api(`/api/messages/${lastMessageId}/suggested`);
      if (Array.isArray(sug?.data) && sug.data.length) {
        botMsg.setFollowups(sug.data);
      }
    } catch { /* sugerencias opcionales */ }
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
      if (m.query) {
        addMessage('user', m.query, {
          timestamp: ts,
          attachments: Array.isArray(m.message_files) ? m.message_files : [],
        });
      }
      if (m.answer) {
        addMessage('bot', m.answer, {
          timestamp: ts,
          userQuery: m.query || '',
          messageId: m.id || '',
          feedback: m.feedback?.rating || null,
          citations: m.retriever_resources || m.metadata?.retriever_resources || [],
        });
      }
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
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M5 8h14M5 8l-2 6h4l-2-6ZM19 8l-2 6h4l-2-6Z"/></svg>',
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/></svg>',
];

const DEFAULT_SUGGESTIONS = [
  '¿Es ético usar imágenes generadas por IA para ilustrar noticias reales?',
  '¿Cómo proteger una fuente confidencial cuando hay presión legal?',
  '¿Qué riesgos de sesgo y desinformación implica automatizar noticias con IA?',
];

function renderSuggestions(questions) {
  els.suggestions.innerHTML = '';
  const list = Array.isArray(questions) && questions.length ? questions : DEFAULT_SUGGESTIONS;
  list.forEach((q, idx) => {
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
    cta.textContent = 'Analizar caso →';

    card.append(icon, title, cta);
    card.onclick = () => send(q);
    els.suggestions.appendChild(card);
  });
}

async function loadConfig() {
  try {
    const cfg = await api('/api/config');
    if (cfg.title) {
      state.appTitle = cfg.title;
      els.title.textContent = cfg.title;
      document.title = `${cfg.title} · Ética en IA, Periodismo y Comunicación`;
    }
    if (cfg.opening_statement) els.welcome.textContent = cfg.opening_statement;

    state.config = {
      suggestedQuestionsAfterAnswer: Boolean(cfg.suggested_questions_after_answer),
      speechToText: Boolean(cfg.speech_to_text),
      textToSpeech: Boolean(cfg.text_to_speech),
      retrieverResource: cfg.retriever_resource !== false,
      userInputForm: Array.isArray(cfg.user_input_form) ? cfg.user_input_form : [],
      fileUpload: cfg.file_upload || state.config.fileUpload,
    };

    renderContextForm(state.config.userInputForm);

    if (els.btnAttach && els.fileInput) {
      els.btnAttach.hidden = !state.config.fileUpload.enabled;
      const exts = state.config.fileUpload.allowed_file_extensions || [];
      if (exts.length) {
        els.fileInput.accept = exts.map((e) => (e.startsWith('.') ? e : `.${e}`)).join(',');
      }
    }

    if (els.btnMic) {
      const canRecord =
        Boolean(navigator.mediaDevices?.getUserMedia) && typeof window.MediaRecorder === 'function';
      els.btnMic.hidden = !(state.config.speechToText && canRecord);
    }

    renderSuggestions(cfg.suggested_questions);
  } catch (err) {
    console.warn('No se pudo cargar la configuración:', err.message);
    renderSuggestions([]);
  }
}

if (els.btnScope) {
  els.btnScope.onclick = () =>
    openModal({
      mode: 'info',
      title: `Alcance y propósito de ${state.appTitle}`,
      message:
        `${state.appTitle} es un asistente especializado diseñado para analizar, explicar y resolver consultas sobre dilemas éticos vinculados con la inteligencia artificial, el periodismo y la comunicación.\n\n` +
        '• En alcance: dilemas sobre uso de IA en medios, deontología periodística, veracidad, fuentes, sesgos algorítmicos, desinformación, autoría y marcos normativos.\n\n' +
        '• Fuera de alcance: consultas generalistas ajenas a estas áreas, tareas técnicas genéricas o asesoramiento legal vinculante.',
      confirmText: 'Entendido',
    });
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
