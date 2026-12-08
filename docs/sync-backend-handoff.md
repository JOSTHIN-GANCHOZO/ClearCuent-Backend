# Sincronización backend y guía para móvil

7 de diciembre de 2026 · RF-48, RF-49, RN 5.6.4, RF-02/05. Revisión sobre `feat/rf-12-detalle-estado-clientes`, HEAD 16e9c31208ae8e1eaf92abc12c6e7d315d9f9d00, igual a la referencia local origin/develop. Incluye clientes, contado, crédito, abonos y sesiones. Se preservaron cambios locales previos. No implica despliegue.

Rigen DERCAS y docs/diseno/contrato-sync-v1.md del hub. Se mantiene v1: mismas rutas, esquema, autenticación y respuestas públicas. Se añade límite de cuerpo de 5 MB en `/sync/push` (413 `cuerpo_demasiado_grande`, 400 `lote_invalido`) y el router de sync se monta antes del parser global. El límite específico de 300 solicitudes/15 min por usuario y dispositivo que fija el contrato **no está implementado**: sigue pendiente de decisión (hoy solo existe el límite global por IP).

## Resultado prioritario y transición

Antes, una venta sin cliente accesible o un abono sin venta accesible recibía rechazada/registro_inexistente. El servidor guardaba ese resultado. Crear después el padre y repetir el UUID devolvía duplicada con el rechazo original, indefinidamente mientras exista la fila. Se reprodujo el rechazo prematuro antes del cambio.

Ahora, sync.service.ts devuelve reintentar/dependencia_pendiente para crédito, contado con cliente y abono en ese supuesto. No escribe el movimiento ni operaciones_sync. El contado sin cliente sigue permitido. Un UUID ajeno y uno ausente producen la misma respuesta sin datos ni consultas de existencia global del padre. El servidor no conoce la cola ni el número de intentos del teléfono. El cierre del reintento corresponde al móvil.

| Resultado HTTP 200 por operación | Persistencia y acción |
|---|---|
| aceptada | Movimiento y resultado se confirman juntos. Aplicar registros, diferencias y revisar. |
| duplicada | No reaplica. Consultar resultado_original y usar la respuesta histórica. Actualizar luego por pull. |
| rechazada | Error definitivo con código y motivo. Se guarda para el titular. Una colisión de id_operacion de otra cuenta devuelve registro_inexistente sin exponer ni sobrescribir su fila. |
| reintentar | Sin reserva del UUID. resultado_original, registros y comprobante nulos, diferencias vacías y revisar falso. Enviar el padre primero y repetir una vez al final con idénticos UUID y contenido. Si persiste, marcar error local registro_inexistente, conservar motivo y permitir recuperación manual. |

**Rechazos anteriores al arreglo.** No se reescribieron. Ante rechazo definitivo confirmado, comprobar titular, padre sincronizado y ausencia del movimiento mediante conciliación. Si corresponde corregir, conservar entidad_id y referencias, generar otro id_operacion y guardar la relación con el error. Si solo hubo timeout, 5xx o pérdida de respuesta, jamás cambiar UUID por incertidumbre. Reenviar el mismo. La clave es global y el servidor consulta al titular antes de devolver un duplicado. No reutilizarla para otro contenido.

En ventasSync.service.ts ya existe una excepción móvil para algunos registro_inexistente con padre pendiente. Eso no desbloquea rechazos persistidos. Implementar tratamiento explícito de reintentar, sin bucle ni confirmación falsa. Distinguir el error local tras agotar intentos del rechazo definitivo del servidor.

## Lotes

POST /api/v1/sync/push valida todo el sobre estricto antes de escribir. De 1 a 100 operaciones, identificadores de operación distintos. Se admiten cliente.crear, venta.crear y abono.crear. Enviar cronológicamente respetando cliente → venta → abono. El servidor recorre el orden recibido, sin reordenar. Cada operación tiene su transacción. Un rechazo de negocio permite continuar. Una carrera de unicidad reabre la transacción una vez y consulta el resultado. Un fallo técnico puede dejar un prefijo confirmado.

- 400 lote_invalido impide procesar todo el lote. Validar localmente, aislar la entrada inválida y conservar las válidas en orden. version_no_soportada requiere corregir versión.
- Se corrigió el parser genérico de 100 KiB que interceptaba push. Ahora solo push autenticado admite los 5 MB de v1. JSON roto devuelve 400 lote_invalido y exceso devuelve 413 cuerpo_demasiado_grande. Dividir por tamaño UTF-8 sin cambiar UUID. Si una sola operación excede el máximo, corregirla. Sin fotos.
- Un error HTTP no equivale a rechazo individual. Conservar la cola hasta recibir resultados.

## Límites y reanudación

app.ts aplica antes de autenticar 100 solicitudes por IP en 15 minutos, compartidas entre rutas, con almacenamiento en memoria por proceso. Auth conserva límites adicionales. La petición 101 puede cortar una restauración. A 500 filas por página, 100 páginas cubren como máximo 50 000 filas sin otro tráfico. Cinco comerciantes tras una IP pueden consumir la ventana con 20 páginas cada uno.

El middleware ya entrega 429 limite_solicitudes, Retry-After en segundos (mínimo 1) y cabeceras estándar. erroresSync.ts ya lee la espera. Pausar la cola compartida, esperar al menos ese plazo con dispersión, usar espera exponencial acotada si falta, evitar ciclos paralelos y reanudar la misma página o el mismo push. No renovar sesión ni invalidar cursor por 429.

