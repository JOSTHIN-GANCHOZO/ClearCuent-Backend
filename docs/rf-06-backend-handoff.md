# RF-06 · Cuentas de cobro del comerciante

Rama `feat/rf-06-cuentas-cobro` creada desde `feat/rf-16-venta-contado`, base `e32f4e5999ab55406b576a7f66eb0370cd909edf`. Implementación local. RF-06 sigue abierto hasta validar la integración móvil.

## Contrato online

DERCAS RF-06, RI-15, catálogo §5.5 y RN 5.6.7. El catálogo fija métodos y rutas. Esta implementación concreta los cuerpos en snake_case, el PATCH parcial y el 409 de capacidad. No cambia sync v1.

Usar HTTPS, Authorization Bearer de MERCHANT con sesión activa y JSON para escrituras con cuerpo. Base `/api/v1/cuentas-cobro`. Sin parámetros de consulta. Los ejemplos son sintéticos.

| Operación | Solicitud | Éxito |
|---|---|---|
| GET base | Sin cuerpo | 200 con todas las cuentas por posicion ascendente, o `{"cuentas":[]}` |
| POST base | Cuatro campos obligatorios | 201 con cuenta |
| PATCH base/{id} | Uno o más campos editables | 200 con cuenta completa actualizada |
| DELETE base/{id} | Sin cuerpo | 204 sin contenido, incluso al eliminar la última |

POST

```json
{"banco":"Banco Ejemplo","tipo_cuenta":"Ahorros","numero_cuenta":"000123","titular":"Persona Ejemplo"}
```

PATCH sobre /api/v1/cuentas-cobro/43210000-0000-4000-8000-000000000001

```json
{"titular":"Nuevo titular"}
```

Respuesta POST (PATCH usa el mismo envoltorio con los valores actualizados)

```json
{"cuenta":{"id":"43210000-0000-4000-8000-000000000001","posicion":1,"banco":"Banco Ejemplo","tipo_cuenta":"Ahorros","numero_cuenta":"000123","titular":"Persona Ejemplo"}}
```

GET después de editar

```json
{"cuentas":[{"id":"43210000-0000-4000-8000-000000000001","posicion":1,"banco":"Banco Ejemplo","tipo_cuenta":"Ahorros","numero_cuenta":"000123","titular":"Nuevo titular"}]}
```

Los cuatro campos son texto obligatorio no vacío tras recortar extremos, sin carácter NUL. Máximos de banco 120, tipo_cuenta 50, numero_cuenta 80 y titular 160. Tipo libre. Preservar ceros y formato del número. No se impone catálogo bancario ni unicidad de número. Se rechazan claves adicionales, incluido cualquier propietario. id UUID y posicion entera 1–5 son de salida. El propietario procede de la sesión.

El alta bloquea la fila del comerciante dentro de la transacción antes de elegir la menor posición libre. El CHECK y el índice único por propietario y posición de la migración existente respaldan el máximo. Editar conserva posición. Borrar libera el hueco sin renumerar. Las consultas y mutaciones se restringen al comerciante autenticado.

## Errores

```json
{"error":{"codigo":"limite_cuentas_cobro","mensaje":"Puedes registrar hasta cinco cuentas de cobro","detalles":[]}}
```

| HTTP | codigo |
|---|---|
| 400 | datos_invalidos (UUID, cuerpo, campos o consulta) |
| 401 | token_invalido, token_vencido o sesion_revocada |
| 403 | acceso_denegado |
| 404 | registro_inexistente para UUID inexistente o ajeno en PATCH y DELETE válidos |
| 409 | limite_cuentas_cobro al intentar superar cinco |
| 429 | limite_solicitudes del límite global |
| 500 | error_interno |

## Copia SQLite para lectura offline

1. Tras login o recuperación de red, al abrir Datos de cobro y tras cada mutación confirmada, consultar GET. La lista completa es pequeña y autoritativa. Sin cursor, sin operaciones en cola y sin modificar /sync.
2. Validar respuesta y comprobar que sigue activa la misma cuenta y sesión. Serializar refrescos o descartar respuestas antiguas. Sustituir la lista completa de ese comerciante en una transacción cifrada, guardando id, posicion, los cuatro textos y fecha local de refresco. Un éxito con lista vacía limpia la copia. Eliminarla al cerrar sesión y nunca compartirla entre usuarios.
3. Si falla la descarga, conservar la última copia válida y señalar desactualización. Distinguir ausencia de copia de lista vacía confirmada. Si una escritura pierde la respuesta, consultar antes de repetir, especialmente POST. Si el servidor confirmó y falló el refresco, reintentar solo GET.
4. Sin conexión, bloquear la gestión e informar que requiere internet. Permitir lectura para preparar plantillas y comprobantes con todas las cuentas ordenadas. Conservar los valores utilizados al generar cada documento o mensaje, o el artefacto original, para que editar o eliminar no altere lo ya generado. La copia actual por sí sola no conserva historia. No registrar datos bancarios en logs.

## Matriz de aceptación

| CA | Backend | Validación pendiente |
|---|---|---|
| CA1 | Alta y listado múltiple | Flujo Perfil → Datos de cobro |
| CA2 | GET entrega todos los campos | Consumo real en plantillas y comprobantes online y offline |
| CA3 | Máximo concurrente, edición, eliminación y orden | Inclusión de todas las cuentas y reproducción histórica inalterada |
| CA4 | Gestión exclusivamente HTTP | Bloqueo y aviso sin conexión en dispositivo |

## Archivos y evidencia

- src/app.ts y src/routes/cuentasCobro.routes.ts registran y protegen las rutas.
- src/controllers/cuentasCobro.controller.ts, src/schemas/cuentaCobro.schema.ts y src/services/cuentasCobro.service.ts implementan validación, respuestas y persistencia.
- tests/http/cuentasCobro.rf06.test.ts y tests/unit/cuentaCobro.test.ts cubren HTTP y validación.
- docs/rf-06-backend-handoff.md documenta la entrega.
- Se reutilizan cuentaCobro.model.ts, su registro existente y 20261119000600-crear-cuentas-cobro.cjs. El entorno debe tener aplicada esa migración. No se requieren dependencias nuevas.

Jest con transformador temporal TypeScript externo por el problema previo de caché nativa SWC. Se normalizó en el proceso de prueba el nombre de DATABASE_TEST_URL con BOM. Sin cambios a .env ni a la configuración del proyecto. PostgreSQL de pruebas. Pasaron 11 pruebas unitarias y 6 HTTP de RF-06. La carrera envió seis altas y verificó cinco respuestas 201, una 409 y cinco filas. También se probaron aislamiento, validación, orden, reutilización, sesión revocada y rol incorrecto.

Resultados del 07/12/2026. Regresión completa con Jest en serie, 14/14 suites y 285/285 pruebas aprobadas. Tras tipar las lecturas de respuestas en las pruebas HTTP se repitieron las dos suites RF-06 (17/17), npm run lint y npm run typecheck, todos correctos. La ejecución con el transformador SWC habitual queda sin verificar. No se probó la aplicación móvil. El cierre funcional depende de la matriz anterior.
