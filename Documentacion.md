# Documentación Técnica del Proyecto — Lumi Chatbot

> Documento vivo del proyecto **Lumi**: arquitectura, propósito, decisiones técnicas, historial de implementaciones, seguridad y flujo DevOps.

---

## 1. Finalidad y enfoque del bot

**Lumi** es un asistente conversacional con inteligencia artificial conectado a **Dify**, diseñado específicamente para **analizar, explicar y resolver consultas sobre dilemas éticos vinculados con la inteligencia artificial, el periodismo y la comunicación** (criterios deontológicos, responsabilidad informativa y marcos normativos asociados).

El objetivo de contar con un frontal propio (en lugar de embeber la WebApp estándar de Dify mediante `iframe`) es:
1. **Proteger la `DIFY_API_KEY`:** todas las peticiones a Dify pasan por un servidor proxy en Node.js; el navegador nunca conoce la clave.
2. **Ofrecer una experiencia editorial y profesional:** presentación clara de fuentes consultadas (citas RAG), parámetros de contexto (enfoque, jurisdicción), carga de documentos y valoración de respuestas.
3. **Mantener control total sobre la UI/UX y el ciclo CI/CD:** personalización completa de diseño, accesibilidad y pruebas automatizadas antes de integrar cambios en `main`.

---

## 2. Arquitectura y flujo de datos

```text
+-----------------------+          +---------------------------+          +------------------------+
|   Navegador (Client)  |          |   Backend Proxy (Node)    |          |   Dify Service API v1  |
|  HTML + CSS + JS      |  HTTP /  |  server.js (Express)      |  HTTPS   |  /parameters           |
|  (Vanilla, sin build) | <------> |  - Cookie HttpOnly (uid)  | <------> |  /chat-messages (SSE)  |
|  - / (landing)        |   SSE    |  - Bearer DIFY_API_KEY    |  Bearer  |  /conversations        |
|  - /chat (interfaz)   |          |  - Sanitización & límites |          |  /messages, /feedbacks |
+-----------------------+          +---------------------------+          |  /files/upload, voz    |
                                                                          +------------------------+
```

1. Al abrir `/` o `/chat`, `server.js` sirve las vistas HTML reemplazando `%APP_TITLE%` de forma escapada (`APP_TITLE` en `.env`).
2. Cada navegador recibe una cookie `HttpOnly` anónima (`uid`, `SameSite=Lax`) en `/api/*` para aislar su historial de conversaciones en Dify sin requerir autenticación de usuarios por el momento.
3. Cuando el usuario envía una consulta, documentos o parámetros de contexto, el frontend llama a `/api/chat` y consume el stream **SSE** (`text/event-stream`) en tiempo real.

---

## 3. Tecnologías utilizadas

| Capa | Tecnología | Uso y justificación |
|---|---|---|
| **Backend Proxy** | Node.js (>= 18 / 20 en CI y Docker) + `express` + `dotenv` | Servidor ligero y proxy seguro hacia Dify usando `fetch`, `FormData`, `Blob` y `Readable.fromWeb` nativos. |
| **Frontend** | HTML5 + CSS3 + JavaScript Vanilla | Cero paso de compilación (*build*), arranque inmediato, mantenimiento directo y compatibilidad total con el `Dockerfile` actual. |
| **Renderizado seguro** | `marked` + `DOMPurify` (servidos en `/vendor/`) | Convierte respuestas Markdown en HTML sanitizado localmente, sin depender de CDNs externos. |
| **Resaltado opcional** | `public/highlight.js` (Vanilla) | Tokenizador propio de una pasada con escape HTML para bloques de código cuando aparezcan. |
| **Calidad y Contenedores** | GitHub Actions + Docker (`node:20-alpine`) | Validación automática en PRs y despliegue continuo en Render tras merge en `main`. |

---

## 4. Historial de implementaciones

