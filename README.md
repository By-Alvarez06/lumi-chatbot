# Lumi: frontal propio para tu bot de Dify

**Lumi** es el nombre del chatbot. Es una interfaz de chat propia conectada a la **Service API de Dify**,
con un backend Node/Express que hace de proxy para que la **API Key nunca llegue al navegador**.

**Páginas:**
- `/`: página de presentación de Lumi con botones para entrar al chat.
- `/chat`: el chat.

**Funciones:**
- Respuestas en *streaming* (SSE), con Markdown, código y tablas.
- Historial de conversaciones con opciones para abrir, renombrar y eliminar.
- Botón para detener la respuesta.
- Mensaje de bienvenida y preguntas sugeridas tomados de la configuración de tu app en Dify.
- Estado del paso en curso en *chatflows* y de las herramientas en agentes.
- Modo oscuro automático y diseño adaptado a móvil.

Es compatible con apps de tipo **Chatbot**, **Chatflow** y **Agente**.

## Requisitos
- Node.js 18 o superior.
- Una app de Dify publicada y su API Key (**App → Acceso API → API Key**).

## Puesta en marcha

```bash
npm install
cp .env.example .env      # en Windows: copy .env.example .env
# edita .env y pega tu DIFY_API_KEY (y DIFY_API_URL si usas Dify self-hosted)
npm start
```

Después abre <http://localhost:3000> (presentación) o <http://localhost:3000/chat> (chat directo).

### Probar sin Dify (simulador)
```bash
npm run mock                                   # terminal 1
DIFY_API_URL=http://localhost:5001/v1 DIFY_API_KEY=test npm start   # terminal 2
```

## Estructura

```
server.js           Proxy hacia Dify (API Key, identidad del usuario, streaming) y páginas
views/index.html    Página de presentación (ruta /)
views/chat.html     Estructura del chat (ruta /chat)
public/landing.css  Estilos de la presentación
public/styles.css   Estilos del chat (cambia colores en :root)
public/app.js       Lógica del chat: SSE, historial, detener, etc.
public/logo.svg     Logo de Lumi (también se usa como favicon)
tools/mock-dify.js  Simulador de la API para desarrollo
```

En los HTML de `views/`, el marcador `%APP_TITLE%` se sustituye por el nombre del bot
definido en `.env`. Para cambiarle el nombre basta con editar `APP_TITLE`:

```env
APP_TITLE=Lumi
```

## Endpoints del backend

| Método | Ruta | Llama en Dify a |
|---|---|---|
| GET | `/api/config` | `GET /parameters` |
| GET | `/api/conversations` | `GET /conversations` |
| GET | `/api/conversations/:id/messages` | `GET /messages` |
| POST | `/api/conversations/:id/name` | `POST /conversations/:id/name` |
| DELETE | `/api/conversations/:id` | `DELETE /conversations/:id` |
| POST | `/api/chat` | `POST /chat-messages` (streaming) |
| POST | `/api/chat/:taskId/stop` | `POST /chat-messages/:taskId/stop` |

## Personalización habitual

- **Colores y marca:** edita las variables de `:root` en `public/styles.css` y `public/landing.css`. Para el nombre del bot, usa `APP_TITLE` en `.env`.
- **Que el bot se presente como Lumi:** el nombre de esta web no cambia el bot de Dify. Añade en el prompt de tu app de Dify algo como *"Te llamas Lumi y eres un asistente amable"* y pon un mensaje de bienvenida en **Funciones → Apertura de conversación**.
- **Usuarios con login:** ahora cada navegador recibe un id anónimo en una cookie. Si tu web tiene autenticación, en `server.js` sustituye `req.uid` por el id de tu usuario (por ejemplo, desde tu sesión o JWT). Así cada persona verá su historial en cualquier dispositivo.
- **Variables de entrada (`inputs`):** si tu app de Dify define variables en "Inicio" o "Variables", envíalas desde `app.js` en el cuerpo de `/api/chat`, por ejemplo `{ query, conversation_id, inputs: { idioma: 'es' } }`.
- **Subida de archivos o imágenes:** añade una ruta que reenvíe a `POST /files/upload` de Dify y pasa los `files` en `/api/chat`.

## Despliegue
Funciona en cualquier servicio que ejecute Node, como Render, Railway, Fly.io, un VPS o Docker.
Detrás de **nginx**, desactiva el buffering para que el streaming llegue en tiempo real:

```nginx
location /api/chat {
  proxy_pass http://localhost:3000;
  proxy_buffering off;
  proxy_read_timeout 300s;
}
```

> Nota: Dify separa las conversaciones creadas por API de las de su WebApp,
> así que en este historial no aparecerán los chats hechos en la web de Dify.
