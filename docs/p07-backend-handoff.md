# P-07 · Transferencia del backend al móvil

7 de diciembre de 2026 · Revisión técnica, pendiente de revisión A6 y validación HTTP.

**Referencia local** — `feat/rf-16-venta-contado`, commit `e32f4e5999ab55406b576a7f66eb0370cd909edf`. Coincide con la referencia local de origin para esa rama. Contiene el sincronizador compartido que corresponde a las llamadas de `mobile/src/sync/ventasSync.service.ts`. No se verificó qué versión está desplegada. El develop local e13d2c4 es anterior. RF-28 permanece independiente.

**Decisión** — Los campos disponibles bastan para los cálculos locales indicados abajo. No se identificó un bloqueo reproducido que requiera cambiar la API. El panel lee SQLite de la cuenta activa, incluso sin red. No requiere rutas de indicadores.

## Qué puede implementar el móvil

| Requisito | Disponible | Límites |
|---|---|---|
| RF-32 CA1–6 | Hoy por defecto al iniciar sesión. Ventas, cobrado por método y deuda consolidada. | Faltan gastos e inversiones (RF-28). Excluir anulados aunque todavía no se puedan enviar anulaciones. |
| RF-33 CA1–2 | Recalcular localmente hoy, semana, mes y rango personalizado con ambas fechas. | Solo para fuentes disponibles. El inicio de semana de AdminWeb no determina el de P-07. Si no hay decisión móvil, queda pendiente definirlo. |
| RF-34 CA1–3 | Agrupar cuotas con saldo y navegar a RF-22 con venta y cliente. | RF-40 bloquea anticipación configurable. Tres días es el valor inicial documental, no una preferencia descargada. RF-42 y su registro online siguen pendientes. |
| RF-35 CA1–3 | Historial cronológico y filtros por tipo y fecha para ventas y abonos. Reutilizar el comprobante de venta RF-20. | Faltan egresos y reenvío propio de abono RF-26. RF-53 pendiente para numeración definitiva. |

## Contrato efectivo v1

Fuentes del hub: DERCAS §5.5, RF-16–27, RF-32–35, RN 5.1.6, 5.3 y 5.6, AM-05, docs/diseno/contrato-sync-v1.md y esquema-sync-v1.md. Evidencia del commit: src/routes/sync.routes.ts, src/schemas/sync.schema.ts, src/services/sync.service.ts y src/jobs/actualizarVencimientos.job.ts. El contrato describe también operaciones futuras.

Ambas rutas requieren Bearer de MERCHANT y sesión activa. La cuenta procede del token. Push contrasta dispositivo, valida el lote estricto y procesa en orden, una transacción por operación. El pull filtra cada entidad por usuario y valida firma y titular del cursor. Vincular también por usuario en SQLite. Una colisión de operación ajena no devuelve la respuesta del otro comerciante.

- POST /api/v1/sync/push admite version_contrato entero 1, dispositivo_id UUID y operaciones (1–100). Cada operación lleva id_operacion y entidad_id UUID estables, creado_en ISO y datos. Tipos actuales: cliente.crear, venta.crear (contado o crédito), abono.crear. No enviar tipos pendientes, invalidan el lote.
- En resultados[], venta.crear devuelve registros con venta, items[], cuotas[], abonos[], abonos_cuotas[]. abono.crear devuelve **abono singular**, venta, cuotas[] y abonos_cuotas[]. cliente.crear devuelve cliente. Aplicar aceptada, consultar resultado_original en duplicada, conservar errores de rechazada y reintentar dependencias con el mismo UUID. Una respuesta repetida refleja el resultado original. Reconciliar después por pull.
- GET /api/v1/sync/cambios?version_contrato=1 inicia descarga sin desde. Continuar con desde=siguiente_cursor opaco y limite de 1 a 500 (500 por defecto, total entre entidades). Aplicar todas las páginas antes de confirmar cursor cuando hay_mas=false. En fallo conservar el último confirmado. Una página vacía de una entidad no borra datos ni prueba saldo cero.
- productos, egresos, recordatorios y configuracion_recordatorios se devuelven como listas vacías fijas. Mostrar pendientes donde corresponda. RF-21, RF-27 y RF-31 no tienen push habilitado. No enviar WhatsApp desde el panel offline.

## Diccionario de cambios y registros

Todas las filas incluyen id y usuario_id (UUID como texto), creado_en y actualizado_en (texto UTC ISO 8601). UUID relacionados también son texto. D es fecha civil YYYY-MM-DD, I entero JSON, M entero seguro en centavos USD, T texto, B booleano (0/1 en SQLite), ? admite null. Los campos técnicos de la cola son solo locales.

