import { Router } from 'express';

import {
  cerrarSesion,
  confirmarRecuperacion,
  confirmarVerificacion,
  editarPerfil,
  eliminarCuenta,
  login,
  loginGoogle,
  reautenticarPerfil,
  renovar,
  restablecerContrasena,
  registro,
  solicitarVerificacion,
  solicitarRecuperacion,
} from '../controllers/auth.controller.js';
import { actualizarTokenPush } from '../controllers/configRecordatorios.controller.js';
import {
  autenticarTokenAcceso,
  autenticarTokenAccesoLogout,
  exigirRol,
  exigirSesionAccesoActiva,
} from '../middleware/auth.middleware.js';
import {
  crearLimiteAuth,
  crearLimiteConfirmacionRecuperacionCorreo,
  crearLimiteLogin,
  crearLimiteRegistro,
  crearLimiteRestablecimientoComprobante,
  crearLimiteRestablecimientoIp,
  crearLimiteSolicitudRecuperacion,
  crearLimiteVerificacionCorreo,
  crearLimiteVerificacionCorreoHora,
} from '../middleware/rateLimit.middleware.js';

export const crearAuthRouter = (): Router => {
  const router = Router();
  router.use(crearLimiteAuth());
  // AM-48/RF-01 CA6: primero se verifica el correo; no se crea usuario en estos pasos.
  router.post(
    '/registro/verificacion/solicitar',
    crearLimiteVerificacionCorreo(),
    crearLimiteVerificacionCorreoHora(),
    crearLimiteRegistro(),
    solicitarVerificacion,
  );
  router.post('/registro/verificacion/confirmar', confirmarVerificacion);
  // RF-01: registro público con límite específico de 5 solicitudes por hora y IP.
  router.post('/registro', crearLimiteRegistro(), registro);
  router.post('/login', crearLimiteLogin(), login);
  router.post('/google', crearLimiteLogin(), loginGoogle);
  // RF-03 CA1-CA4/RNF-04: recuperación pública con límites opacos por correo e IP.
  router.post('/recuperacion/solicitar', crearLimiteSolicitudRecuperacion(), solicitarRecuperacion);
  router.post(
    '/recuperacion/confirmar',
    crearLimiteRestablecimientoIp(),
    crearLimiteConfirmacionRecuperacionCorreo(),
    confirmarRecuperacion,
  );
  router.post(
    '/recuperacion/restablecer',
    crearLimiteRestablecimientoIp(),
    crearLimiteRestablecimientoComprobante(),
    restablecerContrasena,
  );
  // Enmienda A3/RF-04: reautenticación no destructiva, solo para una sesión MERCHANT vigente.
  router.post(
    '/reauth-perfil',
    crearLimiteLogin(),
    autenticarTokenAcceso,
    exigirRol('MERCHANT'),
    exigirSesionAccesoActiva,
    reautenticarPerfil,
  );
  // RF-04 CA1: logout idempotente; es la única ruta que admite access expirado válido.
  router.post('/logout', autenticarTokenAccesoLogout, exigirRol('MERCHANT'), cerrarSesion);
  // RF-02 CA4: la ruta hereda el límite /auth de 30 solicitudes cada 15 minutos.
  router.post('/renovar', renovar);
  // RF-07 CA1: registro/actualización del token Expo Push del dispositivo activo.
  router.put(
    '/dispositivo/token-push',
    autenticarTokenAcceso,
    exigirRol('MERCHANT'),
    exigirSesionAccesoActiva,
    actualizarTokenPush,
  );
  // Editar perfil (nombre, negocio, zona horaria) y eliminar cuenta (RF-55).
  router.patch(
    '/perfil',
    autenticarTokenAcceso,
    exigirRol('MERCHANT'),
    exigirSesionAccesoActiva,
    editarPerfil,
  );
  router.delete(
    '/cuenta',
    autenticarTokenAcceso,
    exigirRol('MERCHANT'),
    exigirSesionAccesoActiva,
    eliminarCuenta,
  );
  return router;
};
