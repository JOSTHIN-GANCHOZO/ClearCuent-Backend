# Clientes | Integración backend de RF-12 y RF-13

7 de diciembre de 2026 · Rama `feat/rf-12-detalle-estado-clientes` · Base `origin/develop` local `b09ec1c02387e0dddd955a2e45b5541a270bfcbf`. El develop local estaba 12 commits atrás. DNS impidió comprobar la punta en GitHub. La base incluye clientes (723d3b3), crédito (98db45b), abonos (5db8aee) y contado (e32f4e5). No acredita despliegue.

**Conclusión.** El pull v1 aporta los datos de RF-12 CA1–3 para los movimientos soportados. RF-13 CA1–2 permite determinar mora y casos inequívocos al día. La ventana personalizada depende de RF-40. La presentación y agregación corresponden al móvil. Queda pendiente validar la integración.

Fuentes del hub — DERCAS RF-12, RF-13, RF-19, RF-21–24, RF-27, RF-40, AM-11 y RN 5.2.9, diseño aprobado en `docs/diseno/esquema-sync-v1.md` y `contrato-sync-v1.md`. En backend se contrastaron la migración comercial, modelos, servicios de clientes y sync, proceso horario y `docs/p07-backend-handoff.md`. Los avisos antiguos de contrato inexistente en AGENTS están desactualizados.

## Datos de GET /api/v1/sync/cambios?version_contrato=1

Cada fila de `cambios` lleva id, usuario_id, creado_en y actualizado_en (marcas UTC). Importes enteros en centavos USD. Las fechas comerciales son YYYY-MM-DD.

| Lista | Campos de integración |
|---|---|
| clientes | nombre, telefono, direccion, notas, recordatorios_activos |
| ventas | cliente_id, modalidad, total, fecha, numero_cuotas, frecuencia, estado |
| items | venta_id, producto_id, concepto, cantidad, precio_unitario |
| cuotas | venta_id, numero, fecha_vencimiento, monto, monto_pagado, estado |
| abonos | venta_id, fecha, monto, tipo, metodo_pago, referencia, estado |
| abonos_cuotas | venta_id, abono_id, cuota_id, monto_aplicado |

Ventas y abonos incluyen motivo_anulacion, revisar, codigo_provisional y codigo_comprobante. Conservar nulos y ceros iniciales. El pull SQL lee estos campos directamente aunque el modelo de escritura sea parcial.

Relacionar siempre por usuario_id y UUID. Un cliente tiene muchas ventas. El contado sin cliente queda fuera del perfil. Cada venta tiene sus ítems, cuotas y pagos. La tabla de aplicaciones vincula muchos abonos con muchas cuotas. Las claves compuestas exigen misma cuenta y venta en ambos extremos y un solo registro por par. La edición de cliente conserva su UUID.

## RF-12 en SQLite

1. **Saldo (CA1, RF-24).** Para cada venta del cliente distinta de anulada, calcular max(0, total menos suma de pagos vigentes). Incluir cada pago una sola vez según su tipo (contado, pago_inicial o abono). Sumar los saldos por venta. Un exceso marcado revisar conserva el importe histórico y nunca compensa otra deuda. Agregar antes de unir cuotas o aplicaciones para evitar multiplicar pagos.
2. **Créditos (CA3).** Seleccionar modalidad credito con saldo positivo entre esas ventas. Incluir pendientes, abonadas y vencidas. El contado pagado aporta cero. Por cuota, pendiente = monto menos monto_pagado. El cronograma ya descuenta la inicial. Las aplicaciones explican la distribución desde la más antigua, sin volver a restarlas. Contrastar la suma pendiente con el saldo tras completar la descarga. Ante diferencias, revisar cola y reconciliar con servidor.
3. **Próxima cuota (CA3).** Tomar la primera con pendiente positivo por fecha_vencimiento, numero e id ascendentes, incluso vencida o parcial. Mostrar fecha, número y pendiente. Si falta cronograma para un crédito activo, indicar datos incompletos.
4. **Historial (CA2).** Unir eventos de venta y de pago por venta_id, incluidos contado e inicial. Ordenar por fecha comercial y desempatar de forma estable, por ejemplo con creado_en, tipo e id. Conservar anulados identificados con motivo, referencias y códigos. Excluir del cálculo toda venta anulada con sus descendientes y todo pago anulado con sus aplicaciones. Las cuotas heredan la anulación. RF-21 y RF-27 aún carecen de push habilitado. Al habilitarlos, verificar también recálculo y trazabilidad de anulaciones parciales.

## RF-13 en lista y perfil

Reutilizar una consulta para ambas vistas. Considerar solo cuotas con pendiente positivo de créditos activos. Calcular hoy en la zona de la cuenta disponible en el perfil. Refrescar al cambiar de día, zona, datos o configuración. RF-24 CA6 exige evaluar fechas también offline y reconciliar con el servidor al sincronizar.

| Prioridad | Condición | Indicador |
|---|---|---|
| 1 | Algún vencimiento anterior a hoy, aunque tenga pago parcial | En mora |
| 2 | Sin mora y algún vencimiento entre hoy y hoy + anticipación configurada, inclusive | Por vencer |
| 3 | Demás casos con información suficiente, incluido cliente sin deuda | Al día |

Hoy todavía no es mora. AM-11 vincula la ventana a RF-40. El pull devuelve configuracion_recordatorios vacía. recordatorios_activos no define la ventana. RF-40 establece 1–7 días y un valor inicial de 3. Sin configuración, hoy o mañana entran para cualquier ventana válida y después del día 7 queda fuera. Si la primera cuota cae entre los días 2 y 7, dejar la clasificación pendiente de configuración, salvo mora. Evitar fijar 3 como preferencia real. No se implementaron recordatorios.

## Integración y comprobaciones

- Descargar todas las páginas usando desde=siguiente_cursor opaco. Confirmar por cuenta al aplicar la última con hay_mas=false. Hacer upsert por UUID, preservar operaciones locales pendientes y evitar duplicados al reconciliar push y pull. Una lista vacía incremental no borra registros. Evitar clasificar una descarga inicial incompleta.
- PR-12/13 sugeridas en móvil con datos sintéticos. Venta de 10000 con inicial de 2000 y dos cuotas de 4000. Un abono de 4500 deja 3500 en la segunda. Otra deuda de 500 aporta un consolidado de 4000. Verificar que contado, anulados y otra cuenta no lo alteren. Probar mora frente a cuota próxima, hoy, límite configurado, día siguiente, ausencia de configuración, pagado y cambio de día offline.
- Sin cambios en móvil, P-07, esquema, endpoints o contrato. RF-14 y RF-40/41/44/45 quedan fuera.

## Corrección y validación

El proceso horario ya excluía ventas anuladas al actualizar ventas, pero podía vencer sus cuotas y modificar actualizado_en. Se restringió el UPDATE de cuotas a ventas no anuladas de la misma cuenta. La prueba en tests/http/abonos.p05.test.ts comprueba estado y marca histórica. Simula una anulación almacenada sin habilitar operaciones nuevas.

Lint, typecheck y git diff --check correctos. Jest dirigido (clientes, ventas, abonos y cronograma) tuvo 12 aprobadas de 102. La conexión a PostgreSQL local agotó el tiempo en ambos protocolos IP. Pendiente repetir con acceso a DATABASE_TEST_URL, incluida la nueva regresión.
