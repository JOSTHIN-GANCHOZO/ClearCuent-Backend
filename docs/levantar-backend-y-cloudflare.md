# Levantar el backend y exponerlo con Cloudflare

Guía manual para desarrollo local. No incluye secretos: los valores viven solo en `backend/.env`
(ignorado por Git) y se toman de `backend/.env.example` como lista de nombres.

## Requisitos

- Node 24 y dependencias instaladas: `npm ci` dentro de `backend/`.
- PostgreSQL 17 local como servicio de Windows `postgresql-x64-17`.
- `cloudflared` instalado (en este equipo: `C:\Program Files (x86)\cloudflared\cloudflared.exe`, ya en el `PATH`).
- `backend/.env` con `DATABASE_URL` y los secretos JWT/verificación/recuperación/SMTP (ver `.env.example`).

## 1. PostgreSQL

```powershell
Get-Service postgresql-x64-17
# Si está detenido (requiere consola elevada):
Start-Service postgresql-x64-17
```

## 2. Backend

```powershell
cd backend
npm run dev
```

- Escucha en `http://localhost:3000` (o en `PORT` si está definido en `.env`).
- `npm run dev` usa `tsx watch`: recarga al guardar.
- Si PowerShell bloquea `npm.ps1` (política de ejecución), usa:
  `cmd /c "npm run dev"`.
- Comprobación rápida (sin token debe responder 401, lo que confirma que la API responde):

```powershell
curl.exe -i http://localhost:3000/api/v1/sync/cambios
```

## 3. Túnel de Cloudflare (URL pública temporal)

En **otra** terminal:

```powershell
cloudflared tunnel --url http://localhost:3000 --no-autoupdate
```

- La salida muestra una URL `https://<aleatoria>.trycloudflare.com`.
- Esa URL cambia **cada vez** que reinicias el túnel (quick tunnel, sin cuenta).
- Sirve para HTTPS real con el móvil sin tocar el router.
- La API local no exige HTTPS fuera de producción (`NODE_ENV=production`); con el túnel la
  petición llega por HTTPS público y se reenvía a `localhost:3000`.

Comprobación:

```powershell
curl.exe -i https://<aleatoria>.trycloudflare.com/api/v1/sync/cambios
```

## 4. Apuntar la app móvil a la URL

En `mobile/`, la base de la API se lee de `EXPO_PUBLIC_API_URL`
(no pongas secretos en variables `EXPO_PUBLIC_*`). Opciones:

```powershell
# Temporal, en la sesión de Metro:
$env:EXPO_PUBLIC_API_URL="https://<aleatoria>.trycloudflare.com"
cd mobile
npx expo start -c
```

O ajusta el perfil de `mobile/eas.json` (propuesta D-13, pendiente de aprobación).
Reinicia Metro con `-c` para descartar caché y recarga la app.

## 5. Detener

- `Ctrl+C` en la terminal de `cloudflared`.
- `Ctrl+C` en la terminal del backend.
- PostgreSQL puede seguir como servicio; no es necesario detenerlo.

## Notas

- El túnel rápido no es para producción: no hay dominio estable, ni control de acceso, ni
  réplicas. Para un entorno fijo hace falta un túnel con nombre (`cloudflared tunnel login`,
  `cloudflared tunnel create`, `config.yml`, ruta DNS) y su propio runbook.
- No expongas PostgreSQL (puerto 5432) por el túnel. Solo el puerto de la API.
- Nunca publiques `backend/.env` ni imprimas sus valores en logs o capturas.
- Si el backend no arranca, el log indica el fallo de `authenticate()` de Sequelize: revisa que
  PostgreSQL esté arriba y que `DATABASE_URL` apunte a la base correcta.
