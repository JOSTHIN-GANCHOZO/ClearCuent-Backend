# AGENTS.md — backend de ClearCuent

Abrir OpenCode desde el hub `ClearCuent/`. Aplicar las reglas globales de `../AGENTS.md` y los requisitos de `../docs/DERCAS.md`; este archivo **solo** añade reglas específicas del backend. DA-12/AM-43: `backend/` será un repositorio independiente y la documentación/agentes permanecen en el hub. D-03 instaló el entorno base el 18/11/2026; el 19/11 se integraron en `develop` el esquema del Módulo 1 (PR #1) y el login RF-02 (PR #2). Registro, renovación, recuperación, logout, `/sync` y ADMIN siguen pendientes.

## Stack y estructura

- Node, Express, TypeScript, Sequelize + sequelize-cli, PostgreSQL, Zod, JWT, Argon2id, Helmet, rate limiting, node-cron, expo-server-sdk, Nodemailer (Brevo), Swagger/OpenAPI y Sentry, según DERCAS 5.2. No añadir librerías sin aprobación.
- `src/{config,routes,controllers,services,middleware,models,schemas,jobs,utils}`; `migrations/` y `tests/{unit,http}/`. Rutas solo declaran rutas; controladores validan con Zod y llaman servicios; servicios aplican reglas y no conocen HTTP. `utils/{dinero,fechas}.ts`. Consultar siempre RF/RN con grep antes de implementar y comprobar que no existe ya.
- API `/api/v1`, rutas en español sin tildes, minúsculas y con guiones. Errores estructurados: `{ error: { codigo, mensaje, detalles } }`; no revelar si un correo existe salvo en registro (AM-35).
- Dinero en centavos enteros y timestamps de creación/actualización UTC ISO 8601; fecha de negocio `YYYY-MM-DD` en zona de la cuenta. El servidor es fuente de verdad: recalcula cuotas, saldos y estados. Se mantiene toda la lógica de dominio en `../AGENTS.md` (RF-18, RN 5.2.5 y §3.12).

## Seguridad y sincronización

- Denegación por defecto: cada endpoint declara rol requerido; `usuario_id` solo de la sesión/token, nunca del cuerpo; recurso ajeno responde 404. Registro público siempre `MERCHANT`. El diseño ADMIN 0.3 en `../docs/diseno/adminweb-g2.md` sigue pendiente A6/G2, alineación con `Usuario` y OpenAPI versionado. No implementarlo por la instalación del entorno.
- A0 es `orquestador`; A4 `desarrollador-frontend` consume la API desde móvil/AdminWeb. A2 `disenador` solo propone UI/UX en el hub: el esquema, contratos, seguridad y aprobaciones técnicas siguen humanos; no le delegues diseño backend.
- Escrituras de negocio por `POST /sync/push` y lecturas por `GET /sync/cambios`, conforme al contrato **aún no aprobado** que residirá únicamente en `../docs/diseno/` del hub. No implementar `/sync` hasta diseño y aprobación humana. Recalcular conflictos: abono excedente sincronizado `revisar`, venta anulada rechazo, doble anulación ignorada (DERCAS §3.12).
- Sin secretos en archivos versionables ni datos personales/importes en logs o Sentry. Migraciones de esquema en PR propio, con autorización humana. No implementar las partes de ADMIN sin diseño de autenticación y autorización aprobados; la aprobación de inclusión en v1 no resuelve los detalles AM-47 pendientes.

## Verificación y límites

- Desde `backend/`: `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`; `npm run dev`, `npm run build`, `npm start`, `npx sequelize-cli db:migrate` solo cuando corresponda. D-23 usa SWC; lint/typecheck/build/formato y `test:runner` pasan. La suite funcional de login tiene 14 pruebas HTTP (RF-02/RF-07); el resto de RF sigue sin pruebas. No presentar descubrimiento cero como RF probado.
- Jest/Supertest en `tests/{unit,http}/`; nombrar casos con RF y CA. No editar `../docs/`, `../.opencode/` ni código de mobile como parte de una tarea exclusivamente backend. Las operaciones Git siguen las autorizaciones, revisiones, flujo y límites de la sección **Git** de `../AGENTS.md`; ningún agente despliega aplicaciones ni publica releases.