### Base inicial (`main` original)
- Servidor proxy `server.js` conectado a `/parameters`, `/conversations`, `/messages`, `/chat-messages` (SSE) y `/stop`.
- Página de bienvenida (`/`) y chat minimalista (`/chat`) con historial, renombrado y borrado.
- Simulador local (`tools/mock-dify.js`), `Dockerfile` y pipeline `.github/workflows/ci-cd.yml`.

### Nivel 1 — Personalización visual y experiencia de usuario (`feat/nivel-1-personalizacion-ui`, mergeada en `main`)
- **Gestor de tema claro/oscuro (`public/theme.js`):** botón manual en `/` y `/chat`, persistido en `localStorage` (`lumi-theme`) con carga síncrona en `<head>` para evitar destellos.
- **Identidad visual unificada:** avatares en mensajes, marcas de tiempo, insignia de estado y paleta coherente con `logo.svg`.
- **Acciones por mensaje y código:** botones de copiar respuesta, regenerar respuesta y bloques de código con cabecera y copia directa (`public/highlight.js`).
- **Razonamiento `<think>`:** visualización en bloque desplegable `<details>` durante streaming y en historial.
- **Navegación y diálogos:** barra lateral colapsable en escritorio, buscador de conversaciones, tarjetas de sugerencias iniciales y modales/toasts accesibles en reemplazo de `prompt`/`confirm`/`alert`.

### Nivel 2 — Capacidades avanzadas de la API de Dify (`feat/nivel-2-funciones-dify`)
- **Citas y fuentes de conocimiento (RAG):** renderizado de `metadata.retriever_resources` (y en historial) como tarjetas desplegables de *"Fuentes consultadas"* con documento, colección, relevancia y fragmento citado.
- **Parámetros de contexto dinámicos (`inputs`):** lectura automática de `user_input_form` desde `GET /parameters` para configurar variables (ej. *enfoque* o *jurisdicción*) desde un panel desplegable en la cabecera.
- **Subida de documentos e imágenes:** botón de adjuntar y *drag & drop* hacia `POST /api/files/upload`, enviando adjuntos validados en `POST /api/chat` (activado según `file_upload` de Dify).
- **Valoración de respuestas (👍 / 👎):** proxy a `POST /messages/:id/feedbacks` para registrar retroalimentación directamente en Dify.
- **Preguntas sugeridas de seguimiento:** consulta automática a `GET /messages/:id/suggested` al finalizar una respuesta cuando `suggested_questions_after_answer` está habilitado.
- **Entrada y salida de voz:** soporte para dictado (`POST /api/audio-to-text`) y lectura en voz alta (`POST /api/text-to-speech`) cuando la app de Dify los habilita.
- **Contextualización y alcance explícito (`/` y `/chat`):** portada con sección de *Alcance y propósito* (qué consultas cubre y qué queda fuera de alcance), cabecera e inicio del chat con etiquetas temáticas, modal informativo **Alcance** (`#btnScope`) y textos guía alineados con ética en IA, periodismo y comunicación.
- **Simulador actualizado (`tools/mock-dify.js`):** escenarios de dilemas éticos vinculados con IA, periodismo y comunicación con citas RAG simuladas.

---

## 5. Endpoints del backend

