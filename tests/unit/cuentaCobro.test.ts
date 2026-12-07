import { crearSchema, editarSchema } from '../../src/schemas/cuentaCobro.schema.js';

const datos = { banco: ' Banco ', tipo_cuenta: 'Ahorros', numero_cuenta: '001', titular: 'A' };

test('RF-06 conserva ceros y recorta espacios', () => {
  expect(crearSchema.parse(datos)).toEqual({ ...datos, banco: 'Banco' });
});

test.each(Object.keys(datos))('RF-06 exige %s en alta', (campo) => {
  expect(crearSchema.safeParse({ ...datos, [campo]: undefined }).success).toBe(false);
});

test.each([{}, { titular: ' ' }, { usuario_id: 'otro' }, { posicion: 2 }, { numero_cuenta: 1 }])(
  'RF-06 rechaza edición inválida %j',
  (cambio) => {
    expect(editarSchema.safeParse(cambio).success).toBe(false);
  },
);

test('RF-06 permite edición parcial', () => {
  expect(editarSchema.parse({ titular: ' B ' })).toEqual({ titular: 'B' });
});
