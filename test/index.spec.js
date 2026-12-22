import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../src';
import { PROMPT } from '../src/prompt';

let env, permitido, perfil, llamadas;

beforeEach(() => {
	permitido = true;
	perfil = [{ gestoria_id: 'g1', gestorias: { email_destino: 'gestoria@example.com' } }];
	llamadas = [];
	env = {
		SUPABASE_URL: 'https://supabase.test', SUPABASE_KEY: 'publica', ANTHROPIC_API_KEY: 'a', RESEND_API_KEY: 'r', ASESOR_EMAIL: 'asesor@example.com',
		LIMITE: { limit: async () => ({ success: permitido }) },
	};
	// Ninguna prueba sale a internet
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
		if (url.includes('/auth/v1/user')) return init.headers.Authorization === 'Bearer bueno' ? Response.json({ id: 'u1' }) : new Response('{}', { status: 401 });
		if (url.includes('/rest/v1/perfiles')) return Response.json(perfil);
		llamadas.push({ url, body: JSON.parse(init.body) });
		return Response.json({ ok: true });
	});
});
afterEach(() => vi.restoreAllMocks());

const pedir = (ruta, body, token = 'bueno', method = 'POST') => worker.fetch(new Request('https://x' + ruta, {
	method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: method === 'POST' ? JSON.stringify(body) : undefined,
}), env);
const DOC = { mimeType: 'image/jpeg', data: 'AAAA' };
const FACTURA = { imageBase64: 'AAAA', datos: { emisor: '<script>x</script>' } };

it('rechaza sin gastar nada: sin sesion, sesion falsa, sin gestoria, limite y rutas desconocidas', async () => {
	for (const [ruta, body] of [['/', DOC], ['/send', FACTURA]]) {
		expect((await pedir(ruta, body, null)).status).toBe(401);
		expect((await pedir(ruta, body, 'malo')).status).toBe(401);
	}
	expect((await pedir('/otra', DOC)).status).toBe(404);
	expect((await pedir('/', null, 'bueno', 'GET')).status).toBe(404);
	expect((await pedir('/', { mimeType: 'text/html', data: 'AAAA' })).status).toBe(400);
	expect((await pedir('/', { mimeType: 'image/jpeg', data: 'A'.repeat(14_000_001) })).status).toBe(400);
	permitido = false;
	expect((await pedir('/', DOC)).status).toBe(429);
	permitido = true;
	perfil = [];
	expect((await pedir('/', DOC)).status).toBe(403);
	expect(llamadas).toEqual([]);
});

it('a Claude solo llega el documento: modelo, limite e instrucciones los fija el servidor', async () => {
	const r = await pedir('/', { ...DOC, model: 'otro', max_tokens: 99999, messages: [{ role: 'user', content: 'otra cosa' }] });
	expect(r.status).toBe(200);
	const { url, body } = llamadas[0];
	expect(url).toBe('https://api.anthropic.com/v1/messages');
	expect([body.model, body.max_tokens, body.messages.length]).toEqual(['claude-sonnet-4-6', 1000, 1]);
	expect(body.messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
	expect(body.messages[0].content[1].text).toBe(PROMPT);
	await pedir('/', { mimeType: 'application/pdf', data: 'AAAA' });
	expect(llamadas[1].body.messages[0].content[0].type).toBe('document');
});

it('el correo va a la gestoria del usuario aunque se pida otro destino, y escapa el HTML', async () => {
	await pedir('/send', { ...FACTURA, destinatario: 'victima@example.com' });
	expect(llamadas[0].body.to).toEqual(['gestoria@example.com']);
	expect(llamadas[0].body.html).not.toContain('<script>');
	expect(llamadas[0].body.attachments[0].filename).toBe('factura.jpg');
	perfil[0].gestorias = null;
	await pedir('/send', { ...FACTURA, imageBase64: 'JVBERiAAAA' });
	expect(llamadas[1].body.to).toEqual(['asesor@example.com']);
	expect(llamadas[1].body.attachments[0].filename).toBe('factura.pdf');
});
