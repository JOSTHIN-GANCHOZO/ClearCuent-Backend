import { randomUUID } from 'node:crypto';
import { Expo, type ExpoPushMessage } from 'expo-server-sdk';
import cron from 'node-cron';
import { Op, QueryTypes } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { ConfigRecordatorio, Dispositivo, Recordatorio, Usuario } from '../models/index.js';

const expo = new Expo();
let pushEnCurso = false;

const partesEnZona = (zonaHoraria: string): { hoy: string; hora: number } => {
  const ahora = new Date();
  const partesFecha = new Intl.DateTimeFormat('en-CA', {
    timeZone: zonaHoraria,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(ahora);
  const valorFecha = (tipo: Intl.DateTimeFormatPartTypes): string =>
    partesFecha.find((p) => p.type === tipo)?.value ?? '';
  const hoy = `${valorFecha('year')}-${valorFecha('month')}-${valorFecha('day')}`;

  const partesHora = new Intl.DateTimeFormat('en-GB', {
    timeZone: zonaHoraria,
    hour: '2-digit',
    hour12: false,
  }).formatToParts(ahora);
  const hora = Number(partesHora.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  return { hoy, hora };
};

const diferenciaDias = (fechaA: string, fechaB: string): number => {
  const msA = Date.parse(`${fechaA}T00:00:00Z`);
  const msB = Date.parse(`${fechaB}T00:00:00Z`);
  return Math.round((msA - msB) / 86400000);
};

type CuotaCandidata = {
  id: string;
  fecha_vencimiento: string;
  enviados: number;
};

// RF-41 CA1-CA6 / RF-44 CA1: resumen diario push por hora local de cada cuenta.
export const procesarRecordatoriosPush = async (): Promise<void> => {
  // R-09: evita ejecuciones superpuestas y filtra en SQL cuentas con dispositivo push activo
  if (pushEnCurso) return;
  pushEnCurso = true;
  try {
    const bd = obtenerBaseDatos();
    const usuarios = await Usuario.findAll({
      attributes: ['id', 'zonaHoraria'],
      where: {
        rol: 'MERCHANT',
        [Op.and]: [
          bd.literal(
            'EXISTS (SELECT 1 FROM dispositivos d WHERE d.usuario_id = "Usuario".id AND d.revocado_en IS NULL AND d.token_expo IS NOT NULL)',
          ),
        ],
      },
    });

  for (const usuario of usuarios) {
    const dispositivo = await Dispositivo.findOne({
      where: { usuarioId: usuario.id, revocadoEn: null },
    });
    if (!dispositivo?.tokenExpo || !Expo.isExpoPushToken(dispositivo.tokenExpo)) continue;

    const { hoy, hora } = partesEnZona(usuario.zonaHoraria);
    const config = await ConfigRecordatorio.findOne({ where: { usuarioId: usuario.id } });
    const diasAntes = config?.diasAntes ?? 3;
    const avisoDia = config?.avisoDiaVencimiento ?? true;
    const frecuenciaMora = config?.frecuenciaMora ?? 3;
    const maxRecordatorios = config?.maxRecordatorios ?? 5;
    const horaConfigurada = Number((config?.horaEnvio ?? '09:00:00').slice(0, 2));

    if (hora !== horaConfigurada) continue;

    const [yaEnviadoHoy] = await obtenerBaseDatos().query<{ existe: number }>(
      `SELECT 1 AS existe FROM recordatorios
       WHERE usuario_id = :usuarioId AND canal = 'push' AND estado = 'enviado'
         AND (fecha_envio AT TIME ZONE :zona)::date = CAST(:hoy AS date)
       LIMIT 1`,
      {
        replacements: { usuarioId: usuario.id, zona: usuario.zonaHoraria, hoy },
        type: QueryTypes.SELECT,
      },
    );
    if (yaEnviadoHoy) continue;

    const candidatas = await obtenerBaseDatos().query<CuotaCandidata>(
      `SELECT q.id, q.fecha_vencimiento,
         (SELECT COUNT(*)::int FROM recordatorios r
          WHERE r.cuota_id = q.id AND r.usuario_id = q.usuario_id
            AND r.estado IN ('enviado', 'iniciado')) AS enviados
       FROM cuotas q
       JOIN ventas v ON v.id = q.venta_id AND v.usuario_id = q.usuario_id
       JOIN clientes c ON c.id = v.cliente_id AND c.usuario_id = v.usuario_id
       WHERE q.usuario_id = :usuarioId
         AND v.modalidad = 'credito'
         AND v.estado <> 'anulada'
         AND c.recordatorios_activos = true
         AND q.monto_pagado < q.monto`,
      { replacements: { usuarioId: usuario.id }, type: QueryTypes.SELECT },
    );

    const elegibles = candidatas.filter((c) => {
      if (Number(c.enviados) >= maxRecordatorios) return false;
      const diff = diferenciaDias(c.fecha_vencimiento, hoy);
      if (diff === 0) return avisoDia;
      if (diff > 0) return diff <= diasAntes;
      return Math.abs(diff) % frecuenciaMora === 0;
    });

    if (elegibles.length === 0) continue;

    const mensaje: ExpoPushMessage = {
      to: dispositivo.tokenExpo,
      sound: 'default',
      title: 'Resumen de cobros',
      body:
        elegibles.length === 1
          ? 'Tienes 1 cuota por cobrar hoy o próxima.'
          : `Tienes ${elegibles.length} cuotas por cobrar hoy o próximas.`,
    };

    try {
      await expo.sendPushNotificationsAsync([mensaje]);
      const ahora = new Date();
      await Recordatorio.bulkCreate(
        elegibles.map((c) => ({
          id: randomUUID(),
          usuarioId: usuario.id,
          cuotaId: c.id,
          fechaEnvio: ahora,
          canal: 'push' as const,
          estado: 'enviado' as const,
          creadoEn: ahora,
          actualizadoEn: ahora,
        })),
      );
    } catch {
      // Sin datos sensibles ni importes en logs (RNF-04).
      console.error('No fue posible enviar el resumen diario de recordatorios');
    }
  }
  } finally {
    pushEnCurso = false;
  }
};

const ejecutarPush = (): void => {
  void procesarRecordatoriosPush().catch(() => {
    console.error('Error en el job horario de recordatorios');
  });
};

export const iniciarRecordatoriosPush = (): void => {
  cron.schedule('7 * * * *', ejecutarPush);
};
