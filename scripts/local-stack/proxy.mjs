// Faux Supabase minimal pour essayer l'application en local, sans compte Supabase :
// /rest/v1 -> PostgREST (vraies règles d'accès de la base), /auth/v1 -> réponses simulées.
// Usage interne au développement uniquement.
import http from 'node:http';
import crypto from 'node:crypto';

const SECRET = process.env.JWT_SECRET;
const PGRST = process.env.PGRST_PORT ?? '3001';
const PORT = Number(process.env.PROXY_PORT ?? 54321);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function sign(sub, ttl = 3600 * 24) {
	const now = Math.floor(Date.now() / 1000);
	const h = b64({ alg: 'HS256', typ: 'JWT' });
	const p = b64({ sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + ttl });
	const s = crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url');
	return `${h}.${p}.${s}`;
}
const claims = (auth) => {
	try { return JSON.parse(Buffer.from((auth ?? '').split(' ')[1].split('.')[1], 'base64url')); } catch { return null; }
};
const cors = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Headers': '*',
	'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
	'Access-Control-Expose-Headers': 'Content-Range, Content-Profile'
};

http.createServer((req, res) => {
	if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
	if (req.url.startsWith('/rest/v1/')) {
		const headers = { ...req.headers };
		delete headers.host;
		// La clé « anon » n'est pas un vrai jeton : on la retire pour les visiteurs non connectés.
		if (!claims(headers.authorization)?.sub) delete headers.authorization;
		const up = http.request({ host: '127.0.0.1', port: PGRST, path: req.url.slice(8), method: req.method, headers }, (r) => {
			const h = Object.fromEntries(Object.entries(r.headers).filter(([k]) => !k.startsWith('access-control-')));
			res.writeHead(r.statusCode, { ...h, ...cors });
			r.pipe(res);
		});
		up.on('error', (e) => { res.writeHead(502, cors); res.end(String(e)); });
		return req.pipe(up);
	}
	if (req.url.startsWith('/auth/v1/user')) {
		const c = claims(req.headers.authorization);
		res.writeHead(c ? 200 : 401, { ...cors, 'Content-Type': 'application/json' });
		return res.end(JSON.stringify(c ? { id: c.sub, aud: 'authenticated', role: 'authenticated', email: 'local@test' } : { msg: 'no' }));
	}
	if (req.url.startsWith('/auth/v1/logout')) { res.writeHead(204, cors); return res.end(); }
	res.writeHead(404, { ...cors, 'Content-Type': 'application/json' });
	res.end(JSON.stringify({ message: 'Non simulé en local : ' + req.url }));
}).listen(PORT, () => console.log('proxy prêt sur', PORT));