| Lista | Campos adicionales |
|---|---|
| clientes | nombre T, telefono T, direccion T?, notas T?, recordatorios_activos B |
| ventas | cliente_id UUID? (obligatorio en crédito), modalidad contado/credito, total M, fecha D, numero_cuotas I? (1–12), frecuencia semanal/quincenal/mensual o null, estado pagada/abonada/pendiente/vencida/anulada, campos comunes de comprobante |
| items → venta_items | venta_id UUID, producto_id UUID? (alta manual), concepto T, cantidad I, precio_unitario M |
| cuotas | venta_id UUID, numero I, fecha_vencimiento D, monto M, monto_pagado M, estado pendiente/parcial/pagada/vencida |
| abonos | venta_id UUID, monto M, fecha D, metodo_pago efectivo/transferencia, referencia T?, tipo contado/pago_inicial/abono, estado vigente/anulado, campos comunes de comprobante |
| abonos_cuotas | venta_id, abono_id y cuota_id UUID, monto_aplicado M |

Ventas y abonos comparten motivo_anulacion T?, revisar B, codigo_provisional T? (P- y seis dígitos), codigo_comprobante T? (seis dígitos). Conservar ceros. comprobante_definitivo pertenece al resultado de push y puede ser null. No hay campo saldo ni entidad crédito separada.

## Reglas para SQLite

1. Usar fecha de negocio en la zona del perfil. Filtrar desde y hasta inclusive. No convertir fechas civiles a medianoche UTC. Recalcular al cambiar periodo, día local, datos o sincronización.
2. Ventas = suma de ventas.total una vez por venta no anulada según ventas.fecha. Contado queda pagada sin cuotas y puede carecer de cliente. Usar unión opcional con clientes.
3. Cobrado = suma de abonos.monto vigentes de ventas no anuladas según abonos.fecha. Incluir contado, pago_inicial y abono, agrupados por metodo_pago. Los dos primeros nacen con fecha de venta. No sumar otra vez el total de venta ni multiplicar importes al unir ítems o aplicaciones.
4. Deuda actual = sumar por cada crédito no anulado, incluso anterior al periodo, max(0, total menos todos sus pagos vigentes). Contrastar con suma de monto menos monto_pagado de cuotas. El inicial ya redujo el capital del cronograma. No restarlo otra vez. Sobrepago con saldo positivo se marca revisar y solo se distribuye hasta cubrir la deuda. Con saldo ya cero el servicio rechaza otro pago. No crear saldo a favor.
5. Aplicar primero a la cuota más antigua y distribuir el excedente. Conciliar aplicaciones por usuario, abono_id y cuota_id porque el servidor genera su propio id. Una aplicación no es un cobro adicional.
6. Descartar cuotas de ventas anuladas. Si monto_pagado cubre monto, está pagada. Con saldo y fecha anterior a hoy, está vencida aun con pago parcial. En otro caso es parcial si hubo pago o pendiente si no. Hoy = vencimiento igual a hoy. Próximas = después de hoy hasta hoy + dias_antes inclusive. No hay cuota anulada.
7. Venta anulada se excluye siempre de totales. Crédito sin deuda es pagada. Con deuda prevalece vencida si alguna cuota está vencida, luego abonada si hay pagos y pendiente en otro caso. El alta puede devolver cuotas pendientes ya atrasadas. El job revisa al arrancar y cada hora. Reconciliar con servidor y actualizar la clasificación por fecha local entre ciclos (RF-24 CA6).
8. Historial: una fila por venta y otra por pago de tipo abono, con los pagos asociados de contado e inicial en la venta. Conservar anulaciones identificadas para trazabilidad. Ordenar por fecha y desempatar de forma estable. Abrir detalle por tipo e id. No exigir código definitivo para compartir un provisional.

## Integridad y límites de la revisión

El servicio bloquea filas al aplicar pagos y guarda el resultado idempotente en la transacción. La descarga ordena por actualizado_en, entidad e id con corte temporal. Hay dos escenarios que requieren prueba de integración antes de garantizar restauración completa.

- Una cuota o ítem puede preceder a su venta si esta se actualizó después. Con claves foráneas inmediatas, una página aislada podría no aplicarse. Comprobar una descarga desde cero con límite 1 tras un abono. Si falla, preparar filas dependientes hasta disponer de sus padres antes de confirmar el cursor.
- El corte usa marcas temporales, no orden de confirmación de transacciones. Una escritura concurrente que se confirme tarde con marca anterior a la última terna podría omitirse. Verificar con dos transacciones y pull intercalado. Si se reproduce, coordinar una corrección de orden de publicación antes de tocar el contrato.

Son riesgos por inspección. No se modificaron servicios ni contratos. No se certificó la persistencia móvil ni la ejecución offline.

## Ejemplo reproducible de lectura del panel

