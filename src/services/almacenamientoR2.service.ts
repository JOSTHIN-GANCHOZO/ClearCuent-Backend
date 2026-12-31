import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

import { esProduccion } from '../config/entorno.js';
import { registrarEventoAuditoriaSeguro } from './auditoria.service.js';

export type MimeImagenProducto = 'image/jpeg' | 'image/png' | 'image/webp';

const EXTENSION_POR_MIME: Record<MimeImagenProducto, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

type ConfigR2 = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicUrl: string;
};

const leerConfigR2 = (): ConfigR2 | null => {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  const publicUrl = process.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, '');
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicUrl) {
    return null;
  }
  return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl };
};

const crearClienteR2 = (config: ConfigR2): S3Client =>
  new S3Client({
    region: 'auto',
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });

export class ErrorR2 extends Error {
  constructor(public readonly codigo: 'r2_no_configurado' | 'r2_error') {
    super(codigo);
  }
}

export const obtenerDirectorioUploadsLocal = (): string =>
  path.resolve(process.cwd(), 'uploads');

export const usaAlmacenamientoLocalDesarrollo = (): boolean =>
  !esProduccion() && leerConfigR2() === null;

const subirObjetoR2 = async (
  carpeta: 'productos' | 'comprobantes',
  usuarioId: string,
  entidadId: string,
  mimeType: MimeImagenProducto,
  contenido: Buffer,
  esPrivado: boolean,
): Promise<{ clave: string; url: string }> => {
  const config = leerConfigR2();
  const ext = EXTENSION_POR_MIME[mimeType];
  const clave = `${carpeta}/${usuarioId}/${entidadId}-${randomUUID()}.${ext}`;
  const urlPrivada = `/api/v1/abonos/${entidadId}/comprobante-imagen`;

  if (!config) {
    if (esProduccion()) {
      throw new ErrorR2('r2_no_configurado');
    }
    const baseUploads = obtenerDirectorioUploadsLocal();
    const destino = path.resolve(baseUploads, clave);
    if (!destino.startsWith(baseUploads + path.sep)) {
      throw new ErrorR2('r2_error');
    }
    await mkdir(path.dirname(destino), { recursive: true });
    await writeFile(destino, contenido);
    return {
      clave,
      url: esPrivado ? urlPrivada : `/api/v1/uploads/${clave}`,
    };
  }

  const cliente = crearClienteR2(config);
  const bucketDestino = esPrivado
    ? process.env.R2_PRIVATE_BUCKET?.trim() || config.bucket
    : config.bucket;

  try {
    await cliente.send(
      new PutObjectCommand({
        Bucket: bucketDestino,
        Key: clave,
        Body: contenido,
        ContentType: mimeType,
        // FASE 1: catalogo publico es inmutable; comprobantes financieros nunca usan cache publica
        CacheControl: esPrivado ? 'private, no-store' : 'public, max-age=31536000, immutable',
      }),
    );
  } catch {
    throw new ErrorR2('r2_error');
  }

  return {
    clave,
    url: esPrivado ? urlPrivada : `${config.publicUrl}/${clave}`,
  };
};

export const subirImagenProductoR2 = (
  usuarioId: string,
  productoId: string,
  mimeType: MimeImagenProducto,
  contenido: Buffer,
): Promise<{ clave: string; url: string }> =>
  subirObjetoR2('productos', usuarioId, productoId, mimeType, contenido, false);

export const subirComprobanteAbonoR2 = (
  usuarioId: string,
  abonoId: string,
  mimeType: MimeImagenProducto,
  contenido: Buffer,
): Promise<{ clave: string; url: string }> =>
  subirObjetoR2('comprobantes', usuarioId, abonoId, mimeType, contenido, true);

export const leerComprobanteAbonoR2 = async (
  clave: string,
): Promise<{ contenido: Buffer; mimeType: MimeImagenProducto } | null> => {
  const ext = path.extname(clave).toLowerCase();
  const mimeType: MimeImagenProducto =
    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const config = leerConfigR2();

  if (!config) {
    if (esProduccion()) {
      throw new ErrorR2('r2_no_configurado');
    }
    const baseUploads = obtenerDirectorioUploadsLocal();
    const destino = path.resolve(baseUploads, clave);
    if (!destino.startsWith(baseUploads + path.sep)) {
      return null;
    }
    const { readFile } = await import('node:fs/promises');
    const contenido = await readFile(destino).catch(() => null);
    return contenido ? { contenido, mimeType } : null;
  }

  const cliente = crearClienteR2(config);
  const bucketOrigen = process.env.R2_PRIVATE_BUCKET?.trim() || config.bucket;
  try {
    const resp = await cliente.send(
      new GetObjectCommand({
        Bucket: bucketOrigen,
        Key: clave,
      }),
    );
    if (!resp.Body) return null;
    const bytes = await resp.Body.transformToByteArray();
    return {
      contenido: Buffer.from(bytes),
      mimeType: (resp.ContentType as MimeImagenProducto | undefined) ?? mimeType,
    };
  } catch {
    return null;
  }
};

export const eliminarObjetoR2 = async (
  clave: string | null | undefined,
  maxReintentos = 3,
): Promise<boolean> => {
  if (!clave) return true;
  const config = leerConfigR2();
  if (!config) {
    if (!esProduccion()) {
      const baseUploads = obtenerDirectorioUploadsLocal();
      const destino = path.resolve(baseUploads, clave);
      if (destino.startsWith(baseUploads + path.sep)) {
        await unlink(destino).catch(() => undefined);
      }
    }
    return true;
  }
  const cliente = crearClienteR2(config);
  for (let intento = 1; intento <= maxReintentos; intento++) {
    try {
      await cliente.send(
        new DeleteObjectCommand({
          Bucket: config.bucket,
          Key: clave,
        }),
      );
      return true;
    } catch {
      if (intento < maxReintentos) {
        await new Promise((r) => setTimeout(r, 150 * intento));
      }
    }
  }
  console.warn('[r2] No se pudo eliminar objeto tras reintentos');
  return false;
};

export const eliminarObjetosR2ConReintento = async (
  claves: string[],
): Promise<{ eliminadas: number; fallidas: number }> => {
  let eliminadas = 0;
  let fallidas = 0;
  for (const clave of claves) {
    const ok = await eliminarObjetoR2(clave);
    if (ok) eliminadas += 1;
    else fallidas += 1;
  }
  if (fallidas > 0) {
    await registrarEventoAuditoriaSeguro({
      actorId: null,
      actorRol: 'SISTEMA',
      accion: 'r2.eliminacion.fallida',
      entidad: 'almacenamiento_r2',
      resultado: 'fallo',
      motivo: 'reintentos_agotados',
      metadatos: { eliminadas, fallidas },
    });
  }
  return { eliminadas, fallidas };
};
