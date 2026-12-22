# Asentia Worker

Cloudflare Worker que hace de backend de [Asentia](../asentia-app): recibe la imagen de la factura, la valida con la API de Anthropic (Claude) y envía el resultado por email con Resend. Las claves de API se guardan como *secrets* del worker, nunca en el cliente.

## Seguridad
Las dos rutas exigen el token de sesión de Supabase (`Authorization: Bearer ...`) de un usuario vinculado a una gestoría:
- `POST /` con `{ mimeType, data }`: analiza el documento. El modelo y las instrucciones están fijados en el worker.
- `POST /send` con `{ imageBase64, datos }`: envía la factura al email de la gestoría del usuario (o a `ASESOR_EMAIL` si no tiene).

El worker y la app cambian juntos: despliega los dos a la vez.

## Desarrollo
```bash
npm install
npx wrangler dev        # local en http://localhost:8787
npm test                # tests con Vitest
npx wrangler deploy     # despliegue
```

## Variables / secrets
Crea un archivo `.dev.vars` (no se sube al repositorio) para desarrollo local:
```
ANTHROPIC_API_KEY=...
RESEND_API_KEY=...
ASESOR_EMAIL=...
```
En producción: `echo VALOR | npx wrangler secret put NOMBRE`.