| Método | Ruta local | Endpoint en Dify Service API | Descripción |
|---|---|---|---|
| `GET` | `/health` | — | Healthcheck para hosting/contenedores. |
| `GET` | `/api/config` | `GET /parameters` | Título, bienvenida, sugerencias, `user_input_form`, `file_upload` y banderas de voz/citas. |
| `GET` | `/api/conversations` | `GET /conversations` | Lista de conversaciones del usuario (`req.uid`). |
| `GET` | `/api/conversations/:id/messages` | `GET /messages` | Historial de mensajes, adjuntos, valoraciones y citas. |
| `POST` | `/api/conversations/:id/name` | `POST /conversations/:id/name` | Renombrar conversación (manual o automático). |
| `DELETE` | `/api/conversations/:id` | `DELETE /conversations/:id` | Eliminar conversación. |
| `POST` | `/api/chat` | `POST /chat-messages` | Envío de consulta con `inputs`, `files` y respuesta en streaming SSE. |
| `POST` | `/api/chat/:id/stop` | `POST /chat-messages/:taskId/stop` | Detener una generación en curso. |
| `POST` | `/api/messages/:id/feedbacks` | `POST /messages/:id/feedbacks` | Enviar valoración `like`, `dislike` o `null`. |
| `GET` | `/api/messages/:id/suggested` | `GET /messages/:id/suggested` | Obtener preguntas sugeridas de seguimiento. |
| `POST` | `/api/files/upload` | `POST /files/upload` | Subir documentos o imágenes binarias (máx. 15 MB). |
| `POST` | `/api/audio-to-text` | `POST /audio-to-text` | Transcribir audio dictado a texto. |
| `POST` | `/api/text-to-speech` | `POST /text-to-speech` | Convertir respuesta o mensaje a audio en streaming. |

---

## 6. Seguridad y flujo DevOps (CI/CD)

### Controles de seguridad implementados
- **Secretos aislados:** `.env` está excluido en `.gitignore` y `.dockerignore`. El pipeline falla si `.env` aparece versionado o si `DIFY_API_KEY` se filtra al HTML servido.
- **Sanitización y validación:**
  - Los parámetros de ruta `:id` y `conversation_id`/`upload_file_id` se validan con `ID_RE` (`/^[\w-]{1,64}$/`).
  - Los archivos en `/api/chat` se filtran con lista blanca de tipos y nombres sanitizados (`safeFilename`).
  - Todo el texto del usuario, citas RAG, nombres de archivo y títulos de historial se insertan mediante `textContent`; el Markdown de Lumi se sanitiza con `DOMPurify`.
- **Contenedor mínimo:** `Dockerfile` usa `mirror.gcr.io/library/node:20-alpine`, instala solo dependencias de producción (`npm ci --omit=dev`), excluye `tools/` y ejecuta como usuario no privilegiado `USER node`.

### Pipeline CI/CD (`.github/workflows/ci-cd.yml`)
Se ejecuta automáticamente en cada `push` o `pull_request` hacia `main`:
1. Comprobación de sintaxis (`node --check`) en `server.js`, `public/*.js` y `tools/mock-dify.js`.
2. Auditoría de dependencias (`npm audit --omit=dev --audit-level=high`).
3. Verificación de ausencia de `.env` en el repositorio.
4. Pruebas de integración contra `tools/mock-dify.js` (páginas, endpoints Nivel 1 y Nivel 2, streaming SSE con citas RAG y control antifugas de API Key).
5. Validación de build de imagen Docker (`docker build`).
6. Despliegue automático en **Render** únicamente tras merge/push en `main` si el CI pasa.

### Estrategia de ramas
- **`main`:** rama protegida y estable lista para producción.
- **`feat/*`:** una rama por bloque funcional (ej. `feat/nivel-1-personalizacion-ui`, `feat/nivel-2-funciones-dify`) integrada mediante Pull Request en GitHub.

---

## 7. Ejecución local

### Con simulador (sin API Key real de Dify)
```bash
# Terminal 1: simulador de Dify (puerto 5001)
npm run mock

# Terminal 2: servidor Lumi (puerto 3000)
DIFY_API_URL=http://localhost:5001/v1 DIFY_API_KEY=test npm start
```

### Con una app real de Dify
1. Copia `.env.example` a `.env` y configura `DIFY_API_KEY` (y `DIFY_API_URL` si usas self-hosted).
2. Ejecuta `npm start` (o `npm run dev` para recarga automática).
3. Abre <http://localhost:3000> o <http://localhost:3000/chat>.
