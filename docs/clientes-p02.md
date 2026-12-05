# P-02 — módulo backend de clientes

**Trazabilidad:** RF-09, RF-10, RF-11; contrato y esquema de sincronización v1 aprobados.

## Contratos implementados

- `POST /api/v1/sync/push`: acepta exclusivamente operaciones `cliente.crear` en esta etapa. Procesa cada operación en su propia transacción y conserva la respuesta en `operaciones_sync` para reintentos idempotentes.
- `GET /api/v1/sync/cambios`: entrega cambios de clientes ordenados por `(actualizado_en, tipo_entidad, id)`, con snapshot y cursor firmado. Las demás colecciones se devuelven vacías; esto no declara implementados otros RF de sincronización.
- `PATCH /api/v1/clientes/{id}`: edición online parcial y estricta. `direccion` y `notas` aceptan `null`; el recurso inexistente o ajeno responde 404.

No existen `POST /clientes` ni `GET /clientes`: el alta y las lecturas comerciales siguen el contrato `/sync` v1.

## Validación y aislamiento

- El teléfono se recibe normalizado en E.164 y se valida con `libphonenumber-js/max`.
- `usuario_id` y `dispositivo_id` proceden de la sesión; nunca del cliente HTTP.
- Los cursores usan `SYNC_CURSOR_SECRET`, externo al repositorio y de al menos 32 bytes.
- Los teléfonos duplicados están permitidos. La advertencia de duplicado es una decisión local de interfaz, no una restricción de PostgreSQL.

## Archivos principales

- `src/schemas/{cliente,sync}.schema.ts`
- `src/services/{clientes,sync}.service.ts`
- `src/controllers/{clientes,sync}.controller.ts`
- `src/routes/{clientes,sync}.routes.ts`
- `src/models/{cliente,operacionSync}.model.ts`
- `tests/http/clientes.p02.test.ts`

## Límites de esta etapa

- Solo se sincronizan clientes; no se implementan aún las demás operaciones del contrato.
- Una colisión concurrente por unicidad reabre la operación en una transacción nueva y devuelve la respuesta original; existe una prueba HTTP con dos reenvíos simultáneos.
- Los timestamps del cursor conservan los seis decimales de PostgreSQL para mantener la terna exacta entre páginas.
- La validación de despliegue depende de configurar la migración comercial y `SYNC_CURSOR_SECRET` fuera del repositorio.
