import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { Dispositivo, Sesion, Usuario } from '../../src/models/index.js';
import { crearTokenAcceso } from '../../src/services/tokens.service.js';
const usuariosCreados: string[] = [];
type Identidad = { usuarioId: string; dispositivoId: string; token: string };
async function crearIdentidad(rol: 'MERCHANT' | 'ADMIN' = 'MERCHANT'): Promise<Identidad> {
  const usuarioId = randomUUID();
  const dispositivoId = randomUUID();
  const sesionId = randomUUID();
  const ahora = new Date();
  await Usuario.create({
    id: usuarioId,
    nombre: 'Persona sintética',
    negocio: 'Negocio sintético',
    correo: `rf06-${usuarioId}@example.com`,
    hashContrasena: 'hash-sintetico-no-real',
    rol,
    politicaAceptadaEn: ahora,
    terminosAceptadosEn: ahora,
    mayoriaEdadDeclaradaEn: ahora,
  });
  usuariosCreados.push(usuarioId);
  await Dispositivo.create({ id: dispositivoId, usuarioId });
  await Sesion.create({
    id: sesionId,
    usuarioId,
    dispositivoId,
    hashTokenRenovacion: randomUUID(),
    expiraEn: new Date(ahora.getTime() + 60 * 60 * 1000),
  });
  const acceso = await crearTokenAcceso({
    usuarioId,
    rol,
    sesionId,
    dispositivoId,
    ahora,
  });
  return { usuarioId, dispositivoId, token: acceso.tokenAcceso };
}

const ruta = '/api/v1/cuentas-cobro',
  datos = { banco: 'Banco', tipo_cuenta: 'Ahorros', numero_cuenta: '0012', titular: 'Ejemplo' };
const api = request(crearApp());
type Cuenta = typeof datos & { id: string; posicion: number };
const leerCuenta = (body: unknown) => (body as { cuenta: Cuenta }).cuenta;
const leerLista = (body: unknown) => (body as { cuentas: Cuenta[] }).cuentas;
let usuario: Identidad;
const auth = () => ({ Authorization: 'Bearer ' + usuario.token });
const crear = () => api.post(ruta).set(auth()).send(datos);
const listar = () => api.get(ruta).set(auth());
beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_ACCESS_SECRET = 'A'.repeat(32);
  process.env.JWT_REFRESH_SECRET = 'B'.repeat(32);
  await obtenerBaseDatos().authenticate();
});
beforeEach(async () => {
  usuario = await crearIdentidad();
});
afterAll(async () => {
  if (usuariosCreados.length) await Usuario.destroy({ where: { id: usuariosCreados } });
  await obtenerBaseDatos().close();
});
test('RF-06 CA1/3: alta, edición parcial, eliminación y lista vacía', async () => {
  const cuenta = leerCuenta((await crear().expect(201)).body);
  expect(cuenta.id).toEqual(expect.any(String));
  expect(cuenta).toEqual({ ...datos, posicion: 1, id: cuenta.id });
  const url = ruta + '/' + cuenta.id;
  await api
    .patch(url)
    .set(auth())
    .send({ titular: ' Nueva ' })
    .expect(200, { cuenta: { ...cuenta, titular: 'Nueva' } });
  await api.delete(url).set(auth()).expect(204);
  await listar().expect(200, { cuentas: [] });
});
test('RF-06 CA3: cinco, sexta, reutilización y orden', async () => {
  for (let i = 0; i < 5; i++) await crear().expect(201);
  await crear().expect(409);
  const segunda = leerLista((await listar()).body)[1]!;
  await api
    .delete(ruta + '/' + segunda.id)
    .set(auth())
    .expect(204);
  expect(leerCuenta((await crear()).body).posicion).toBe(2);
  expect(leerLista((await listar()).body).map((c) => c.posicion)).toEqual([1, 2, 3, 4, 5]);
});
test('RF-06 CA3: seis altas concurrentes', async () => {
  const respuestas = await Promise.all(Array.from({ length: 6 }, crear));
  expect(respuestas.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 409]);
  expect(leerLista((await listar()).body)).toHaveLength(5);
});
test('RF-06: aislamiento y propietario inyectado', async () => {
  const url = ruta + '/' + leerCuenta((await crear()).body).id;
  usuario = await crearIdentidad();
  await listar().expect(200, { cuentas: [] });
  await api.patch(url).set(auth()).send({ banco: 'Otro' }).expect(404);
  await api.delete(url).set(auth()).expect(404);
  await api.patch(url).set(auth()).send({ usuario_id: usuario.usuarioId }).expect(400);
  await api.patch(url).set(auth()).send({}).expect(400);
});
test('RF-06: datos inválidos', async () => {
  for (const cambios of [
    { banco: ' ' },
    { tipo_cuenta: '' },
    { numero_cuenta: 12 },
    { titular: 'a'.repeat(161) },
    { usuario_id: randomUUID() },
    { posicion: 1 },
  ])
    await api
      .post(ruta)
      .set(auth())
      .send({ ...datos, ...cambios })
      .expect(400);
});
test('RF-06: sin token, rol incorrecto y sesión revocada', async () => {
  await api.get(ruta).expect(401);
  await Sesion.update({ revocadaEn: new Date() }, { where: { usuarioId: usuario.usuarioId } });
  await listar().expect(401);
  usuario = await crearIdentidad('ADMIN');
  await crear().expect(403);
});
