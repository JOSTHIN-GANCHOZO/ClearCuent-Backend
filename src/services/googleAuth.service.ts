import { createRemoteJWKSet, jwtVerify } from 'jose';

const GOOGLE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs'),
);

export type PerfilGoogleVerificado = {
  googleSub: string;
  correo: string;
  nombre: string;
};

export async function verificarIdTokenGoogle(
  idToken: string,
): Promise<PerfilGoogleVerificado> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error('google_no_configurado');
  }

  const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: clientId,
  });

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerificado = payload.email_verified === true;

  if (!sub || !email || !emailVerificado) {
    throw new Error('google_token_invalido');
  }

  const nombreBruto =
    typeof payload.name === 'string' && payload.name.trim().length >= 2
      ? payload.name.trim()
      : email.split('@')[0] || 'Comerciante';

  return {
    googleSub: sub,
    correo: email,
    nombre: nombreBruto.slice(0, 120),
  };
}