Datos sintéticos representativos, sin credenciales. El 1 de diciembre se vendieron USD 100 a crédito con USD 20 iniciales. El 7 se cobran USD 15 por transferencia. Si son los únicos movimientos, «Hoy» el día 7 muestra ventas 0, cobrado 1500 y deuda 6500 en centavos. El acumulado de ambos días muestra ventas 10000 y cobrado 3500. La aplicación de 1500 a la cuota no aumenta el cobro.

### POST /api/v1/sync/push

```json
{
  "version_contrato": 1,
  "dispositivo_id": "00000000-0000-4000-8000-000000000008",
  "operaciones": [
    {
      "id_operacion": "00000000-0000-4000-8000-000000000007",
      "tipo": "abono.crear",
      "entidad_id": "00000000-0000-4000-8000-000000000003",
      "creado_en": "2026-12-07T16:00:00.000Z",
      "datos": {
        "venta_id": "00000000-0000-4000-8000-000000000002",
        "monto": 1500,
        "fecha": "2026-12-07",
        "metodo_pago": "transferencia"
      }
    }
  ]
}
```

### Respuesta 200

```json
{
  "resultados": [
    {
      "id_operacion": "00000000-0000-4000-8000-000000000007",
      "resultado": "aceptada",
      "resultado_original": null,
      "codigo": null,
      "motivo": null,
      "comprobante_definitivo": null,
      "revisar": false,
      "registros": {
        "abono": {
          "id": "00000000-0000-4000-8000-000000000003",
          "usuario_id": "00000000-0000-4000-8000-000000000001",
          "creado_en": "2026-12-07T16:00:00.000Z",
          "actualizado_en": "2026-12-07T16:00:00.000Z",
          "venta_id": "00000000-0000-4000-8000-000000000002",
          "monto": 1500,
          "fecha": "2026-12-07",
          "metodo_pago": "transferencia",
          "motivo_anulacion": null,
          "revisar": false,
          "codigo_provisional": null,
          "codigo_comprobante": null,
          "referencia": null,
          "tipo": "abono",
          "estado": "vigente"
        },
        "venta": {
          "id": "00000000-0000-4000-8000-000000000002",
          "usuario_id": "00000000-0000-4000-8000-000000000001",
          "creado_en": "2026-12-01T16:00:00.000Z",
          "actualizado_en": "2026-12-07T16:00:00.000Z",
          "motivo_anulacion": null,
          "revisar": false,
          "codigo_provisional": null,
          "codigo_comprobante": null,
          "cliente_id": "00000000-0000-4000-8000-000000000004",
          "modalidad": "credito",
          "total": 10000,
          "fecha": "2026-12-01",
          "numero_cuotas": 1,
          "frecuencia": "mensual",
          "estado": "abonada"
        },
        "cuotas": [
          {
            "id": "00000000-0000-4000-8000-000000000005",
            "usuario_id": "00000000-0000-4000-8000-000000000001",
            "creado_en": "2026-12-01T16:00:00.000Z",
            "actualizado_en": "2026-12-07T16:00:00.000Z",
            "venta_id": "00000000-0000-4000-8000-000000000002",
            "numero": 1,
            "fecha_vencimiento": "2027-01-01",
            "monto": 8000,
            "monto_pagado": 1500,
            "estado": "parcial"
          }
        ],
        "abonos_cuotas": [
          {
            "id": "00000000-0000-4000-8000-000000000006",
            "usuario_id": "00000000-0000-4000-8000-000000000001",
            "creado_en": "2026-12-07T16:00:00.000Z",
            "actualizado_en": "2026-12-07T16:00:00.000Z",
            "venta_id": "00000000-0000-4000-8000-000000000002",
            "abono_id": "00000000-0000-4000-8000-000000000003",
            "cuota_id": "00000000-0000-4000-8000-000000000005",
            "monto_aplicado": 1500
          }
        ]
      },
      "diferencias": []
    }
  ]
}
```

### GET /api/v1/sync/cambios?version_contrato=1&limite=500

Descarga inicial del ejemplo. El cursor es ilustrativo. El cliente debe guardar literalmente el recibido.

