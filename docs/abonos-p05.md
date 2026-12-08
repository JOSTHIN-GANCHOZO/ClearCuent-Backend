# P05 — registro de abonos

`abono.crear` usa el contrato sync v1 aprobado sin agregar campos. El servidor valida y
recalcula dentro de una transacción por operación.

- RF-22 / RN 5.3.2–5.3.5: monto entero positivo, método obligatorio y referencia opcional.
- RF-23 / RN 5.3.1: aplica primero a la cuota pendiente más antigua y registra
  `abonos_cuotas`.
- RF-24 / RN 5.6.8: recalcula saldo y estados; `vencida` prevalece según la fecha local de
  la zona de la cuenta.
- RN 5.6.9: un sobrepago sincronizado se acepta con `revisar=true`; solo se distribuye el
  saldo pendiente, sin crear saldo a favor.

La foto queda fuera de esta etapa por AM-12. Las tablas ya existen y no se agrega migración.
