/**
 * Lê e-mails NÃO LIDOS da caixa de registro (IMAP) e envia cada um para POST /crm/inbound-email.
 * Sucesso (201/200) -> marca como lido e move para DONE_FOLDER. Falha -> continua não lido e é tentado de novo.
 * O CRM deduplica por Message-ID, então reenvios são seguros.
 *
 *   npm install && cp .env.example .env && node --env-file=.env poller.mjs          (contínuo)
 *   node --env-file=.env poller.mjs --once                                          (uma vez; para cron/GitHub Actions)
 */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

const env = (k, d) => process.env[k] ?? d;
const cfg = {
  host: env('IMAP_HOST'), port: Number(env('IMAP_PORT', '993')), user: env('IMAP_USER'), pass: env('IMAP_PASS'),
  url: env('INBOUND_URL'), secret: env('INBOUND_SECRET'), anon: env('SUPABASE_ANON_KEY', ''),
  done: env('DONE_FOLDER', 'CRM-Processados'), every: Number(env('POLL_SECONDS', '120')) * 1000,
};
for (const k of ['host', 'user', 'pass', 'url', 'secret']) if (!cfg[k]) { console.error(`Falta configurar ${k.toUpperCase()}`); process.exit(1); }
const once = process.argv.includes('--once');
const MAX_FILE = 25 * 1024 * 1024;

const list = (v) => (v ? (Array.isArray(v) ? v : [v]).flatMap((x) => (x.value || []).map((a) => a.address).filter(Boolean)) : []);
const headerAddrs = (parsed, name) => {
  const v = parsed.headers.get(name);
  return (Array.isArray(v) ? v : v ? [v] : []).map((x) => (typeof x === 'string' ? x : x?.text || '')).flatMap((s) => s.match(/[^\s<>,;]+@[^\s<>,;]+/g) || []);
};

async function toPayload(parsed) {
  return {
    messageId: parsed.messageId || `${parsed.date?.toISOString() || ''}|${parsed.from?.text || ''}|${parsed.subject || ''}`,
    inReplyTo: parsed.inReplyTo || '',
    from: parsed.from?.value?.[0]?.address || '',
    fromName: parsed.from?.value?.[0]?.name || '',
    to: list(parsed.to), cc: list(parsed.cc),
    // destinatário do ENVELOPE: é aqui que aparece registro+msc-26107@... quando o endereço entra em CCO
    deliveredTo: [...headerAddrs(parsed, 'delivered-to'), ...headerAddrs(parsed, 'x-original-to'), ...headerAddrs(parsed, 'envelope-to'), ...headerAddrs(parsed, 'x-envelope-to')],
    subject: parsed.subject || '',
    date: parsed.date?.toISOString() || new Date().toISOString(),
    text: parsed.text || (parsed.html ? String(parsed.html).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ') : ''),
    authResults: String(parsed.headers.get('authentication-results') || ''),
    attachments: (parsed.attachments || [])
      .filter((a) => a.contentDisposition !== 'inline' && !a.related && a.size <= MAX_FILE)
      .map((a) => ({ filename: a.filename || 'anexo', contentType: a.contentType, contentBase64: a.content.toString('base64') })),
  };
}

async function send(payload) {
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-inbound-secret': cfg.secret, ...(cfg.anon ? { Authorization: `Bearer ${cfg.anon}` } : {}) },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) throw new Error(`HTTP ${res.status} ${body.error || ''}`);
  return body.data;
}

async function runOnce() {
  const client = new ImapFlow({ host: cfg.host, port: cfg.port, secure: cfg.port === 993, auth: { user: cfg.user, pass: cfg.pass }, logger: false });
  await client.connect();
  let ok = 0, fail = 0;
  try {
    const boxes = await client.list();
    if (!boxes.some((b) => b.path === cfg.done)) await client.mailboxCreate(cfg.done).catch(() => {});
    const lock = await client.getMailboxLock('INBOX');
    try {
      const uids = await client.search({ seen: false }, { uid: true });
      for (const uid of uids || []) {
        try {
          const msg = await client.fetchOne(uid, { source: true }, { uid: true });
          const parsed = await simpleParser(msg.source);
          const r = await send(await toPayload(parsed));
          console.log(new Date().toISOString(), 'OK', parsed.subject, '->', r.status, r.reason || '');
          await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
          await client.messageMove(uid, cfg.done, { uid: true }).catch(() => {});
          ok++;
        } catch (e) {
          fail++;
          console.error(new Date().toISOString(), 'FALHOU uid', uid, e.message);
        }
      }
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
  return { ok, fail };
}

if (once) {
  const { fail } = await runOnce();
  process.exit(fail ? 1 : 0);
} else {
  for (;;) {
    try { await runOnce(); } catch (e) { console.error(new Date().toISOString(), 'Erro de conexão:', e.message); }
    await new Promise((r) => setTimeout(r, cfg.every));
  }
}
