# P04: venta a crédito y cronograma (RF-15, RF-17 y RF-18)

`src/utils/cronogramaCuotas.ts` calcula cuotas reutilizables en centavos, sin HTTP ni persistencia. Aplica RF-18 CA1-CA5 y RN 5.2.2-5.2.5: entre 1 y 12 cuotas; frecuencia semanal (+7), quincenal (+15) o mensual desde la fecha inicial con ajuste al último día disponible; sin ajuste por domingos/feriados. La fecha es `YYYY-MM-DD` de negocio, sin conversiones de zona horaria o DST. El pago inicial opcional se descuenta antes de repartir; la última cuota absorbe el residuo.

`POST /api/v1/sync/push` admite la operación aprobada `venta.crear`. El servicio valida el cliente de la cuenta, recalcula total y cronograma, y guarda venta, ítems manuales, cuotas, pago inicial y resultado idempotente en una transacción. `GET /api/v1/sync/cambios` incluye clientes, ventas, ítems, cuotas, abonos y aplicaciones en un cursor comercial global.

El servidor conserva sus valores recalculados y devuelve `diferencias` cuando total, fechas o montos locales no coinciden. Un pago inicial cero se omite; uno igual al total se rechaza indicando venta al contado y uno mayor se rechaza como inválido. RF-16, catálogo, comprobantes, abonos posteriores y recordatorios quedan fuera de P04-T01.

Validación local de la entrega: suite backend completa con 10 suites y 205 pruebas; prueba dirigida P04 con 2 suites y 27 pruebas. La validación nativa/integrada y la revisión independiente A6 final permanecen pendientes.