**Propuesta pendiente de aprobación y carga.** Medir 429, latencia y páginas sin datos personales. Para sync autenticado evaluar 300 lecturas y 100 escrituras por cuenta cada 15 minutos, ráfagas limitadas y techo adicional de 600 por IP para tráfico autenticado. Mantener el filtro previo contra abuso, el límite actual para anónimos y las defensas de auth. Separar el presupuesto global de sync solo al disponer de protección equivalente antes de autenticar, verificar proxy y usar contadores compartidos si hay réplicas. Añadir solo un segundo límite detrás del actual no resolvería el cuello de botella.

## Cursor y concurrencia

GET /api/v1/sync/cambios?version_contrato=1 filtra todas las entidades por cuenta. Cursor opaco sin caducidad temporal, HMAC-SHA256, comparación segura, versión y titular. Se rechazaron segmentos adicionales y firmas base64url no canónicas que antes se toleraban. También se corrigió la clasificación de parámetros GET inválidos con versión textual válida. Un límite inválido da datos_invalidos. Un cursor alterado o cruzado da 400 cursor_invalido.

1. Aislar por cuenta y serializar ciclos. Conservar datos, cola y último cursor confirmado durante toda la descarga. Usar desde codificado y limite 1–500 (500 predeterminado, combinado entre entidades).
2. Solo ante cursor_invalido, apartar el cursor fallido y reiniciar una vez sin desde. El móvil revisado ya intenta esto, pero pone el confirmado a NULL antes del éxito. Preferir una marca de recuperación separada. No borrar SQLite, claves ni operaciones.
3. Aplicar por UUID de forma repetible, respetar relaciones entre páginas y proteger cambios pendientes y errores locales. No inferir borrados por listas vacías. Seguir siguiente_cursor hasta hay_mas=false. Confirmar cursor y fecha de éxito únicamente al guardar la última página, incluso vacía.
4. Si falla la recuperación, conservar el estado confirmado y comunicar el error. No reiniciar indefinidamente. Un 429 o fallo de red permite continuar con la página pendiente si se conservó su contexto.

**Riesgo previo de concurrencia.** El corte temporal permanece fijo por ciclo y la terna actualizado_en, orden de entidad e id conserva microsegundos. Las escrituras posteriores al corte normalmente aparecen en el ciclo siguiente. El corte no mantiene una instantánea transaccional entre solicitudes. Una escritura invisible al leer que confirme después con marca anterior a la terna recorrida podría omitirse. Riesgo por inspección, sin reproducción concurrente en esta entrega. Una descarga completa permite conciliar. Probar con dos transacciones de confirmación invertida y evaluar una secuencia de cambios serializada por cuenta antes de aprobar cambios de esquema o cursor. No se promete consistencia absoluta.

## Sesiones

Ambas rutas exigen token de acceso, MERCHANT y sesión activa. Push compara dispositivo_id con la identidad autenticada. Una discrepancia devuelve 401 sesion_revocada antes de procesar, sin que esa comparación por sí sola revoque la fila. Mantener ese control. Un cambio de dispositivo puede invalidar la sesión anterior.

Ante 401 token_vencido del acceso, coordinar una renovación por POST /api/v1/auth/renovar y repetir una vez con el nuevo acceso. Se comprueban firma, hash del refresh, titular, rol, dispositivo, revocación y vencimiento. La renovación entrega acceso y expiración. Si falla por red conservar pendientes. Ante sesión revocada, token inválido o renovación vencida, detener el ciclo y recuperar autenticación sin mezclar cuentas. No tratar un 403 como dependencia.

## Validación

Ejecutada el 08/12/2026 en local sobre este árbol:

- `npm run lint`: verde.
- `npm run typecheck`: verde.
- `npm test`: **14/14 suites, 291/291 pruebas** (incluye las suites HTTP contra PostgreSQL local).

Contrato verificado en el código: `reintentar`/`dependencia_pendiente` no escribe `operaciones_sync` ni movimientos; un rechazo histórico se devuelve como `duplicada` conservando `resultado_original` sin reescribir la fila; la colisión de `id_operacion` con otra cuenta devuelve `registro_inexistente`; `leerCursor` es constant-time y rechaza cursores manipulados o de otra cuenta; el límite de 5 MB se aplica después de autenticar.

Revisión A6 independiente (08/12/2026): **sin bloqueantes**. Corregido en esta entrega: la cita normativa del aislamiento (RN 5.5.1, no RN 5.6.4). Registrado y **sin implementar**:

- **M-1** el contrato fija 300 solicitudes/15 min por usuario y dispositivo; solo existe el límite global por IP. Requiere decisión humana (implementar o ajustar el contrato).
- **m-2** `cliente.crear` con `id_operacion` de otra cuenta devuelve `registro_inexistente`, mientras venta y abono devuelven `datos_invalidos`; uniformarlo es decisión de contrato.
- **m-3** `version_no_soportada` se devuelve también para versiones con tipo o formato inválido.
- **m-5** falta prueba directa de la colisión de `id_operacion` ajena (las actuales usan colisión de `entidad_id`).
- **o-1** no existe job de resumen diario en `src/jobs/`; si se implementa, debe excluir ventas anuladas igual que `actualizarVencimientos`.

No se declara cerrado: faltan la validación integrada con el móvil y el merge a `develop`. A6 no pudo ejecutar la suite en su entorno; las cifras son de esta ejecución local.
