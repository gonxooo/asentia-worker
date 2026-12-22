import { PROMPT } from './prompt.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const TIPOS = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_BASE64 = 14_000_000; // unos 10 MB de archivo

const responder = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
});

const esBase64 = (s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_BASE64;
const escapar = (s) => String(s || '-').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Devuelve { email } de la gestoría del usuario de la sesión, o una Response con el error.
async function autenticar(request, env) {
  const Authorization = request.headers.get('Authorization');
  if (!Authorization) return responder({ error: 'Inicia sesión' }, 401);
  const headers = { apikey: env.SUPABASE_KEY, Authorization };

  const auth = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers });
  if (auth.status >= 500) return responder({ error: 'No se puede comprobar la sesión' }, 503);
  if (!auth.ok) return responder({ error: 'Sesión no válida' }, 401);
  const { id } = await auth.json();

  const { success } = await env.LIMITE.limit({ key: id });
  if (!success) return responder({ error: 'Demasiadas peticiones' }, 429);

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/perfiles?id=eq.${id}&select=gestoria_id,gestorias(email_destino)`, { headers });
  if (!res.ok) return responder({ error: 'No se puede comprobar el perfil' }, 503);
  const [perfil] = await res.json();
  if (!perfil?.gestoria_id) return responder({ error: 'Usuario sin gestoría' }, 403);
  return { email: perfil.gestorias?.email_destino };
}

async function analizar({ mimeType, data }, env) {
  if (!TIPOS.includes(mimeType) || !esBase64(data)) return responder({ error: 'Documento no válido' }, 400);

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'pdfs-2024-09-25',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: 1000,
      messages: [{ role: 'user', content: [
        { type: mimeType === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: mimeType, data } },
        { type: 'text', text: PROMPT },
      ] }],
    }),
  });
  return responder(await response.text(), response.status);
}

async function enviar({ imageBase64, datos }, usuario, env) {
  if (!esBase64(imageBase64) || !datos) return responder({ error: 'Datos no válidos' }, 400);

  const emailResponse = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${env.RESEND_API_KEY}`,
    },
    body: JSON.stringify({
      from: 'Asentia <onboarding@resend.dev>',
      to: (usuario.email || env.ASESOR_EMAIL).split(',').map((e) => e.trim()).filter(Boolean),
      subject: `Nueva factura: ${datos.emisor || 'documento'} - ${datos.importe_total || ''}`,
      html: `
        <h2>Nueva factura recibida</h2>
        <p><strong>Emisor:</strong> ${escapar(datos.emisor)}</p>
        <p><strong>CIF:</strong> ${escapar(datos.cif_emisor)}</p>
        <p><strong>Nº Factura:</strong> ${escapar(datos.numero_factura)}</p>
        <p><strong>Total:</strong> ${escapar(datos.importe_total)}</p>
        <p><strong>Tipo:</strong> ${escapar(datos.clasificacion)}</p>
        ${datos.aviso ? `<p style="color:orange"><strong>Aviso:</strong> ${escapar(datos.aviso)}</p>` : ''}
      `,
      attachments: [{ filename: imageBase64.startsWith('JVBERi') ? 'factura.pdf' : 'factura.jpg', content: imageBase64 }],
    }),
  });
  return responder(await emailResponse.text(), emailResponse.status);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
    const { pathname } = new URL(request.url);
    if (request.method !== 'POST' || !['/', '/send'].includes(pathname)) return responder({ error: 'Ruta no encontrada' }, 404);

    try {
      const usuario = await autenticar(request, env);
      if (usuario instanceof Response) return usuario;
      const body = await request.json().catch(() => null);
      if (!body) return responder({ error: 'JSON no válido' }, 400);
      return pathname === '/send' ? await enviar(body, usuario, env) : await analizar(body, env);
    } catch (e) {
      console.error(e);
      return responder({ error: 'Error interno' }, 500);
    }
  },
};