```json
{
  "version_contrato": 1,
  "cambios": {
    "clientes": [
      {
        "id": "00000000-0000-4000-8000-000000000004",
        "usuario_id": "00000000-0000-4000-8000-000000000001",
        "creado_en": "2026-12-01T16:00:00.000Z",
        "actualizado_en": "2026-12-01T16:00:00.000Z",
        "nombre": "Cliente de ejemplo",
        "telefono": "+00000000000",
        "direccion": null,
        "notas": null,
        "recordatorios_activos": true
      }
    ],
    "productos": [],
    "ventas": [
      {
        "id": "00000000-0000-4000-8000-000000000002",
        "usuario_id": "00000000-0000-4000-8000-000000000001",
        "creado_en": "2026-12-01T16:00:00.000Z",
        "actualizado_en": "2026-12-07T16:00:00.000Z",
        "motivo_anulacion": null,
        "revisar": false,
        "codigo_provisional": null,
        "codigo_comprobante": null,
        "cliente_id": "00000000-0000-4000-8000-000000000004",
        "modalidad": "credito",
        "total": 10000,
        "fecha": "2026-12-01",
        "numero_cuotas": 1,
        "frecuencia": "mensual",
        "estado": "abonada"
      }
    ],
    "items": [
      {
        "id": "00000000-0000-4000-8000-000000000010",
        "usuario_id": "00000000-0000-4000-8000-000000000001",
        "creado_en": "2026-12-01T16:00:00.000Z",
        "actualizado_en": "2026-12-01T16:00:00.000Z",
        "venta_id": "00000000-0000-4000-8000-000000000002",
        "producto_id": null,
        "concepto": "Artículo",
        "cantidad": 1,
        "precio_unitario": 10000
      }
    ],
    "cuotas": [
      {
        "id": "00000000-0000-4000-8000-000000000005",
        "usuario_id": "00000000-0000-4000-8000-000000000001",
        "creado_en": "2026-12-01T16:00:00.000Z",
        "actualizado_en": "2026-12-07T16:00:00.000Z",
        "venta_id": "00000000-0000-4000-8000-000000000002",
        "numero": 1,
        "fecha_vencimiento": "2027-01-01",
        "monto": 8000,
        "monto_pagado": 1500,
        "estado": "parcial"
      }
    ],
    "abonos": [
      {
        "id": "00000000-0000-4000-8000-000000000011",
        "usuario_id": "00000000-0000-4000-8000-000000000001",
        "creado_en": "2026-12-01T16:00:00.000Z",
        "actualizado_en": "2026-12-01T16:00:00.000Z",
        "venta_id": "00000000-0000-4000-8000-000000000002",
        "monto": 2000,
        "fecha": "2026-12-01",
        "metodo_pago": "efectivo",
        "motivo_anulacion": null,
        "revisar": false,
        "codigo_provisional": null,
        "codigo_comprobante": null,
        "referencia": null,
        "tipo": "pago_inicial",
        "estado": "vigente"
      },
      {
        "id": "00000000-0000-4000-8000-000000000003",
        "usuario_id": "00000000-0000-4000-8000-000000000001",
        "creado_en": "2026-12-07T16:00:00.000Z",
        "actualizado_en": "2026-12-07T16:00:00.000Z",
        "venta_id": "00000000-0000-4000-8000-000000000002",
        "monto": 1500,
        "fecha": "2026-12-07",
        "metodo_pago": "transferencia",
        "motivo_anulacion": null,
        "revisar": false,
        "codigo_provisional": null,
        "codigo_comprobante": null,
        "referencia": null,
        "tipo": "abono",
        "estado": "vigente"
      }
    ],
    "abonos_cuotas": [
      {
        "id": "00000000-0000-4000-8000-000000000006",
        "usuario_id": "00000000-0000-4000-8000-000000000001",
        "creado_en": "2026-12-07T16:00:00.000Z",
        "actualizado_en": "2026-12-07T16:00:00.000Z",
        "venta_id": "00000000-0000-4000-8000-000000000002",
        "abono_id": "00000000-0000-4000-8000-000000000003",
        "cuota_id": "00000000-0000-4000-8000-000000000005",
        "monto_aplicado": 1500
      }
    ],
    "egresos": [],
    "recordatorios": [],
    "configuracion_recordatorios": []
  },
  "siguiente_cursor": "cursor-opaco-de-ejemplo",
  "hay_mas": false
}
```

## Evidencia del 07/12/2026

- npm run lint y npm run typecheck finalizaron con código 0.
- npm test -- --runInBand ventas abonos clientes cronogramaCuotas seleccionó cinco suites. El transformador SWC falló antes de ejecutar pruebas por permisos de caché nativa.
- Segunda ejecución con Jest y el compilador TypeScript instalado como transformador temporal externo. Se normalizó solo en el proceso de prueba el nombre de DATABASE_TEST_URL que tenía una marca BOM inicial. Sin cambios de configuración persistentes.
- 12/12 de cronograma aprobadas. Jest marcó 89 fallos en las cuatro suites HTTP de contado, crédito, abonos y clientes por falta de conexión a PostgreSQL de pruebas local (timeout IPv4 e IPv6). Total 101, una de cinco suites aprobada. No son resultados funcionales concluyentes de HTTP.
- Repetir el comando con SWC operativo y DATABASE_TEST_URL accesible en una base de prueba migrada. Quedan por verificar en ejecución el aislamiento, la idempotencia y la descarga paginada. No se ejecutó la suite móvil.

Única entrega del repositorio: docs/p07-backend-handoff.md. Sin cambios de código, esquema, contrato o ramas.
