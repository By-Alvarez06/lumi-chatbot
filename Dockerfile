# Espejo oficial de Docker Hub en Google Cloud (sin autenticación)
FROM mirror.gcr.io/library/node:20-alpine

WORKDIR /app

# Instalar solo dependencias de producción de forma determinista
COPY package*.json ./
RUN npm ci --omit=dev

# Copiar código de la aplicación (sin tools/ ni archivos locales)
COPY server.js ./
COPY views ./views
COPY public ./public

# Ejecutar con usuario no privilegiado por seguridad
USER node

EXPOSE 3000
CMD ["npm", "start"]