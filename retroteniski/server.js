'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
require('dotenv').config();


/* v221 */
process.env.PGHOST = process.env.PGHOST || process.env.DB_HOST || "db";
process.env.PGPORT = process.env.PGPORT || String(process.env.DB_PORT || 5432);
process.env.PGUSER = process.env.PGUSER || process.env.DB_USER || "postgres";
process.env.PGPASSWORD = process.env.PGPASSWORD || process.env.DB_PASSWORD || "postgres";
process.env.PGDATABASE = process.env.PGDATABASE || process.env.DB_NAME || "retroteniski";


const multer = require('multer');
const PDFDocument = require('pdfkit');
const nodemailer = require('nodemailer');
const Stripe = require('stripe');

const PORT = Number(process.env.PORT || 8080);
// Bump this on every release so you can instantly see what version is running.
const APP_VERSION = process.env.APP_VERSION || 'v231';
// Prefer DATABASE_URL but fallback to PG* envs (Docker compose sets both)
const DATABASE_URL = process.env.DATABASE_URL ||
  `postgres://${encodeURIComponent(process.env.PGUSER)}:${encodeURIComponent(process.env.PGPASSWORD)}@${process.env.PGHOST}:${process.env.PGPORT}/${process.env.PGDATABASE}`;

const pool = new Pool({ connectionString: DATABASE_URL });
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

// Hidden admin entry URL (keeps the existing admin UI in public/index.html).
// Example: /control-9x7p -> redirects to /?admin=1#admin
// Override via .env (e.g. ADMIN_ENTRY_PATH=/control-<your-secret>)
const ADMIN_ENTRY_PATH = (process.env.ADMIN_ENTRY_PATH || '/control-9x7p').trim();

const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

// Prices in the DB are stored in **EUR cents**.
// (Older installations that previously stored BGN cents are auto-migrated to EUR cents on startup — see initDb().)
const fmtEur = (cents)=> `${(Number(cents||0)/100).toFixed(2)} €`;
// Like fmtEur(), but accepts any numeric "cents" value (including floats).
const fmtEurAny = (cents)=> `${(Number(cents||0)/100).toFixed(2)} €`;

// Used ONLY for one-time migration from old BGN-cents databases.
const LEGACY_BGN_PER_EUR = 1.95583;

// Free shipping threshold default (EUR). Admin can override in DB.
const DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS = Math.round(Number(process.env.FREE_SHIPPING_THRESHOLD_EUR || process.env.FREE_SHIPPING_THRESHOLD_LV || 50) * 100);

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_PUBLISHABLE_KEY = process.env.STRIPE_PUBLISHABLE_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';

const stripeEnabled = !!STRIPE_SECRET_KEY;
const stripe = stripeEnabled ? new Stripe(STRIPE_SECRET_KEY) : null;

const app = express();
try{ fs.mkdirSync('uploads',{recursive:true}); }catch(e){}

// CORS: allow Authorization header (JWT) and optional credentials when a single origin is set
app.use(cors({
  origin: function (origin, cb) {
    if (!origin) return cb(null, true); // same-origin / curl / server-to-server
    if (CORS_ORIGIN === '*') return cb(null, true);
    const allowed = CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean);
    return cb(null, allowed.includes(origin));
  },
  credentials: CORS_ORIGIN !== '*',
  allowedHeaders: ['Content-Type', 'Authorization'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
}));
app.use(express.json({ limit: '2mb' }));

// Handle invalid JSON bodies (prevents raw body-parser stack traces)
app.use((err, _req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'bad_json', detail: String(err.message || err) });
  }
  return next(err);
});

app.use(helmet({ contentSecurityPolicy: false }));

// Dev-friendly cache busting: prevents the browser from showing an old admin panel after upgrades.
// (You can relax this later for production by setting a different policy.)
app.use((req, res, next) => {
  if (req.method === 'GET') {
    const p = req.path || '';
    if (p === '/' || p.endsWith('.html') || p.endsWith('.css') || p.endsWith('.js')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
    }
  }
  next();
});

const uploadsDir = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

// Upload (admin)
const storage = multer.diskStorage({
  destination: function (_req, _file, cb) { cb(null, uploadsDir); },
  filename: function (_req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase().slice(0, 8) || '.jpg';
    const name = 'img_' + Date.now() + '_' + Math.random().toString(16).slice(2) + ext;
    cb(null, name);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 6 * 1024 * 1024 },
  fileFilter: function (_req, file, cb) {
    const mt = String(file.mimetype || '').toLowerCase();
    const name = String(file.originalname || '').toLowerCase();
    const extOk = /\.(jpe?g|png|webp|gif)$/i.test(name);
    const ok = /^image\//.test(mt) || (mt === 'application/octet-stream' && extOk) || extOk;
    cb(ok ? null : new Error('only_images'), ok);
  }
});

// Public upload for inquiries (smaller limits)
const inquiryUpload = multer({
  storage,
  // Allow slightly larger images (some phones/cameras export >4MB)
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: function (_req, file, cb) {
    const mt = String(file.mimetype || '').toLowerCase();
    const name = String(file.originalname || '').toLowerCase();
    const extOk = /\.(jpe?g|png|webp|gif)$/i.test(name);
    const ok = /^image\//.test(mt) || (mt === 'application/octet-stream' && extOk) || extOk;
    cb(ok ? null : new Error('only_images'), ok);
  }
});

// Light rate limit for inquiry uploads (allows quick upload+submit)
const inquiryUploadRL = new Map();
function checkInquiryUploadRateLimit(req){
  try{
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() || 'unknown';
    const now = Date.now();
    const rec = inquiryUploadRL.get(ip) || { windowStart: now, count: 0, lastTs: 0 };
    if(now - rec.windowStart > 60 * 60 * 1000){
      rec.windowStart = now; rec.count = 0; rec.lastTs = 0;
    }
    if(rec.lastTs && (now - rec.lastTs) < 1500){
      return { ok:false, code:429, error:'upload_too_fast', detail:'Моля, изчакайте секунда и опитайте отново.' };
    }
    if(rec.count >= 20){
      return { ok:false, code:429, error:'upload_rate_limited', detail:'Твърде много качвания за кратко време. Опитайте по-късно.' };
    }
    rec.count += 1;
    rec.lastTs = now;
    inquiryUploadRL.set(ip, rec);
    return { ok:true };
  }catch(_e){
    return { ok:true };
  }
}


// Hidden admin entry (obscure URL) that opens the existing admin modal in index.html
app.get(ADMIN_ENTRY_PATH, (_req, res) => res.redirect('/?admin=1#admin'));
app.get(ADMIN_ENTRY_PATH + '/', (_req, res) => res.redirect('/?admin=1#admin'));

// Simple version endpoint (useful for debugging what is actually running)
app.get('/api/version', (_req, res) => res.json({ version: APP_VERSION }));

// Public shop settings needed for the UI (no auth)
app.get('/api/shop-settings', async (_req, res) => {
  try {
    const thr = await getFreeShippingThresholdCents(pool);
    res.json({ free_shipping_threshold_cents: thr });
  } catch (e) {
    res.json({ free_shipping_threshold_cents: DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS });
  }
});

// Public: quality standards (СЗК) for storefront badges/table
// Returns: { intro: string, items: [...] }
app.get('/api/quality-standards', async (_req, res) => {
  try{
    const r = await pool.query(`SELECT id, title, description, color, sort_order FROM quality_standards ORDER BY sort_order ASC, id ASC`);
    // intro is stored in company_settings (single row)
    let intro = '';
    try{
      const cs = await pool.query('SELECT quality_standards_intro FROM company_settings ORDER BY id ASC LIMIT 1');
      intro = String(cs.rows?.[0]?.quality_standards_intro || '').trim();
    }catch(_e){ /* ignore */ }

    res.setHeader('Cache-Control','no-store');
    res.json({ intro, items: r.rows || [] });
  }catch(e){
    // If the table doesn't exist (older DB), fail gracefully
    res.json({ intro: '', items: [] });
  }
});

// Public: size guide rows (editable from admin)
// Returns: { rows: [{size, chest_cm, length_cm}] }
app.get('/api/size-guide', async (_req, res) => {
  try{
    const cs = await pool.query('SELECT size_guide_rows FROM company_settings ORDER BY id ASC LIMIT 1');
    const rows = cs.rows?.[0]?.size_guide_rows;
    res.setHeader('Cache-Control','no-store');
    res.json({ rows: Array.isArray(rows) ? rows : [] });
  }catch(e){
    res.json({ rows: [] });
  }
});

// Admin: meta for SЗК (intro + size table)
app.get('/api/admin/quality-meta', authOptional, authRequired, adminRequired, async (_req, res) => {
  try{
    const cs = await pool.query('SELECT quality_standards_intro, size_guide_rows FROM company_settings ORDER BY id ASC LIMIT 1');
    const row = cs.rows?.[0] || {};
    res.setHeader('Cache-Control','no-store');
    res.json({
      quality_standards_intro: String(row.quality_standards_intro || ''),
      size_guide_rows: Array.isArray(row.size_guide_rows) ? row.size_guide_rows : []
    });
  }catch(e){
    res.status(500).json({ error:'quality_meta_failed', detail:String(e.message || e) });
  }
});

app.post('/api/admin/quality-meta', authOptional, authRequired, adminRequired, async (req, res) => {
  const b = req.body || {};
  const intro = safeText(b.quality_standards_intro, 4000) || '';
  const rows = Array.isArray(b.size_guide_rows) ? b.size_guide_rows : [];
  // sanitize rows into a small JSON array
  const cleanRows = rows.map(r=>({
    size: safeText(r?.size, 12) || '',
    chest_cm: safeText(r?.chest_cm, 24) || '',
    length_cm: safeText(r?.length_cm, 24) || ''
  })).filter(r=>r.size || r.chest_cm || r.length_cm).slice(0, 80);

  try{
    const r = await pool.query('SELECT id FROM company_settings ORDER BY id ASC LIMIT 1');
    if(!r.rows?.length){
      await pool.query('INSERT INTO company_settings(company_name,country,quality_standards_intro,size_guide_rows) VALUES($1,$2,$3,$4)', ['', 'България', intro, JSON.stringify(cleanRows)]);
    }else{
      // updated_at may not exist on older DBs; migration adds it, but keep this resilient.
      try{
        await pool.query('UPDATE company_settings SET quality_standards_intro=$1, size_guide_rows=$2, updated_at=now() WHERE id=$3', [intro, JSON.stringify(cleanRows), r.rows[0].id]);
      }catch(_e){
        await pool.query('UPDATE company_settings SET quality_standards_intro=$1, size_guide_rows=$2 WHERE id=$3', [intro, JSON.stringify(cleanRows), r.rows[0].id]);
      }
    }
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ error:'quality_meta_save_failed', detail:String(e.message || e) });
  }
});

// Admin: split endpoints (requested) — intro and size guide saved independently
app.get('/api/admin/quality-intro', authOptional, authRequired, adminRequired, async (_req, res) => {
  try{
    const cs = await pool.query('SELECT quality_standards_intro FROM company_settings ORDER BY id ASC LIMIT 1');
    res.setHeader('Cache-Control','no-store');
    res.json({ quality_standards_intro: String(cs.rows?.[0]?.quality_standards_intro || '') });
  }catch(e){
    res.status(500).json({ error:'quality_intro_failed', detail:String(e.message || e) });
  }
});

app.post('/api/admin/quality-intro', authOptional, authRequired, adminRequired, async (req, res) => {
  const b = req.body || {};
  const intro = safeText(b.quality_standards_intro, 4000) || '';
  try{
    const r = await pool.query('SELECT id FROM company_settings ORDER BY id ASC LIMIT 1');
    if(!r.rows?.length){
      await pool.query('INSERT INTO company_settings(company_name,country,quality_standards_intro) VALUES($1,$2,$3)', ['', 'България', intro]);
    }else{
      try{
        await pool.query('UPDATE company_settings SET quality_standards_intro=$1, updated_at=now() WHERE id=$2', [intro, r.rows[0].id]);
      }catch(_e){
        await pool.query('UPDATE company_settings SET quality_standards_intro=$1 WHERE id=$2', [intro, r.rows[0].id]);
      }
    }
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ error:'quality_intro_save_failed', detail:String(e.message || e) });
  }
});

app.get('/api/admin/size-guide', authOptional, authRequired, adminRequired, async (_req, res) => {
  try{
    const cs = await pool.query('SELECT size_guide_rows FROM company_settings ORDER BY id ASC LIMIT 1');
    const rows = cs.rows?.[0]?.size_guide_rows;
    res.setHeader('Cache-Control','no-store');
    res.json({ rows: Array.isArray(rows) ? rows : [] });
  }catch(e){
    res.status(500).json({ error:'size_guide_failed', detail:String(e.message || e) });
  }
});

app.post('/api/admin/size-guide', authOptional, authRequired, adminRequired, async (req, res) => {
  const b = req.body || {};
  const rows = Array.isArray(b.rows || b.size_guide_rows) ? (b.rows || b.size_guide_rows) : [];
  const cleanRows = rows.map(r=>({
    size: safeText(r?.size, 12) || '',
    chest_cm: safeText(r?.chest_cm, 24) || '',
    length_cm: safeText(r?.length_cm, 24) || ''
  })).filter(r=>r.size || r.chest_cm || r.length_cm).slice(0, 80);
  try{
    const r = await pool.query('SELECT id FROM company_settings ORDER BY id ASC LIMIT 1');
    if(!r.rows?.length){
      await pool.query('INSERT INTO company_settings(company_name,country,size_guide_rows) VALUES($1,$2,$3)', ['', 'България', JSON.stringify(cleanRows)]);
    }else{
      try{
        await pool.query('UPDATE company_settings SET size_guide_rows=$1, updated_at=now() WHERE id=$2', [JSON.stringify(cleanRows), r.rows[0].id]);
      }catch(_e){
        await pool.query('UPDATE company_settings SET size_guide_rows=$1 WHERE id=$2', [JSON.stringify(cleanRows), r.rows[0].id]);
      }
    }
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ error:'size_guide_save_failed', detail:String(e.message || e) });
  }
});

// Admin: manage quality standards (CRUD)
app.get('/api/admin/quality-standards', authOptional, authRequired, adminRequired, async (_req, res) => {
  try{
    const r = await pool.query(`SELECT id, title, description, color, sort_order FROM quality_standards ORDER BY sort_order ASC, id ASC`);
    res.setHeader('Cache-Control','no-store');
    res.json({ items: r.rows || [] });
  }catch(e){
    console.error('[qstd] list failed:', e);
    res.status(500).json({ error:'quality_standards_failed', detail:String(e.message || e) });
  }
});

app.post('/api/admin/quality-standards', authOptional, authRequired, adminRequired, async (req, res) => {
  const s = req.body || {};
  const id = s.id ? Number(s.id) : null;
  const title = safeText(s.title, 80);
  const description = safeText(s.description, 2000);
  const color = safeText(s.color, 24) || '#339af0';
  const sort_order = Number.isFinite(Number(s.sort_order)) ? Number(s.sort_order) : 0;
  if(!title || !description) return res.status(400).json({ error:'bad_input' });
  try{
    if(id){
      await pool.query(
        `UPDATE quality_standards SET title=$1, description=$2, color=$3, sort_order=$4, updated_at=now() WHERE id=$5`,
        [title, description, color, sort_order, id]
      );
      res.json({ ok:true, id });
    }else{
      const r = await pool.query(
        `INSERT INTO quality_standards(title,description,color,sort_order) VALUES($1,$2,$3,$4) RETURNING id`,
        [title, description, color, sort_order]
      );
      res.json({ ok:true, id: r.rows[0]?.id });
    }
  }catch(e){
    console.error('[qstd] save failed:', e);
    res.status(500).json({ error:'quality_standard_save_failed', detail:String(e.message || e) });
  }
});

app.delete('/api/admin/quality-standards/:id', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id || 0);
  if(!id) return res.status(400).json({ error:'bad_id' });
  try{
    await pool.query('DELETE FROM quality_standards WHERE id=$1', [id]);
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    console.error('[qstd] delete failed:', e);
    res.status(500).json({ error:'quality_standard_delete_failed', detail:String(e.message || e) });
  }
});





// Public inquiries (Запитвания)

// --- Inquiries: basic anti-spam + optional email notification ---
const INQ_RATE_MAX_PER_HOUR = Number(process.env.INQUIRY_RATE_MAX_PER_HOUR || 10);
const INQ_RATE_MIN_GAP_MS   = Number(process.env.INQUIRY_RATE_MIN_GAP_MS || 20_000); // 20s
const inqRate = new Map(); // ip -> { firstTs, lastTs, count }

function getClientIp(req){
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.ip || req.connection?.remoteAddress || 'unknown';
}

function checkInquiryRateLimit(req){
  const now = Date.now();
  const ip = getClientIp(req);
  let rec = inqRate.get(ip);
  if(!rec || (now - rec.firstTs) > 60*60*1000){
    rec = { firstTs: now, lastTs: 0, count: 0 };
    inqRate.set(ip, rec);
  }
  if(rec.lastTs && (now - rec.lastTs) < INQ_RATE_MIN_GAP_MS){
    const wait = Math.ceil((INQ_RATE_MIN_GAP_MS - (now - rec.lastTs))/1000);
    return { ok:false, code:429, error:'rate_limited', detail:`Моля изчакайте ${wait}s преди ново запитване.` };
  }
  if(rec.count >= INQ_RATE_MAX_PER_HOUR){
    return { ok:false, code:429, error:'rate_limited', detail:'Твърде много запитвания за кратко време. Опитайте по-късно.' };
  }
  rec.count += 1;
  rec.lastTs = now;
  return { ok:true };
}

function getInquiryTransport(){
  // If SMTP_* is configured -> use it, otherwise fallback to MailHog (dev)
  const host = process.env.SMTP_HOST || '';
  if(host){
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
    const user = process.env.SMTP_USER || '';
    const pass = process.env.SMTP_PASS || '';
    return nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass } : undefined
    });
  }
  return nodemailer.createTransport({ host: 'mailhog', port: 1025 });
}

const inquiryMailer = getInquiryTransport();
const INQUIRIES_NOTIFY_TO = (process.env.INQUIRIES_NOTIFY_TO || process.env.ADMIN_EMAIL || '').trim();
const INQUIRIES_FROM = (process.env.INQUIRIES_FROM || process.env.SMTP_FROM || 'shop@test.bg').trim();

async function notifyInquiryByEmail(inq){
  if(!INQUIRIES_NOTIFY_TO) return;
  const subj = `Ново запитване #${inq.id}${inq.subject ? ' – ' + inq.subject : ''}`;
  const lines = [
    `Име: ${inq.name || '-'}`,
    `Телефон: ${inq.phone || '-'}`,
    `Имейл: ${inq.email || '-'}`,
    `Иска да поръча: ${inq.want_to_order ? 'ДА' : 'НЕ'}`,
    `Офис Еконт: ${inq.econt_office || '-'}`,
    `Снимка: ${inq.image_url || '-'}`,
    `Тема: ${inq.subject || '-'}`,
    '',
    'Съобщение:',
    inq.message || '',
    '',
    `Админ панел: ${BASE_URL}/?admin=1#admin`
  ];
  await inquiryMailer.sendMail({
    from: INQUIRIES_FROM,
    to: INQUIRIES_NOTIFY_TO,
    subject: subj,
    text: lines.join('\\n')
  });
}

// Public: upload an image for an inquiry (returns /uploads/...)
app.post('/api/inquiries/upload', (req, res, next)=>{
  // Light anti-abuse
  const rl = checkInquiryUploadRateLimit(req);
  if(!rl.ok) return res.status(rl.code).json({ error: rl.error, detail: rl.detail });
  return next();
}, inquiryUpload.single('image'), (req, res) => {
  try{
    if(!req.file) return res.status(400).json({ error:'no_file', detail:'Липсва файл.' });
    res.setHeader('Cache-Control','no-store');
    return res.json({ ok:true, url: '/uploads/' + req.file.filename });
  }catch(e){
    console.error('[inquiries] upload failed:', e);
    return res.status(500).json({ error:'upload_failed', detail:'Грешка при качване.' });
  }
});

// Multer error handler for inquiry uploads (friendly messages)
app.use((err, req, res, next) => {
  try{
    if(req && req.path === '/api/inquiries/upload'){
      const code = err && err.code;
      if(code === 'LIMIT_FILE_SIZE'){
        return res.status(413).json({ error:'file_too_large', detail:'Снимката е твърде голяма (макс 10MB). Моля качете по-малка.' });
      }
      const msg = String(err && (err.message||err) || '');
      if(msg.includes('only_images')){
        return res.status(400).json({ error:'only_images', detail:'Моля качете валиден image файл (jpg/png/webp/gif).' });
      }
      return res.status(400).json({ error:'upload_failed', detail:'Грешка при качване. Опитайте с друга снимка.' });
    }
  }catch(_e){}
  return next(err);
});


app.post('/api/inquiries', async (req, res) => {
  try{
    // Honeypot: bots often fill hidden fields
    const website = safeText(req.body?.website, 120);
    if(website){
      return res.status(400).json({ error:'spam_detected', detail:'Невалидно запитване.' });
    }

    // Optional: basic "too-fast" detector (client sends elapsed_ms)
    const elapsedMs = Number(req.body?.elapsed_ms || 0);
    if(elapsedMs && elapsedMs < 500){
      return res.status(429).json({ error:'too_fast', detail:'Моля, опитайте отново.' });
    }

    // Rate limit by IP
    const rl = checkInquiryRateLimit(req);
    if(!rl.ok){
      return res.status(rl.code).json({ error: rl.error, detail: rl.detail });
    }

    const name = safeText(req.body?.name, 80);
    const email = safeText(req.body?.email, 120);
    const phone = safeText(req.body?.phone, 40);
    const subject = safeText(req.body?.subject, 120);
    const message = safeText(req.body?.message, 2000);
    const image_url = safeText(req.body?.image_url, 500);
    const want_to_order = !!(req.body?.want_to_order);
    const econt_office = safeText(req.body?.econt_office, 200);
    const agreed = !!(req.body?.agreed);

    // Consent is required (same as checkout)
    if(!agreed) return res.status(400).json({ error:'missing_consent', detail:'Моля, потвърдете, че сте съгласни с условията и политиките.' });

    if(!message) return res.status(400).json({ error:'missing_message', detail:'Моля, въведи съобщение.' });
    if(message.trim().length < 8) return res.status(400).json({ error:'message_too_short', detail:'Моля, опиши запитването по-подробно.' });
    // At least one contact channel
    if(!email && !phone) return res.status(400).json({ error:'missing_contact', detail:'Моля, въведи имейл или телефон за връзка.' });

    // If they want to order, require office/address
    if(want_to_order && !econt_office){
      return res.status(400).json({ error:'missing_econt_office', detail:'Моля, попълнете офис на Еконт (град/офис), ако искате да направите поръчка.' });
    }

    // If image_url is provided, allow only http(s) or local /uploads/ paths
    if(image_url && !/^https?:\/\//i.test(image_url) && !/^\/uploads\//i.test(image_url)){
      return res.status(400).json({ error:'bad_image_url', detail:'Невалиден линк за снимка.' });
    }

    const q = await pool.query(
      `INSERT INTO inquiries(name,email,phone,subject,message,status,image_url,want_to_order,econt_office,agreed)
       VALUES($1,$2,$3,$4,$5,'new',$6,$7,$8,$9)
       RETURNING id, created_at, name, email, phone, subject, message, image_url, want_to_order, econt_office, agreed`,
      [name || null, email || null, phone || null, subject || null, message, image_url || null, want_to_order, econt_office || null, agreed]
    );

    const row = q.rows?.[0] || {};
    // Fire email notification (await to surface config errors in logs)
    try{ await notifyInquiryByEmail(row); }catch(e){ console.error('[inquiries] notify email failed:', e); }

    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true, id: row.id, created_at: row.created_at });
  }catch(e){
    console.error('[inquiries] create failed:', e);
    res.status(500).json({ error:'inquiry_failed', detail:String(e.message || e) });
  }
});

// Admin inquiries
app.get('/api/admin/inquiries', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    res.setHeader('Cache-Control','no-store');
    const trash = String(req.query.trash || '').toLowerCase();
    const onlyTrash = (trash === '1' || trash === 'true' || trash === 'only' || trash === 'trash');
    const where = onlyTrash ? 'WHERE deleted_at IS NOT NULL' : 'WHERE deleted_at IS NULL';
    const r = await pool.query(
      `SELECT id, created_at, name, email, phone, subject, message, status,
              image_url, want_to_order, econt_office, agreed, deleted_at
         FROM inquiries
         ${where}
        ORDER BY created_at DESC
        LIMIT 500`
    );
    res.json({ items: r.rows || [] });
  }catch(e){
    console.error('[inquiries] list failed:', e);
    res.status(500).json({ error:'inquiries_failed', detail:String(e.message || e) });
  }
});


app.patch('/api/admin/inquiries/:id', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    const id = Number(req.params.id || 0);
    const status = String(req.body?.status || '').toLowerCase();
    if(!id) return res.status(400).json({ error:'bad_id' });
    if(status !== 'new' && status !== 'done') return res.status(400).json({ error:'bad_status' });
    await pool.query('UPDATE inquiries SET status=$1 WHERE id=$2', [status, id]);
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    console.error('[inquiries] update failed:', e);
    res.status(500).json({ error:'inquiry_update_failed', detail:String(e.message || e) });
  }
});

// Admin: reply to an inquiry by email
app.post('/api/admin/inquiries/:id/reply', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    const id = Number(req.params.id || 0);
    if(!id) return res.status(400).json({ error:'bad_id' });
    const subject = safeText(req.body?.subject, 200) || '';
    const message = safeText(req.body?.message, 5000) || '';
    if(!message || message.trim().length < 2) return res.status(400).json({ error:'missing_message', detail:'Липсва отговор.' });

    const q = await pool.query(
      `SELECT id, email, subject AS inquiry_subject FROM inquiries WHERE id=$1`,
      [id]
    );
    const inq = q.rows?.[0];
    const to = (inq && inq.email) ? String(inq.email).trim() : '';
    if(!to || !to.includes('@')) return res.status(400).json({ error:'missing_email', detail:'Запитването няма валиден имейл за отговор.' });

    const subj = subject.trim() || `Отговор на запитване #${id}${inq?.inquiry_subject ? ' – ' + inq.inquiry_subject : ''}`;

    await inquiryMailer.sendMail({
      from: INQUIRIES_FROM,
      to,
      subject: subj,
      text: message
    });

    // store reply info (best-effort)
    try{
      await pool.query(
        `UPDATE inquiries SET replied_at=now(), replied_subject=$1, replied_message=$2 WHERE id=$3`,
        [subj, message, id]
      );
    }catch(e){ console.error('[inquiries] reply store failed:', e); }

    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    console.error('[inquiries] reply failed:', e);
    res.status(500).json({ error:'inquiry_reply_failed', detail:String(e.message || e) });
  }
});




app.delete('/api/admin/inquiries/:id', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    // Soft-delete (move to trash)
    const id = Number(req.params.id || 0);
    if(!id) return res.status(400).json({ error:'bad_id' });
    await pool.query('UPDATE inquiries SET deleted_at=now() WHERE id=$1', [id]);
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    console.error('[inquiries] trash failed:', e);
    res.status(500).json({ error:'inquiry_trash_failed', detail:String(e.message || e) });
  }
});

app.post('/api/admin/inquiries/:id/restore', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    const id = Number(req.params.id || 0);
    if(!id) return res.status(400).json({ error:'bad_id' });
    await pool.query('UPDATE inquiries SET deleted_at=NULL WHERE id=$1', [id]);
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    console.error('[inquiries] restore failed:', e);
    res.status(500).json({ error:'inquiry_restore_failed', detail:String(e.message || e) });
  }
});

app.delete('/api/admin/inquiries/:id/purge', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    // Permanent delete
    const id = Number(req.params.id || 0);
    if(!id) return res.status(400).json({ error:'bad_id' });
    await pool.query('DELETE FROM inquiries WHERE id=$1', [id]);
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true });
  }catch(e){
    console.error('[inquiries] purge failed:', e);
    res.status(500).json({ error:'inquiry_purge_failed', detail:String(e.message || e) });
  }
});



// --- SEO: Dynamic sitemap (categories + products) ---
function slugifyBG(input){
  const s = String(input || '').trim().toLowerCase();
  const map = {
    'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ж':'zh','з':'z','и':'i','й':'y',
    'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u',
    'ф':'f','х':'h','ц':'ts','ч':'ch','ш':'sh','щ':'sht','ъ':'a','ь':'y','ю':'yu','я':'ya'
  };
  let out = '';
  for(const ch of s){
    if(map[ch]) out += map[ch];
    else out += ch;
  }
  return out
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

app.get('/sitemap.xml', async (req, res) => {
  try{
    const base = (process.env.PUBLIC_BASE_URL || (req.protocol + '://' + req.get('host'))).replace(/\/$/, '');
    const urls = [];
    urls.push({ loc: base + '/', lastmod: new Date().toISOString().slice(0,10) });

    // Categories
    try{
      const cats = await pool.query(
        "SELECT name, created_at FROM categories WHERE is_active = TRUE ORDER BY sort_order ASC, name ASC"
      );
      for(const c of (cats.rows || [])){
        const slug = slugifyBG(c.name);
        if(!slug) continue;
        const last = (c.created_at ? new Date(c.created_at) : new Date()).toISOString().slice(0,10);
        urls.push({ loc: base + '/category/' + slug, lastmod: last });
      }
    }catch(e){ /* categories table might not exist yet on older DB */ }

    // Products
    try{
      const prods = await pool.query(
        "SELECT id, updated_at FROM products WHERE is_active = TRUE ORDER BY updated_at DESC"
      );
      for(const p of (prods.rows || [])){
        const last = (p.updated_at ? new Date(p.updated_at) : new Date()).toISOString().slice(0,10);
        urls.push({ loc: base + '/product.html?id=' + encodeURIComponent(String(p.id)), lastmod: last });
      }
    }catch(e){ /* ignore */ }

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    ];
    for(const u of urls){
      xml.push('  <url>');
      xml.push('    <loc>' + u.loc.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</loc>');
      if(u.lastmod) xml.push('    <lastmod>' + u.lastmod + '</lastmod>');
      xml.push('  </url>');
    }
    xml.push('</urlset>');

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(xml.join('\n'));
  }catch(err){
    console.error('sitemap.xml error:', err);
    res.status(500).type('text/plain').send('sitemap error');
  }
});
// --- /SEO: Dynamic sitemap ---

app.use('/uploads', express.static(uploadsDir));
app.use('/', express.static(path.join(__dirname, 'public')));

// --- SPA fallback for clean category URLs ---
app.get(['/category/:slug', '/c/:slug'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
// --- /SPA fallback ---



// Cached schema capabilities (set during initDb)
let __products_has_image_urls = false;

// Cache for DB-configurable free shipping threshold
let __freeShipThresholdCache = { value: DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS, ts: 0 };

async function getFreeShippingThresholdCents(db = pool) {
  const now = Date.now();
  if (now - (__freeShipThresholdCache.ts || 0) < 30_000) return __freeShipThresholdCache.value;
  try {
    const r = await db.query('SELECT free_shipping_threshold_cents FROM company_settings ORDER BY id ASC LIMIT 1');
    const v = Number(r.rows[0]?.free_shipping_threshold_cents);
    if (Number.isFinite(v)) {
      __freeShipThresholdCache = { value: Math.max(0, Math.round(v)), ts: now };
      return __freeShipThresholdCache.value;
    }
  } catch (e) {
    // Column may not exist yet; fall back to default.
  }
  __freeShipThresholdCache = { value: DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS, ts: now };
  return __freeShipThresholdCache.value;
}

function authOptional(req, _res, next) {
  const h = req.headers.authorization || '';
  let token = h.startsWith('Bearer ') ? h.slice(7) : '';
  // Cookie fallback: if the browser doesn't persist localStorage token, still allow auth via HttpOnly cookie.
  if (!token) {
    const cookies = parseCookies(req.headers.cookie || '');
    token = String(cookies.rt_token || cookies.token || '') || token;
  }
  // Fallbacks (dev-friendly): allow token via query/body.
  // This helps when a client accidentally omits Authorization on some requests.
  if (!token) {
    const qtok = (req.query && (req.query.token || req.query.t)) ? String(req.query.token || req.query.t) : '';
    token = qtok || token;
  }
  if (!token) {
    const btok = (req.body && (req.body.token || req.body._token)) ? String(req.body.token || req.body._token) : '';
    token = btok || token;
  }
  if (!token) { req.user = null; return next(); }
  try { req.user = jwt.verify(token, JWT_SECRET); } catch { req.user = null; }
  next();
}
function authRequired(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  next();
}
function adminRequired(req, res, next) {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'forbidden' });
  next();
}

function centsFromLv(lv) {
  const n = Number(lv || 0);
  return Math.round(n * 100);
}

function money(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

// Category promotions (automatic discounts)
async function getActiveCategoryPromotions(client = pool) {
  // Returns { all_percent: number, by_category: Map<string, number>, by_subcategory: Map<string, number> }
  // Must be safe even if the table (or some columns) don't exist (older DBs).
  let rows = [];
  try {
    // Newer schema (start_at/end_at + subcategory)
    const r = await client.query(
      `SELECT scope, category, subcategory, percent, start_at, end_at
         FROM category_promotions
        WHERE is_active = TRUE
          AND (start_at IS NULL OR start_at <= now())
          AND (end_at IS NULL OR end_at > now())`
    );
    rows = r.rows || [];
  } catch (_e1) {
    try {
      // Older schema (no dates / no subcategory)
      const r = await client.query(
        `SELECT scope, category, percent
           FROM category_promotions
          WHERE is_active = TRUE`
      );
      rows = r.rows || [];
    } catch (_e2) {
      // Table missing or inaccessible -> no promotions applied
      return { all_percent: 0, by_category: new Map(), by_subcategory: new Map() };
    }
  }

  let allPercent = 0;
  const byCat = new Map();
  const bySub = new Map();

  for (const r of rows) {
    const sc = String(r.scope || '').toLowerCase();
    const pc = Math.max(0, Math.min(90, Number(r.percent || 0)));
    if (!pc) continue;

    if (sc === 'all') {
      allPercent = Math.max(allPercent, pc);
    } else if (sc === 'category') {
      const c = normKey(r.category);
      if (c) byCat.set(c, Math.max(byCat.get(c) || 0, pc));
    } else if (sc === 'subcategory') {
      const c = normKey(r.category);
      const s = String((r.subcategory !== undefined ? r.subcategory : '') || '').trim();
      if (c && s) {
        const key = c + '||' + s;
        bySub.set(key, Math.max(bySub.get(key) || 0, pc));
      }
    }
  }

  return { all_percent: allPercent, by_category: byCat, by_subcategory: bySub };
}

function applyPercentDiscount(cents, percent) {
  const c = Math.max(0, Number(cents || 0));
  const p = Math.max(0, Math.min(90, Number(percent || 0)));
  if (!p) return c;
  // round to nearest cent
  return Math.max(0, Math.round(c * (100 - p) / 100));
}

function safeText(s, max = 500) {
  return String(s || '').trim().slice(0, max);
}


// v218: basic delivery validation (server-side)
function formatBgPhoneStrict(raw){
  let s = String(raw||'').trim();
  if(!s) return '';
  s = s.replace(/[^\d+]/g,'');
  if(s.startsWith('00359')) s = '0' + s.slice(5);
  else if(s.startsWith('+359')) s = '0' + s.slice(4);
  else if(s.startsWith('359')) s = '0' + s.slice(3);
  s = s.replace(/\D/g,'');
  if(!/^0\d{8,9}$/.test(s)) return '';
  if(/^0(\d)\1{7,8}$/.test(s)) return '';
  return s;
}
function isValidEmail(raw){
  const s = String(raw||'').trim();
  if(!s) return false;
  if(s.length > 200) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}


function normKey(v){
  return String(v||'').trim().toLowerCase();
}


/** Orders table schema detection (robust across DB versions) */
let __ordersColsCache = null;
async function getOrdersCols(client = pool){
  if(__ordersColsCache && (Date.now() - __ordersColsCache.ts) < 60_000) return __ordersColsCache.cols;
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='orders'`
  );
  const cols = new Set((rows||[]).map(r=>String(r.column_name||'').toLowerCase()));
  __ordersColsCache = { cols, ts: Date.now() };
  return cols;
}

/** Products table schema detection (robust across DB versions) */
let __productsColsCache = null;
async function getProductsCols(client = pool){
  if(__productsColsCache && (Date.now() - __productsColsCache.ts) < 60_000) return __productsColsCache.cols;
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='products'`
  );
  const cols = new Set((rows||[]).map(r=>String(r.column_name||'').toLowerCase()));
  __productsColsCache = { cols, ts: Date.now() };
  return cols;
}

/** Order items table schema detection (robust across DB versions) */
let __orderItemsColsCache = null;
async function getOrderItemsCols(client = pool){
  if(__orderItemsColsCache && (Date.now() - __orderItemsColsCache.ts) < 60_000) return __orderItemsColsCache.cols;
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='order_items'`
  );
  const cols = new Set((rows||[]).map(r=>String(r.column_name||'').toLowerCase()));
  __orderItemsColsCache = { cols, ts: Date.now() };
  return cols;
}

/** Table existence detection (robust across DB versions) */
let __tableExistsCache = new Map();
async function tableExists(client = pool, tableName){
  const key = String(tableName||'').toLowerCase();
  const hit = __tableExistsCache.get(key);
  if(hit && (Date.now() - hit.ts) < 60_000) return hit.ok;
  const { rows } = await client.query(
    `SELECT 1 AS ok
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = $1
      LIMIT 1`,
    [key]
  );
  const ok = !!rows?.[0]?.ok;
  __tableExistsCache.set(key, { ok, ts: Date.now() });
  return ok;
}





function normPromo(code){
  return String(code || '').trim().toUpperCase().replace(/\s+/g,'');
}

async function getActivePromo(clientOrPool){
  const db = clientOrPool || pool;
  const { rows } = await db.query(
    `SELECT id, code, discount_percent, note
       FROM promo_codes
      WHERE active=TRUE
        AND (starts_at IS NULL OR starts_at <= now())
        AND (ends_at IS NULL OR ends_at >= now())
        AND (usage_limit IS NULL OR used_count < usage_limit)
      ORDER BY updated_at DESC, created_at DESC
      LIMIT 1`
  );
  return rows[0] || null;
}


function parseCookies(header) {
  const out = {};
  try{
    (header || '').split(';').forEach(part=>{
      const i = part.indexOf('=');
      if(i>0){
        const k = part.slice(0,i).trim();
        const v = decodeURIComponent(part.slice(i+1).trim());
        out[k]=v;
      }
    });
  }catch(e){}
  return out;
}


function makeOrderNumber(order) {
  // RT-YYYYMMDD-000123
  const iso = order?.created_at ? String(order.created_at) : '';
  const ymd = iso ? iso.slice(0, 10).replace(/-/g, '') : '00000000';
  const id = Number(order?.id || 0);
  return `RT-${ymd}-${String(id).padStart(6, '0')}`;
}

function formatDateBG(dateLike){
  const d = (dateLike instanceof Date) ? dateLike : new Date(dateLike);
  if (!isFinite(d)) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  return `${dd}.${mm}.${yyyy}`;
}

function formatTimeBG(dateLike){
  const d = (dateLike instanceof Date) ? dateLike : new Date(dateLike);
  if (!isFinite(d)) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}

function formatInvoiceSeq10(invNo){
  // Convert various stored formats (e.g. INV-2026-000005) to a 10-digit sequence.
  const s = String(invNo || '').trim();
  const digits = (s.match(/(\d+)/g) || []).join('');
  // Prefer the last numeric group (usually the sequence).
  const lastGroup = (s.match(/(\d+)(?!.*\d)/) || [])[1] || digits;
  if (!lastGroup) return '0000000000';
  if (lastGroup.length >= 10) return lastGroup.slice(-10);
  return lastGroup.padStart(10, '0');
}

async function nextInvoiceNumber(client, year) {
  // returns INV-YYYY-000001 (sequential per year)
  await client.query(
    'INSERT INTO invoice_counters(year,last_seq) VALUES($1,0) ON CONFLICT(year) DO NOTHING',
    [year]
  );
  const { rows } = await client.query(
    'UPDATE invoice_counters SET last_seq = last_seq + 1 WHERE year=$1 RETURNING last_seq',
    [year]
  );
  const seq = rows[0]?.last_seq || 1;
  return `INV-${year}-${String(seq).padStart(6, '0')}`;
}

async function invoiceSeqForOrder(client, orderId){
  // Stable, order-based invoice sequence:
  // the first order (by created_at, then id) => 1, next => 2, etc.
  // This follows the natural order of orders and avoids duplicates.
  const { rows } = await client.query(
    `WITH t AS (
        SELECT id, created_at
          FROM orders
         WHERE id=$1
     )
     SELECT COUNT(*)::int AS seq
       FROM orders o
       JOIN t ON TRUE
      WHERE (o.created_at < t.created_at)
         OR (o.created_at = t.created_at AND o.id <= t.id)`,
    [orderId]
  );
  return Number(rows?.[0]?.seq || 1);
}

function streamInvoicePdf(res, o, itemsRows, invNo, invIssuedAt, cs){
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="invoice_${invNo}.pdf"`);

  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  doc.pipe(res);

  // Use a Unicode font that supports Bulgarian (Cyrillic)
  try {
    const fontPath = path.join(__dirname, 'public', 'fonts', 'DejaVuSans.ttf');
    if (fs.existsSync(fontPath)) {
      doc.registerFont('DejaVu', fontPath);
      doc.font('DejaVu');
    }
  } catch (e) {
    console.warn('Invoice font load failed:', e);
  }

  // Optional company logo (top-right)
  try{
    const logoFile = String(cs.logo_filename || '').trim();
    if (logoFile) {
      const logoPath = path.join(uploadsDir, logoFile);
      if (fs.existsSync(logoPath)) {
        // Slightly larger, but still safe for the header area
        // (keeps clear of the centered title)
        doc.image(logoPath, 395, 34, { fit: [150, 80] });
      }
    }
  }catch(e){
    // ignore logo failures (never break invoice generation)
  }

  // Header
  const issued = invIssuedAt ? new Date(invIssuedAt) : new Date();
  const issuedStr = formatDateBG(issued);
  const invSeq10 = formatInvoiceSeq10(invNo);

  doc.fontSize(18).text('ФАКТУРА', { align: 'center' });
  doc.moveDown(0.4);
  // Requested format: No 0000000001/ 11.10.2025
  doc.fontSize(10).text(`№ ${invSeq10}/ ${issuedStr}`, { align: 'center' });
  doc.moveDown(0.15);
  doc.fontSize(10).text('ОРИГИНАЛ', { align: 'center' });
  doc.moveDown(0.8);

  // Date only (no time) as requested
  doc.fontSize(11).text(`Дата на издаване: ${issuedStr}`);
  doc.text(`Поръчка: ${makeOrderNumber(o)}`);
  if ((o.tracking_number || '').toString().trim()) doc.text(`Товарителница Еконт: ${String(o.tracking_number).trim()}`);
  doc.moveDown(0.8);

  // Seller / Buyer blocks
  doc.fontSize(12).text('Доставчик:', { underline: true });
  doc.fontSize(10).text(String(cs.company_name || '').trim() || '—');
  if ((cs.bulstat || '').toString().trim()) doc.text(`ЕИК/Булстат: ${String(cs.bulstat).trim()}`);
  if ((cs.mol || '').toString().trim()) doc.text(`МОЛ: ${String(cs.mol).trim()}`);
  if ((cs.vat_number || '').toString().trim()) doc.text(`ДДС №: ${String(cs.vat_number).trim()}`);
  const addrParts = [cs.address, cs.city, cs.country].map(x => String(x || '').trim()).filter(Boolean);
  if (addrParts.length) doc.text(`Адрес: ${addrParts.join(', ')}`);
  if ((cs.email || '').toString().trim()) doc.text(`Email: ${String(cs.email).trim()}`);
  if ((cs.phone || '').toString().trim()) doc.text(`Телефон: ${String(cs.phone).trim()}`);
  if ((cs.bank_name || '').toString().trim() || (cs.iban || '').toString().trim()) {
    const b = [String(cs.bank_name||'').trim(), String(cs.iban||'').trim()].filter(Boolean).join(' • ');
    doc.text(`Банка/IBAN: ${b}`);
  }
  doc.moveDown(0.6);

  doc.fontSize(12).text('Получател:', { underline: true });
  // If customer ordered as a company, print company block + contact
  if (o.buyer_is_company) {
    const cn = String(o.buyer_company_name || '').trim();
    doc.fontSize(10).text(cn || '—');
    if ((o.buyer_company_eik || '').toString().trim()) doc.text(`ЕИК/Булстат: ${String(o.buyer_company_eik).trim()}`);
    if ((o.buyer_company_vat || '').toString().trim()) doc.text(`ДДС №: ${String(o.buyer_company_vat).trim()}`);
    if ((o.buyer_company_address || '').toString().trim()) doc.text(`Адрес: ${String(o.buyer_company_address).trim()}`);
    const contact = String(o.customer_name || '').trim();
    if (contact) doc.text(`Лице за контакт: ${contact}`);
  } else {
    doc.fontSize(10).text(`${String(o.customer_name || '').trim() || '—'}`);
  }
  if ((o.customer_email || '').toString().trim()) doc.text(`Email: ${String(o.customer_email).trim()}`);
  if ((o.customer_phone || '').toString().trim()) doc.text(`Телефон: ${String(o.customer_phone).trim()}`);
  if ((o.shipping_address || '').toString().trim()) doc.text(`Адрес за доставка: ${String(o.shipping_address).trim()}`);
  doc.moveDown(1);

  // VAT (BG default)
  const VAT_RATE = 0.20;
  const VAT_FACTOR = 1 + VAT_RATE; // 1.20

  // Table header (prices in the order are treated as "with VAT"; invoice also shows VAT breakdown)
  const startX = 50;
  let y = doc.y;
  // A4 content width ~495px (50..545). Keep numeric columns tight.
  // Make the "Ед. цена без ДДС" header fit cleanly (no overlap with values).
  const col = { name: startX, qty: 260, unitNet: 305, vat: 395, total: 475 };
  doc.fontSize(9).text('Артикул', col.name, y);
  doc.text('К-во', col.qty, y, { width: 30, align: 'right' });
  // Force a controlled 2-line header, then move the table start down enough
  // so it never overlaps the first row values.
  doc.fontSize(8).text('Ед. цена\nбез ДДС', col.unitNet, y - 2, { width: 85, align: 'right' });
  doc.fontSize(9).text('Стойност ДДС', col.vat, y, { width: 80, align: 'right' });
  doc.text('Сума с ДДС', col.total, y, { width: 75, align: 'right' });
  y += 22;
  doc.moveTo(startX, y).lineTo(545, y).stroke();
  y += 6;

  let grandGross = 0;
  for (const it of (itemsRows || [])) {
    const qty = Number(it.qty || 0);
    const unit = Number(it.unit_price_cents || 0);
    const lineGross = qty * unit;
    grandGross += lineGross;

    // VAT breakdown (rounded to cents, so totals match gross)
    const unitNet = Math.round(unit / VAT_FACTOR);
    const lineNet = Math.round(lineGross / VAT_FACTOR);
    const lineVat = Math.max(0, lineGross - lineNet);

    const size = (it.size || '').toString().trim();
    const sku = (it.sku || '').toString().trim();
    let name = String(it.product_name || '').trim();
    const parts = [];
    if (size) parts.push('Размер: ' + size);
    if (sku) parts.push('SKU: ' + sku);
    if (parts.length) name += ' (' + parts.join(', ') + ')';

    doc.fontSize(9).text(name, col.name, y, { width: 210 });
    doc.text(String(qty), col.qty, y, { width: 30, align: 'right' });
    doc.text(fmtEur(unitNet), col.unitNet, y, { width: 85, align: 'right' });
    doc.text(fmtEur(lineVat), col.vat, y, { width: 80, align: 'right' });
    doc.text(fmtEur(lineGross), col.total, y, { width: 75, align: 'right' });

    y = Math.max(doc.y, y + 14);
    if (y > 740) { doc.addPage(); y = 60; }
  }
  y += 8;
  doc.moveTo(startX, y).lineTo(545, y).stroke();
  y += 10;

  // Totals
  const ship = Math.max(0, Number(o.shipping_fee_cents || 0));
  const disc = Math.max(0, Number(o.discount_cents || 0));
  const tot = Math.max(0, Number(o.total_cents || (grandGross + ship - disc)));

  // VAT totals (treat shipping/discount as affecting the VAT base, keeping the final total unchanged)
  const totalNet = Math.round(tot / VAT_FACTOR);
  const totalVat = Math.max(0, tot - totalNet);

  const labelX = 300;
  const labelW = 160;
  const valueX = col.total;
  const valueW = 75;

  doc.fontSize(11).text('Междинна сума (с ДДС):', labelX, y, { width: labelW, align: 'right', lineBreak: false });
  doc.fontSize(11).text(fmtEur(grandGross), valueX, y, { width: valueW, align: 'right', lineBreak: false });
  y += 14;

  doc.fontSize(11).text('Доставка (с ДДС):', labelX, y, { width: labelW, align: 'right', lineBreak: false });
  doc.fontSize(11).text(fmtEur(ship), valueX, y, { width: valueW, align: 'right', lineBreak: false });
  y += 14;

  if (disc > 0) {
    const pc = (o.promo_code || '').toString().trim();
    doc.fontSize(11).text('Отстъпка' + (pc ? ` (${pc})` : '') + ':', labelX, y, { width: labelW, align: 'right', lineBreak: false });
    doc.fontSize(11).text('-' + fmtEur(disc), valueX, y, { width: valueW, align: 'right', lineBreak: false });
    y += 14;
  }

  y += 2;
  doc.moveTo(startX, y).lineTo(545, y).stroke();
  y += 8;
  // VAT summary
  doc.fontSize(11).text('Общо без ДДС:', labelX, y, { width: labelW, align: 'right', lineBreak: false });
  doc.fontSize(11).text(fmtEur(totalNet), valueX, y, { width: valueW, align: 'right', lineBreak: false });
  y += 14;

  doc.fontSize(11).text(`ДДС ${(VAT_RATE*100).toFixed(0)}%:`, labelX, y, { width: labelW, align: 'right', lineBreak: false });
  doc.fontSize(11).text(fmtEur(totalVat), valueX, y, { width: valueW, align: 'right', lineBreak: false });
  y += 14;

  doc.fontSize(12).text('Общо с ДДС:', labelX, y, { width: labelW, align: 'right', lineBreak: false });
  doc.fontSize(12).text(fmtEur(tot), valueX, y, { width: valueW, align: 'right', lineBreak: false });
  y += 20;

  // Footer: Signatures + notes anchored to the very bottom of the page
  const noteText = 'Бележка: Документът е автоматично генериран от системата.';
  const legalText = 'Съгласно чл. 6, ал. 1 от Закона за счетоводството, чл. 114 от ЗДДС и чл. 78 от ППЗДДС печатът и подписът не са задължителни реквизити във фактурата.';

  const footerWidth = 495;

  // Measure heights with the same font sizes we'll use.
  doc.fontSize(8);
  const legalH = doc.heightOfString(legalText, { width: footerWidth });
  doc.fontSize(9);
  const noteH = doc.heightOfString(noteText, { width: footerWidth });

  const calcFooter = () => {
    const bottomY = doc.page.height - doc.page.margins.bottom;
    const legalY = bottomY - legalH;
    const noteY = legalY - 6 - noteH;
    return { legalY, noteY };
  };

  let { legalY, noteY } = calcFooter();

  // Place signatures exactly 5 lines below "Общо с ДДС", while keeping
  // the note/legal text anchored to the very bottom.
  const desiredSigY = y + (14 * 5);
  let sigY = Math.min(desiredSigY, noteY - 60);

  // If the current page is too tight (e.g. many items), move the footer block
  // to a new page to avoid overlaps.
  if (sigY < y + 10) {
    doc.addPage();
    y = 60;
    ({ legalY, noteY } = calcFooter());
    sigY = Math.min(y + (14 * 5), noteY - 60);
  }

  // Signatures (formatted as requested)
  doc.fillColor('#000');
  const recipientName = String(o.customer_name || '').trim() || '—';
  const preparedBy = (String(cs.owner_name || '').trim() || 'Светозар Стоилов');

  const leftX = startX;
  const rightX = 300;
  const colW = 245;

  // Labels
  doc.fontSize(10);
  doc.text('Получател:', leftX, sigY, { width: colW, lineBreak: false });
  doc.text('Съставил :', rightX, sigY, { width: colW, lineBreak: false });

  // Dotted lines
  const dots = '................................................................';
  doc.fontSize(10);
  doc.text(dots, leftX, sigY + 14, { width: colW, lineBreak: false });
  doc.text(dots, rightX, sigY + 14, { width: colW, lineBreak: false });

  // Names in / ... /
  doc.fontSize(9);
  doc.text(`/ ${recipientName} /`, leftX, sigY + 30, { width: colW, lineBreak: false });
  doc.text(`/ ${preparedBy} /`, rightX, sigY + 30, { width: colW, lineBreak: false });

  // Note + legal (anchored to bottom)
  doc.fontSize(9).fillColor('#444').text(noteText, startX, noteY, { width: footerWidth });
  doc.fontSize(8).fillColor('#444').text(legalText, startX, legalY, { width: footerWidth });
  doc.end();
}

function buildEmailHtml(order, items) {
  const rows = items.map(it => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #e6eefc;">${escapeHtml(it.product_name)}</td>
      <td style="padding:8px;border-bottom:1px solid #e6eefc;">${escapeHtml(it.size || '-')}</td>
      <td style="padding:8px;border-bottom:1px solid #e6eefc;">${it.qty}</td>
      <td style="padding:8px;border-bottom:1px solid #e6eefc;">${fmtEur(it.unit_price_cents)}</td>
    </tr>
  `).join('');
  return `
    <div style="font-family:Arial,Helvetica,sans-serif">
      <h2>Поръчка #${order.id}</h2>
      <p>Статус: <b>${escapeHtml(order.status)}</b> • Платена: <b>${order.paid ? 'Да' : 'Не'}</b></p>
      <p>Клиент: <b>${escapeHtml(order.customer_name)}</b>, ${escapeHtml(order.customer_phone)} ${order.customer_email ? ('• ' + escapeHtml(order.customer_email)) : ''}</p>
      <p>Доставка: <b>${escapeHtml(order.courier)}</b> • ${escapeHtml(order.shipping_method)} • ${escapeHtml(order.shipping_address)}</p>
      <table cellspacing="0" cellpadding="0" style="border:1px solid #d7e3ff;border-radius:12px;overflow:hidden;width:100%;max-width:720px">
        <thead>
          <tr style="background:#eef5ff">
            <th style="text-align:left;padding:10px">Продукт</th>
            <th style="text-align:left;padding:10px">Размер</th>
            <th style="text-align:left;padding:10px">Qty</th>
            <th style="text-align:left;padding:10px">Цена</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin-top:12px">
        Междинна сума: <b>${fmtEur(order.subtotal_cents)}</b><br/>
        Доставка: <b>${fmtEur(order.shipping_fee_cents)}</b><br/>
        Общо: <b>${fmtEur(order.total_cents)}</b>
      </p>
      <p style="color:#5b6b8a">Благодарим! Ретро Тениски</p>
    </div>
  `;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function makeTransport() {
  const host = process.env.SMTP_HOST || '';
  const port = Number(process.env.SMTP_PORT || 0) || 25;
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASS || '';
  const secure = port === 465;

  const transport = nodemailer.createTransport({
    host, port, secure,
    auth: user ? { user, pass } : undefined
  });

  return transport;
}

async function sendOrderEmails(orderId) {
  const adminEmail = process.env.ADMIN_EMAIL || '';
  const from = process.env.SMTP_FROM || 'no-reply@retro.local';

  const { rows: oRows } = await pool.query('SELECT * FROM orders WHERE id=$1', [orderId]);
  const order = oRows[0];
  if (!order) return;

  const { rows: items } = await pool.query('SELECT * FROM order_items WHERE order_id=$1 ORDER BY id', [orderId]);
  const html = buildEmailHtml(order, items);

  const transport = await makeTransport();

  const toCustomer = order.customer_email ? order.customer_email : '';
  const toAdmin = adminEmail || '';

  const tasks = [];
  if (toCustomer) {
    tasks.push(transport.sendMail({
      from,
      to: toCustomer,
      subject: `Потвърждение на поръчка #${order.id}`,
      html
    }));
  }
  if (toAdmin) {
    tasks.push(transport.sendMail({
      from,
      to: toAdmin,
      subject: `Нова поръчка #${order.id}`,
      html
    }));
  }

  try {
    await Promise.all(tasks);
  } catch (e) {
    console.error('Email send error:', e.message || e);
  }
}

// ========================
// Email marketing (v138)
// ========================
function normalizeEmail(e){
  return String(e||'').trim().toLowerCase();
}

function getUnsubSecret(){
  return process.env.UNSUBSCRIBE_SECRET || process.env.JWT_SECRET || 'change-me';
}

function signToken(payload){
  const secret = getUnsubSecret();
  const sig = require('crypto').createHmac('sha256', secret).update(payload).digest('base64url');
  return sig;
}

// token format: base64url(email) + '.' + sig
function makeUnsubToken(email){
  const e = normalizeEmail(email);
  const payload = Buffer.from(e, 'utf8').toString('base64url');
  return payload + '.' + signToken(payload);
}

function verifyUnsubToken(token){
  const parts = String(token||'').split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expect = signToken(payload);
  if (sig !== expect) return null;
  const email = Buffer.from(payload, 'base64url').toString('utf8');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return null;
  return normalizeEmail(email);
}

function buildUnsubUrl(req, email){
  const base = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  const tok = makeUnsubToken(email);
  return `${base}/unsubscribe/${tok}`;
}

function wrapEmailHtml({ title, bodyHtml, unsubUrl }){
  const safeTitle = escapeHtml(title || 'Новини');
  const safeUnsub = escapeHtml(unsubUrl || '#');
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background:#f5f6fa;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial;">
  <div style="max-width:640px;margin:0 auto;padding:24px;">
    <div style="background:#ffffff;border:1px solid #e9ebf3;border-radius:16px;overflow:hidden;">
      <div style="padding:18px 20px;border-bottom:1px solid #eef0f6;">
        <div style="font-size:18px;font-weight:800;letter-spacing:.2px;">${safeTitle}</div>
      </div>
      <div style="padding:18px 20px;line-height:1.55;color:#121826;">
        ${bodyHtml || ''}
      </div>
      <div style="padding:14px 20px;border-top:1px solid #eef0f6;font-size:12px;color:#6b7280;">
        Ако не желаете да получавате такива имейли, можете да се отпишете: 
        <a href="${safeUnsub}" style="color:#6b7280;">Отписване</a>
      </div>
    </div>
    <div style="padding:10px 2px;font-size:12px;color:#9aa0ad;">© ${new Date().getFullYear()} Retro Тениски</div>
  </div>
</body>
</html>`;
}

function wrapEmailText({ title, bodyText, unsubUrl }){
  return `${title}\n\n${bodyText || ''}\n\nОтписване: ${unsubUrl || ''}\n`;
}

async function getAutomationSettings(){
  const { rows } = await pool.query('SELECT * FROM email_automations WHERE id=1');
  if (!rows[0]) return { enable_new_product:false, enable_promotion:false, target_scope:'all' };
  return rows[0];
}

async function queueCampaign({ kind, subject, body_html, body_text, target_scope='all' }){
  const { rows: cRows } = await pool.query(
    'INSERT INTO email_campaigns(kind,subject,body_html,body_text,target_scope) VALUES($1,$2,$3,$4,$5) RETURNING id',
    [kind, subject, body_html, body_text || null, target_scope]
  );
  const campaignId = cRows[0].id;

  const { rows: subs } = await pool.query(
    'SELECT id,email FROM email_subscribers WHERE is_subscribed=true ORDER BY id ASC'
  );

  if (subs.length === 0) {
    return { campaignId, queued: 0 };
  }

  const values = [];
  const params = [];
  let k = 1;
  for (const s of subs) {
    values.push(`($${k++},$${k++},$${k++})`);
    params.push(campaignId, s.id, s.email);
  }
  await pool.query(
    `INSERT INTO email_queue(campaign_id,subscriber_id,to_email) VALUES ${values.join(',')}`,
    params
  );

  return { campaignId, queued: subs.length };
}

async function canSendMarketing(){
  const host = process.env.SMTP_HOST || '';
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASS || '';
  return !!(host && user && pass);
}

let __emailWorkerRunning = false;

async function emailWorkerTick(){
  if (__emailWorkerRunning) return;
  __emailWorkerRunning = true;

  try{
    if (!(await canSendMarketing())) return;

    const batch = Math.max(1, Number(process.env.EMAIL_WORKER_BATCH || 10));
    const delayMs = Math.max(0, Number(process.env.EMAIL_WORKER_DELAY_MS || 800));

    // lock some pending rows
    const { rows } = await pool.query(
      `UPDATE email_queue
         SET status='sending', attempts=attempts+1
       WHERE id IN (
         SELECT id FROM email_queue
          WHERE status='pending' AND attempts < 3
          ORDER BY id ASC
          LIMIT $1
          FOR UPDATE SKIP LOCKED
       )
       RETURNING id, campaign_id, to_email`,
      [batch]
    );

    if (rows.length === 0) return;

    const transport = await makeTransport();
    const from = process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@retro.local';

    for (const q of rows){
      try{
        const { rows: c } = await pool.query('SELECT subject, body_html, body_text FROM email_campaigns WHERE id=$1', [q.campaign_id]);
        if (!c[0]) {
          await pool.query('UPDATE email_queue SET status=$2, last_error=$3 WHERE id=$1', [q.id, 'failed', 'campaign_missing']);
          continue;
        }
        const unsubUrl = `${process.env.PUBLIC_BASE_URL || ''}/unsubscribe/${makeUnsubToken(q.to_email)}`.replace(/\/+\/unsubscribe/, '/unsubscribe');
        const html = wrapEmailHtml({ title: c[0].subject, bodyHtml: c[0].body_html, unsubUrl });
        const text = wrapEmailText({ title: c[0].subject, bodyText: (c[0].body_text||''), unsubUrl });

        await transport.sendMail({
          from,
          to: q.to_email,
          subject: c[0].subject,
          text,
          html
        });

        await pool.query('UPDATE email_queue SET status=$2, sent_at=now(), last_error=NULL WHERE id=$1', [q.id, 'sent']);
      }catch(err){
        const msg = String(err?.message || err);
        await pool.query('UPDATE email_queue SET status=$2, last_error=$3 WHERE id=$1', [q.id, 'failed', msg.slice(0,900)]);
      }
      if (delayMs) await new Promise(r=>setTimeout(r, delayMs));
    }
  } finally{
    __emailWorkerRunning = false;
  }
}

function startEmailWorker(){
  const enabled = String(process.env.EMAIL_WORKER_ENABLED || 'true').toLowerCase() !== 'false';
  const intervalMs = Math.max(1000, Number(process.env.EMAIL_WORKER_INTERVAL_MS || 5000));
  if (!enabled) return;
  setInterval(()=>{ emailWorkerTick().catch(()=>{}); }, intervalMs);
}

// Public: unsubscribe
app.get('/unsubscribe/:token', async (req, res) => {
  try{
    const email = verifyUnsubToken(req.params.token);
    if (!email) {
      res.status(400).send('<h3>Невалиден линк за отписване.</h3>');
      return;
    }
    await pool.query('UPDATE email_subscribers SET is_subscribed=false, unsubscribed_at=now() WHERE email=$1', [email]);
    res.send('<h3>Успешно се отписахте.</h3><p>Няма да получавате повече промо имейли.</p>');
  }catch(e){
    res.status(500).send('<h3>Грешка при отписване.</h3>');
  }
});

// Public: subscribe (used by the website popup)
// NOTE: We intentionally keep this endpoint simple and spam-resistant.
// - basic email validation
// - honeypot field (optional)
// - light per-IP throttling (in-memory)
const __subIpHits = new Map(); // ip -> [timestamps]
function throttleIp(ip, limit = 6, windowMs = 60_000){
  const now = Date.now();
  const arr = __subIpHits.get(ip) || [];
  const fresh = arr.filter(t => (now - t) < windowMs);
  fresh.push(now);
  __subIpHits.set(ip, fresh);
  return fresh.length <= limit;
}

app.post('/api/subscribe', async (req, res) => {
  try{
    const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').toString().split(',')[0].trim();
    if (!throttleIp(ip)) return res.status(429).json({ error: 'rate_limited' });

    const email = normalizeEmail(req.body?.email);
    const name = safeText(req.body?.name, 120);
    const hp = String(req.body?.company || '').trim(); // honeypot
    if (hp) return res.status(200).json({ ok: true });

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'bad_email' });

    await pool.query(
      `INSERT INTO email_subscribers(email,name,is_subscribed)
       VALUES($1,$2,TRUE)
       ON CONFLICT(email) DO UPDATE
          SET name=COALESCE(EXCLUDED.name, email_subscribers.name),
              is_subscribed=TRUE,
              unsubscribed_at=NULL`,
      [email, name || null]
    );

    res.json({ ok: true });
  }catch(e){
    console.error('subscribe error', e);
    res.status(500).json({ error: 'server_error' });
  }
});

// ========================
// Abandoned cart reminders (v140)
// ========================

function makeRestoreCartToken(cartId, email){
  const e = normalizeEmail(email);
  const payload = Buffer.from(`${cartId}:${e}`, 'utf8').toString('base64url');
  return payload + '.' + signToken(payload);
}

function verifyRestoreCartToken(token){
  const parts = String(token||'').split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (sig !== signToken(payload)) return null;
  const decoded = Buffer.from(payload, 'base64url').toString('utf8');
  const [idStr, email] = decoded.split(':');
  const id = Number(idStr);
  if (!Number.isFinite(id) || id <= 0) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email||'')) return null;
  return { id, email: normalizeEmail(email) };
}

app.post('/api/abandoned-cart', async (req, res) => {
  try{
    const email = normalizeEmail(req.body?.email);
    const cart = req.body?.cart;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error:'bad_email' });
    if (!Array.isArray(cart) || cart.length === 0) return res.status(400).json({ error:'bad_cart' });

    // Store minimal safe cart payload
    const safeCart = cart.map(it=>({
      id: Number(it.id||it.product_id||0),
      name: safeText(it.name || it.product_name, 200),
      qty: Math.max(1, Number(it.qty||1)),
      size: safeText(it.size, 16),
      price_cents: Math.max(0, Number(it.price_cents || it.unit_price_cents || 0)),
      image_url: safeText(it.image_url, 600)
    })).filter(x=>x.id && x.name);

    if (safeCart.length === 0) return res.status(400).json({ error:'bad_cart' });

    // upsert
    await pool.query(
      `INSERT INTO abandoned_carts(email, cart_json, status, last_seen_at, updated_at)
       VALUES($1, $2::jsonb, 'open', now(), now())
       ON CONFLICT(email) DO UPDATE
          SET cart_json = EXCLUDED.cart_json,
              last_seen_at = now(),
              updated_at = now(),
              status = CASE WHEN abandoned_carts.status IN ('converted') THEN abandoned_carts.status ELSE 'open' END,
              reminded_at = CASE WHEN abandoned_carts.status IN ('converted') THEN abandoned_carts.reminded_at ELSE NULL END`,
      [email, JSON.stringify(safeCart)]
    );

    res.json({ ok:true });
  }catch(e){
    // If upgrading from older DB that doesn't have the table yet, initDb will create it.
    console.error('abandoned-cart error', e);
    res.status(500).json({ error:'server_error' });
  }
});

// Restore cart landing page (email link)
app.get('/restore-cart/:token', async (req, res) => {
  const tok = String(req.params.token||'');
  // Minimal HTML page: fetch cart, store in localStorage, redirect home.
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.send(`<!doctype html>
  <html lang="bg"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Възстановяване на количка…</title>
  <style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial;margin:0;padding:24px;background:#f5f8ff;color:#0b1b3a} .card{max-width:520px;margin:0 auto;background:#fff;border:1px solid #d7e3ff;border-radius:16px;padding:18px;box-shadow:0 18px 60px rgba(0,0,0,.12)} .muted{color:#5b6b8a;font-size:13px}</style>
  </head><body>
    <div class="card">
      <h3 style="margin:0 0 8px">Възстановяваме количката…</h3>
      <div class="muted" id="msg">Моля изчакайте.</div>
    </div>
    <script>
      (async function(){
        try{
          const r = await fetch('/api/restore-cart-data?token=' + encodeURIComponent(${JSON.stringify(tok)}));
          const d = await r.json().catch(()=>null);
          if(!r.ok || !d || !Array.isArray(d.cart)) throw new Error('bad');
          localStorage.setItem('cart_v1', JSON.stringify(d.cart));
          document.getElementById('msg').textContent = 'Готово! Пренасочваме…';
          setTimeout(()=>{ location.href='/?restored=1'; }, 700);
        }catch(e){
          document.getElementById('msg').textContent = 'Не успяхме да възстановим количката. Линкът може да е изтекъл.';
        }
      })();
    </script>
  </body></html>`);
});

app.get('/api/restore-cart-data', async (req, res) => {
  try{
    const tok = String(req.query?.token || '');
    const v = verifyRestoreCartToken(tok);
    if (!v) return res.status(400).json({ error:'bad_token' });

    const { rows } = await pool.query('SELECT id, email, cart_json, status FROM abandoned_carts WHERE id=$1', [v.id]);
    if (!rows[0]) return res.status(404).json({ error:'not_found' });
    const row = rows[0];
    if (normalizeEmail(row.email) !== v.email) return res.status(400).json({ error:'bad_token' });
    // allow restore even after reminder
    res.json({ cart: row.cart_json || [] });
  }catch(e){
    res.status(500).json({ error:'server_error' });
  }
});

let __abandonedWorkerRunning = false;
async function abandonedCartWorkerTick(){
  if (__abandonedWorkerRunning) return;
  __abandonedWorkerRunning = true;
  try{
    if (!(await canSendMarketing())) return;

    const enabled = String(process.env.ABANDONED_WORKER_ENABLED || 'true').toLowerCase() !== 'false';
    if (!enabled) return;

    const ageH = Math.max(1, Number(process.env.ABANDONED_AFTER_HOURS || 24));
    const batch = Math.max(1, Number(process.env.ABANDONED_BATCH || 5));
    const delayMs = Math.max(0, Number(process.env.ABANDONED_DELAY_MS || 900));

    // Lock eligible carts by moving them to 'sending'
    const { rows } = await pool.query(
      `UPDATE abandoned_carts ac
          SET status='sending'
        WHERE ac.id IN (
          SELECT ac2.id
            FROM abandoned_carts ac2
            JOIN email_subscribers s ON s.email = ac2.email AND s.is_subscribed = TRUE
           WHERE ac2.status='open'
             AND ac2.last_seen_at < (now() - ($1::text || ' hours')::interval)
           ORDER BY ac2.last_seen_at ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED
        )
        RETURNING ac.id, ac.email, ac.cart_json`,
      [String(ageH), batch]
    );

    if (!rows.length) return;

    const transport = await makeTransport();
    const from = process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@retro.local';
    const base = (process.env.PUBLIC_BASE_URL || BASE_URL).replace(/\/$/,'');

    for (const r of rows){
      const email = normalizeEmail(r.email);
      const cart = Array.isArray(r.cart_json) ? r.cart_json : [];
      const restoreUrl = `${base}/restore-cart/${makeRestoreCartToken(r.id, email)}`;
      const unsubUrl = `${base}/unsubscribe/${makeUnsubToken(email)}`;

      const lines = cart.slice(0, 8).map(it=>{
        const nm = escapeHtml(String(it.name||''));
        const qty = Number(it.qty||1);
        const sz = it.size ? ` • ${escapeHtml(String(it.size))}` : '';
        return `<li style="margin:6px 0">${nm} <b>×${qty}</b>${sz}</li>`;
      }).join('');

      const bodyHtml = `
        <p>Здравей! Остави продукти в количката си.</p>
        <p style="margin:0 0 8px">Ето какво те чака:</p>
        <ul style="padding-left:18px;margin:0 0 14px">${lines || '<li>Продукти в количката</li>'}</ul>
        <p style="margin:0 0 14px">
          <a href="${escapeHtml(restoreUrl)}" style="display:inline-block;padding:10px 14px;border-radius:12px;background:#0a4d8c;color:#fff;text-decoration:none;font-weight:700">Върни количката</a>
        </p>
        <p style="color:#5b6b8a;font-size:13px;margin:0">Ако линкът не работи, отвори магазина и добави отново продуктите.</p>
      `;

      const subject = 'Напомняне: количката ти те чака 🛒';

      try{
        const html = wrapEmailHtml({ title: subject, bodyHtml, unsubUrl });
        const text = wrapEmailText({ title: subject, bodyText: 'Остави продукти в количката си. Върни я тук: ' + restoreUrl, unsubUrl });
        await transport.sendMail({ from, to: email, subject, html, text });
        await pool.query('UPDATE abandoned_carts SET status=$2, reminded_at=now() WHERE id=$1', [r.id, 'reminded']);
      }catch(err){
        const msg = String(err?.message || err);
        console.error('abandoned email send failed', msg);
        await pool.query('UPDATE abandoned_carts SET status=$2 WHERE id=$1', [r.id, 'open']);
      }

      if (delayMs) await new Promise(r2=>setTimeout(r2, delayMs));
    }
  } finally {
    __abandonedWorkerRunning = false;
  }
}

function startAbandonedCartWorker(){
  const intervalMs = Math.max(10_000, Number(process.env.ABANDONED_WORKER_INTERVAL_MS || 60_000));
  setInterval(()=>{ abandonedCartWorkerTick().catch(()=>{}); }, intervalMs);
}



async function initDb() {
  // Wait for Postgres in Docker (retries)
  async function connectWithRetry(maxAttempts = 30) {
    let lastErr = null;
    for (let i = 1; i <= maxAttempts; i++) {
      try {
        await pool.query('SELECT 1');
        return;
      } catch (e) {
        lastErr = e;
        const ms = Math.min(1000 * i, 8000);
        console.log(`[DB] waiting for postgres... attempt ${i}/${maxAttempts} (${ms}ms)`);
        await new Promise(r => setTimeout(r, ms));
      }
    }
    throw lastErr;
  }

  await connectWithRetry();


  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
  await pool.query(schema);
  // --- v143 migration: category promotions support subcategories ---
  try{
    await pool.query(`ALTER TABLE category_promotions ADD COLUMN IF NOT EXISTS subcategory TEXT`);
    // Update scope check constraint to include 'subcategory'
    await pool.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='category_promotions_scope_check') THEN
          ALTER TABLE category_promotions DROP CONSTRAINT category_promotions_scope_check;
        END IF;
      END $$;
    `);
    await pool.query(`ALTER TABLE category_promotions ADD CONSTRAINT category_promotions_scope_check CHECK (scope IN ('all','category','subcategory'))`);
  }catch(e){
    console.log('[DB] category_promotions subcategory migration skipped/failed:', e.message || e);
  }





  // --- v162 migration: category promotions time window (start_at/end_at) ---
  try{
    await pool.query(`ALTER TABLE category_promotions ADD COLUMN IF NOT EXISTS start_at TIMESTAMPTZ`);
    await pool.query(`ALTER TABLE category_promotions ADD COLUMN IF NOT EXISTS end_at TIMESTAMPTZ`);
    // Backfill start_at for existing rows
    await pool.query(`UPDATE category_promotions SET start_at = COALESCE(start_at, created_at, now())`);
    await pool.query(`ALTER TABLE category_promotions ALTER COLUMN start_at SET NOT NULL`);
    await pool.query(`ALTER TABLE category_promotions ALTER COLUMN start_at SET DEFAULT now()`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_category_promotions_active_window ON category_promotions(is_active, start_at, end_at)');
  }catch(e){
    console.log('[DB] category_promotions time window migration skipped/failed:', e.message || e);
  }

  // --- v140 migration: abandoned carts (cart reminders) ---
  try{
    await pool.query(`
      CREATE TABLE IF NOT EXISTS abandoned_carts (
        id SERIAL PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        cart_json JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', -- open | sending | reminded | converted
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        reminded_at TIMESTAMPTZ,
        converted_order_id INT
      )
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_abandoned_carts_status_seen ON abandoned_carts(status, last_seen_at)');
  }catch(e){
    console.error('[DB] abandoned carts migration failed', e);
  }

  // --- v55 safety migration: older DBs may have users.password (plaintext) instead of users.password_hash ---
  // We migrate in JS so you can keep your existing DB volume without "cannot login" surprises.
  const { rows: uCols } = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema='public' AND table_name='users'`
  );
  const colSet = new Set(uCols.map(r => r.column_name));
  const hasPasswordHash = colSet.has('password_hash');
  const hasPassword = colSet.has('password');

  if (!hasPasswordHash) {
    console.log('[DB] migrating users: adding password_hash');
    await pool.query('ALTER TABLE users ADD COLUMN password_hash TEXT');
  }

  if (hasPassword) {
    // Backfill password_hash from plaintext password if present
    const { rows: plain } = await pool.query(
      `SELECT id, password FROM users WHERE (password_hash IS NULL OR password_hash = '') AND password IS NOT NULL`
    );
    for (const r of plain) {
      const pw = String(r.password || '');
      if (!pw) continue;
      const hash = await bcrypt.hash(pw, 12);
      await pool.query('UPDATE users SET password_hash=$1 WHERE id=$2', [hash, r.id]);
    }
  }

  // ensure admin user
  const adminEmail = 'admin@retro.bg';
  const adminPass = 'admin123';
  const { rows: adminExists } = await pool.query('SELECT id FROM users WHERE email=$1', [adminEmail]);
  if (adminExists.length === 0) {
    const hash = await bcrypt.hash(adminPass, 12);
    await pool.query(
      "INSERT INTO users(email,password_hash,role) VALUES($1,$2,'admin')",
      [adminEmail, hash]
    );
  }


  // --- v61 migration: support multiple product images ---
  // Add products.image_urls (TEXT[]) if missing. Keep image_url as primary/legacy.
  const { rows: pCols } = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema='public' AND table_name='products'`
  );
  const pSet = new Set(pCols.map(r => r.column_name));
  __products_has_image_urls = pSet.has('image_urls');
  if (!__products_has_image_urls) {
    console.log('[DB] migrating products: adding image_urls');
    await pool.query('ALTER TABLE products ADD COLUMN image_urls TEXT[]');
    // backfill from image_url if exists
    await pool.query("UPDATE products SET image_urls = CASE WHEN image_url IS NULL OR image_url='' THEN NULL ELSE ARRAY[image_url] END WHERE image_urls IS NULL");
    __products_has_image_urls = true;
  }

  // --- v206 migration: products trash (soft delete) ---
  try{
    await pool.query('ALTER TABLE products ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
    await pool.query('CREATE INDEX IF NOT EXISTS products_deleted_at_idx ON products(deleted_at)');
  }catch(e){
    console.log('[DB] products deleted_at migration skipped/failed:', e.message || e);
  }


  // --- v76 migration: add tracking number to orders ---
  const { rows: oCols } = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema='public' AND table_name='orders'`
  );
  const oSet = new Set(oCols.map(r => r.column_name));
  if (!oSet.has('tracking_number')) {
    console.log('[DB] migrating orders: adding tracking_number');
    await pool.query('ALTER TABLE orders ADD COLUMN tracking_number TEXT');
  }

  // --- v88 migration: invoice requested flag ---
  if (!oSet.has('invoice_requested')) {
    console.log('[DB] migrating orders: adding invoice_requested');
    await pool.query('ALTER TABLE orders ADD COLUMN invoice_requested BOOLEAN NOT NULL DEFAULT FALSE');
  }
  if (!oSet.has('invoice_number')) {
    console.log('[DB] migrating orders: adding invoice_number');
    await pool.query('ALTER TABLE orders ADD COLUMN invoice_number TEXT');
  }



// --- v90 migration: company settings + invoice counters ---
try{
  // company settings (single row)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS company_settings (
      id SERIAL PRIMARY KEY,
      company_name TEXT,
      bulstat TEXT,
      vat_number TEXT,
      mol TEXT,
      address TEXT,
      city TEXT,
      country TEXT,
      email TEXT,
      phone TEXT,
      bank_name TEXT,
      iban TEXT,
      free_shipping_threshold_cents INT NOT NULL DEFAULT 0
    )
  `);

  // v101: add free shipping threshold if upgrading from older schema
  await pool.query(
    `ALTER TABLE company_settings
       ADD COLUMN IF NOT EXISTS free_shipping_threshold_cents INT NOT NULL DEFAULT 0`
  );

  // v112: optional company logo used in PDF invoices
  await pool.query(
    `ALTER TABLE company_settings
       ADD COLUMN IF NOT EXISTS logo_filename TEXT`
  );

  // v185: MOL (manager) name for invoices
  await pool.query(
    `ALTER TABLE company_settings
       ADD COLUMN IF NOT EXISTS mol TEXT`
  );

  // v225: timestamps used by newer admin editors (safe for older DBs)
  try{ await pool.query('ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now()'); }catch(_e){}
  try{ await pool.query('ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()'); }catch(_e){}
  const { rows: csCount } = await pool.query('SELECT COUNT(*)::int AS c FROM company_settings');
  if ((csCount[0]?.c || 0) === 0) {
    await pool.query('INSERT INTO company_settings(company_name,country) VALUES($1,$2)', ['','България']);
  }

  // If no threshold has been set yet, initialize it to the env default
  if (DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS > 0) {
    await pool.query(
      'UPDATE company_settings SET free_shipping_threshold_cents=$1 WHERE (free_shipping_threshold_cents IS NULL OR free_shipping_threshold_cents=0)',
      [DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS]
    );
  }

  // invoice counters per year
  await pool.query(`
    CREATE TABLE IF NOT EXISTS invoice_counters (
      year INT PRIMARY KEY,
      last_seq INT NOT NULL DEFAULT 0
    )
  `);

  // orders: invoice issued timestamp
  if (!oSet.has('invoice_issued_at')) {
    console.log('[DB] migrating orders: adding invoice_issued_at');
    await pool.query('ALTER TABLE orders ADD COLUMN invoice_issued_at TIMESTAMP');
  }
}catch(e){
  console.error('[DB] company/invoice migration failed', e);
}


// --- v98 migration: promo codes + order discounts ---
try{
  await pool.query(`
    CREATE TABLE IF NOT EXISTS promo_codes (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      discount_percent INT NOT NULL CHECK(discount_percent >= 0 AND discount_percent <= 95),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      starts_at TIMESTAMPTZ,
      ends_at TIMESTAMPTZ,
      usage_limit INT,
      used_count INT NOT NULL DEFAULT 0,
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  // Orders: store promo usage
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS promo_code TEXT');
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_cents INT NOT NULL DEFAULT 0');
  // Buyer company info (optional)
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_is_company BOOLEAN NOT NULL DEFAULT FALSE');
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_company_name TEXT');
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_company_eik TEXT');
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_company_vat TEXT');
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_company_address TEXT');
}catch(e){
  console.error('[DB] promo migration failed', e);
}


// --- v120 migration: store prices in EUR cents (legacy DBs were in BGN cents) ---
// We use a one-time conversion guarded by app_meta.currency.
try{
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_meta (
      k TEXT PRIMARY KEY,
      v TEXT NOT NULL
    )
  `);
  const { rows: cur } = await pool.query(`SELECT v FROM app_meta WHERE k='currency'`);
  const currency = (cur[0]?.v || '').toUpperCase();

  if (currency !== 'EUR') {
    // Convert all money columns from BGN cents -> EUR cents.
    console.log('[DB] migrating currency: converting BGN cents -> EUR cents');

    // Products
    await pool.query(`UPDATE products SET price_cents = ROUND(price_cents::numeric / $1)::int`, [LEGACY_BGN_PER_EUR]);

    // Orders (all monetary columns)
    await pool.query(`
      UPDATE orders
      SET
        shipping_fee_cents = ROUND(shipping_fee_cents::numeric / $1)::int,
        subtotal_cents     = ROUND(subtotal_cents::numeric / $1)::int,
        discount_cents     = ROUND(discount_cents::numeric / $1)::int,
        total_cents        = ROUND(total_cents::numeric / $1)::int
    `, [LEGACY_BGN_PER_EUR]);

    // Order items
    await pool.query(`UPDATE order_items SET unit_price_cents = ROUND(unit_price_cents::numeric / $1)::int`, [LEGACY_BGN_PER_EUR]);

    // Company settings threshold
    await pool.query(`UPDATE company_settings SET free_shipping_threshold_cents = ROUND(free_shipping_threshold_cents::numeric / $1)::int`, [LEGACY_BGN_PER_EUR]);

    await pool.query(`INSERT INTO app_meta(k,v) VALUES('currency','EUR') ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v`);
  }
}catch(e){
  console.error('[DB] currency migration failed', e);
}


// --- v78 migration: CMS pages table + defaults ---
await pool.query(`
  CREATE TABLE IF NOT EXISTS pages (
    id SERIAL PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
`);

// seed default pages if missing
const defaults = [
  { slug:'home', title:'Начална страница', content:'<p class="muted">Тук можеш да редактираш съдържание за началната страница от админ панела.</p>' },
  { slug:'contacts', title:'Контакти', content:'<p><b>Имейл:</b> support@retro.bg<br><b>Тел:</b> 0888 123 456</p>' },
  { slug:'policy', title:'Политика за поверителност', content:'<p class="muted">Добави тук политиката си за поверителност.</p>' },
  { slug:'terms', title:'Общи условия', content:'<p class="muted">Добави тук общите условия.</p>' },
  { slug:'shipping', title:'Доставка &amp; Връщане', content:'<p class="muted">Добави тук условията за доставка и връщане.</p>' },
];
for (const d of defaults) {
  await pool.query(
    `INSERT INTO pages(slug,title,content)
     VALUES($1,$2,$3)
     ON CONFLICT (slug) DO NOTHING`,
    [d.slug, d.title, d.content]
  );
}

  // seed products if empty
  const { rows: countRows } = await pool.query('SELECT COUNT(*)::int AS c FROM products');
  if ((countRows[0]?.c || 0) === 0) {
    await seedProducts();
  }

  // v124: seed categories table from existing products if empty
  try{
    const { rows: catCount } = await pool.query('SELECT COUNT(*)::int AS c FROM categories');
    if ((catCount[0]?.c || 0) === 0) {
      const { rows: cats } = await pool.query('SELECT DISTINCT category FROM products ORDER BY category');
      for(const r of cats){
        if(!r.category) continue;
        await pool.query('INSERT INTO categories(name) VALUES($1) ON CONFLICT (name) DO NOTHING', [r.category]);
      }
    }
  }catch(e){ /* ignore (table may not exist yet in very old DB) */ }


// --- v202 migration: inquiries table (extended in v202) ---
try{
  await pool.query(`
    CREATE TABLE IF NOT EXISTS inquiries (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      name TEXT,
      email TEXT,
      phone TEXT,
      subject TEXT,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new'
    )
  `);
  // Basic index for listing
  await pool.query(`CREATE INDEX IF NOT EXISTS inquiries_created_at_idx ON inquiries(created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS inquiries_status_idx ON inquiries(status)`);

  // v202: extend inquiries with optional image + order intent + consent
  await pool.query(`ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS image_url TEXT`);
  await pool.query(`ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS want_to_order BOOLEAN NOT NULL DEFAULT FALSE`);
  await pool.query(`ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS econt_office TEXT`);
  await pool.query(`ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS agreed BOOLEAN NOT NULL DEFAULT FALSE`);
  await pool.query(`ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`);
  await pool.query(`CREATE INDEX IF NOT EXISTS inquiries_deleted_at_idx ON inquiries(deleted_at)`);

  // v205: reply tracking (optional)
  await pool.query(`ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS replied_subject TEXT`);
  await pool.query(`ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS replied_message TEXT`);
}catch(e){
  console.log('[DB] inquiries migration skipped/failed:', e.message || e);
}

  // --- v221 migration: quality standards (СЗК) + product condition dropdown ---
  try{
    await pool.query(`
      CREATE TABLE IF NOT EXISTS quality_standards (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#339af0',
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_quality_standards_sort ON quality_standards(sort_order, id)');
    // Seed defaults if empty
    const qc = await pool.query('SELECT COUNT(*)::int AS n FROM quality_standards');
    if((qc.rows[0]?.n||0)===0){
      await pool.query(
        `INSERT INTO quality_standards(title,description,color,sort_order) VALUES
         ($1,$2,$3,$4),($5,$6,$7,$8),($9,$10,$11,$12),($13,$14,$15,$16)`,
        [
          'С етикет','Този продукт е нов с етикет, няма следи от употреба.','#2f9e44',10,
          'Отлично','Този продукт няма следи от употреба.','#1c7ed6',20,
          'Много добро','Този артикул е в много добро състояние, може да има следи от употреба като леки драскотини, власинки, оцветяване на материята, липсващ елемент или други.','#e64980',30,
          'Топ находка с недостатък','Този артикул е в добро състояние, но има видим недостатък като липсващ цип или копче или има нужда от гладене или допълнителна поправка, но все още е годен за носене.','#f59f00',40
        ]
      );
    }

    // Patch legacy truncated seed texts (safe idempotent update)
    try{
      await pool.query(
        `UPDATE quality_standards SET description=$1 WHERE title='Много добро' AND (description LIKE '%...%' OR length(description)<80)`,
        ['Този артикул е в много добро състояние, може да има следи от употреба като леки драскотини, власинки, оцветяване на материята, липсващ елемент или други.']
      );
      await pool.query(
        `UPDATE quality_standards SET description=$1 WHERE title='Топ находка с недостатък' AND (description LIKE '%...%' OR length(description)<80)`,
        ['Този артикул е в добро състояние, но има видим недостатък като липсващ цип или копче или има нужда от гладене или допълнителна поправка, но все още е годен за носене.']
      );
    }catch(_e){}
    // Ensure products.condition exists (some older schemas might miss it)
    try{ await pool.query('ALTER TABLE products ADD COLUMN IF NOT EXISTS condition TEXT'); }catch(_e){}

	    // v222: editable intro + size guide rows (stored on company_settings)
	    try{ await pool.query('ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS quality_standards_intro TEXT'); }catch(_e){}
	    try{ await pool.query('ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS size_guide_rows JSONB'); }catch(_e){}
	    // default intro if empty
	    try{
	      await pool.query(
	        `UPDATE company_settings
	         SET quality_standards_intro = COALESCE(NULLIF(TRIM(quality_standards_intro),''), $1)
	         WHERE id = (SELECT id FROM company_settings ORDER BY id ASC LIMIT 1)`,
	        ['Нашите експерти детайлно преглеждат всички получени артикули и определят категорията им.']
	      );
	    }catch(_e){ /* ignore */ }
  }catch(e){
    console.log('[DB] quality standards migration skipped/failed:', e.message || e);
  }


}


async function seedProducts() {
  const seed = [
    // Football (5)
    { sku:'FB-001', name:'Vintage Football Blue', category:'Футбол', price_cents:2147, stock_qty:12, short_desc:'Класическа синя визия', description:'Ретро футболна тениска в синьо. Мека материя, класическа кройка.', tags:['retro','football'], sizes:['S','M','L','XL'], image_url:'' },
    { sku:'FB-002', name:'Red Home 1998', category:'Футбол', price_cents:2301, stock_qty:8, short_desc:'Домакински стил', description:'Домакински ретро дизайн с червени акценти.', tags:['retro','home'], sizes:['S','M','L','XL'], image_url:'' },
    { sku:'FB-003', name:'Away White Clean', category:'Футбол', price_cents:1994, stock_qty:15, short_desc:'Изчистено бяло', description:'Гостуваща тениска в бяло – много универсална.', tags:['away'], sizes:['S','M','L','XL'], image_url:'' },
    { sku:'FB-004', name:'Green Third Kit', category:'Футбол', price_cents:2250, stock_qty:6, short_desc:'Трети екип зелено', description:'Ярък green third kit, лимитирана наличност.', tags:['limited'], sizes:['M','L','XL'], image_url:'' },
    { sku:'FB-005', name:'Striped Classic', category:'Футбол', price_cents:2352, stock_qty:10, short_desc:'Ретро райета', description:'Класически райета, ретро настроение.', tags:['stripes'], sizes:['S','M','L','XL'], image_url:'' },

    // Basketball (5)
    { sku:'BB-001', name:'90s Dunk', category:'Баскетбол', price_cents:2505, stock_qty:9, short_desc:'90s vibe', description:'Баскетболна тениска – 90s street vibe.', tags:['basket'], sizes:['M','L','XL'], image_url:'' },
    { sku:'BB-002', name:'Hoops Navy', category:'Баскетбол', price_cents:2403, stock_qty:11, short_desc:'Тъмно синьо', description:'Hoops navy с ретро шрифт.', tags:['navy'], sizes:['S','M','L','XL'], image_url:'' },
    { sku:'BB-003', name:'City Lights', category:'Баскетбол', price_cents:2659, stock_qty:5, short_desc:'Градски стил', description:'City edition дизайн.', tags:['city'], sizes:['M','L','XL'], image_url:'' },
    { sku:'BB-004', name:'Retro Court', category:'Баскетбол', price_cents:2454, stock_qty:7, short_desc:'Корт класика', description:'Изчистен корт дизайн.', tags:['court'], sizes:['S','M','L'], image_url:'' },
    { sku:'BB-005', name:'All Star Throwback', category:'Баскетбол', price_cents:2761, stock_qty:4, short_desc:'Throwback', description:'All star throwback – топ продукт.', tags:['allstar'], sizes:['M','L','XL'], image_url:'' },

    // Streetwear (6)
    { sku:'SW-001', name:'Retro Wave', category:'Streetwear', price_cents:1994, stock_qty:25, short_desc:'Вълна в синьо', description:'Retro wave – синьо/бяло, супер продаваемо.', tags:['wave'], sizes:['S','M','L','XL'], image_url:'' },
    { sku:'SW-002', name:'Oldschool Black Print', category:'Streetwear', price_cents:2301, stock_qty:18, short_desc:'Oldschool принт', description:'Oldschool принт с ретро типография.', tags:['oldschool'], sizes:['S','M','L','XL'], image_url:'' },
    { sku:'SW-003', name:'Minimal Blue', category:'Streetwear', price_cents:1841, stock_qty:30, short_desc:'Минималистично', description:'Минималистична синя линия, ежедневна.', tags:['minimal'], sizes:['S','M','L','XL'], image_url:'' },
    { sku:'SW-004', name:'Pixel Retro', category:'Streetwear', price_cents:2096, stock_qty:16, short_desc:'Пиксел ретро', description:'Пиксел арт – ретро геймърско настроение.', tags:['pixel'], sizes:['M','L','XL'], image_url:'' },
    { sku:'SW-005', name:'Blue Logo Tee', category:'Streetwear', price_cents:1738, stock_qty:22, short_desc:'Лого в синьо', description:'Лого тениска, чист дизайн.', tags:['logo'], sizes:['S','M','L','XL'], image_url:'' },
    { sku:'SW-006', name:'Retro Gradient', category:'Streetwear', price_cents:2199, stock_qty:12, short_desc:'Градиент', description:'Градиент синьо, модерен ретро стил.', tags:['gradient'], sizes:['S','M','L','XL'], image_url:'' },

    // Others (4)
    { sku:'OT-001', name:'Retro Tote Bag', category:'Други', price_cents:971, stock_qty:40, short_desc:'Платнена чанта', description:'Платнена ретро чанта.', tags:['bag'], sizes:['ONE'], image_url:'' },
    { sku:'OT-002', name:'Sticker Pack', category:'Други', price_cents:460, stock_qty:100, short_desc:'Стикери', description:'Пакет стикери ретро.', tags:['stickers'], sizes:['ONE'], image_url:'' },
    { sku:'OT-003', name:'Cap Blue', category:'Други', price_cents:1278, stock_qty:35, short_desc:'Шапка синя', description:'Синя шапка, бродирано лого.', tags:['cap'], sizes:['ONE'], image_url:'' },
    { sku:'OT-004', name:'Retro Poster', category:'Други', price_cents:767, stock_qty:50, short_desc:'Постер', description:'Постер ретро колекция.', tags:['poster'], sizes:['A2'], image_url:'' }
  ];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const p of seed) {
      await client.query(
        `INSERT INTO products(sku,name,category,price_cents,short_desc,description,tags,sizes,stock_qty,image_url,is_active)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)
         ON CONFLICT (sku) DO NOTHING`,
        [
          p.sku, p.name, p.category, p.price_cents,
          p.short_desc, p.description,
          p.tags || null, p.sizes || ['M','L'],
          p.stock_qty, p.image_url || null
        ]
      );
    }
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}


// CMS Pages (public list)
app.get('/api/pages', async (_req, res) => {
  const q = await pool.query('SELECT id,slug,title,updated_at FROM pages ORDER BY title ASC, id ASC');
  res.json(q.rows);
});

// CMS Pages (public)
app.get('/api/pages/:slug', async (req, res) => {
  const slug = safeText(req.params.slug, 80).toLowerCase();
  if (!slug) return res.status(400).json({ error: 'bad_slug' });
  const q = await pool.query('SELECT id,slug,title,content,updated_at FROM pages WHERE slug=$1', [slug]);
  if (q.rows.length === 0) return res.status(404).json({ error: 'not_found' });
  res.json(q.rows[0]);
});

// CMS Pages (admin)
app.get('/api/admin/pages', authOptional, authRequired, adminRequired, async (_req, res) => {
  const q = await pool.query('SELECT id,slug,title,content,updated_at FROM pages ORDER BY updated_at DESC, id DESC');
  res.json(q.rows);
});

app.post('/api/admin/pages', authOptional, authRequired, adminRequired, async (req, res) => {
  const b = req.body || {};
  const id = b.id ? Number(b.id) : null;
  const slug = safeText(b.slug, 80).toLowerCase();
  const title = safeText(b.title, 200);
  const content = safeText(b.content, 20000);
  if (!slug || !title || !content) return res.status(400).json({ error: 'bad_input' });

  try {
    if (id) {
      await pool.query(
        'UPDATE pages SET slug=$1, title=$2, content=$3, updated_at=now() WHERE id=$4',
        [slug, title, content, id]
      );
    } else {
      await pool.query(
        'INSERT INTO pages(slug,title,content) VALUES($1,$2,$3)',
        [slug, title, content]
      );
    }
    res.json({ ok:true });
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    if (msg.toLowerCase().includes('duplicate') || msg.toLowerCase().includes('unique')) {
      return res.status(409).json({ error: 'slug_taken' });
    }
    console.error(e);
    res.status(500).json({ error: 'server_error' });
  }
});

app.delete('/api/admin/pages/:id', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id || 0);
  if (!id) return res.status(400).json({ error:'bad_id' });
  await pool.query('DELETE FROM pages WHERE id=$1', [id]);
  res.json({ ok:true });
});


//
// Company settings (admin)
//
app.get('/api/admin/company-settings', authOptional, authRequired, adminRequired, async (req,res)=>{
  try{
    const r = await pool.query('SELECT * FROM company_settings ORDER BY id ASC LIMIT 1');
    const row = r.rows[0] || {};
    // Convenience URL for logo preview (uploads are served statically)
    if (row.logo_filename) row.logo_url = '/uploads/' + String(row.logo_filename);
    // Ensure the frontend always gets a numeric threshold
    if (row.free_shipping_threshold_cents == null) {
      row.free_shipping_threshold_cents = await getFreeShippingThresholdCents(pool);
    }
    res.json(row);
  }catch(e){
    console.error(e);
    res.status(500).json({ error: 'cannot_load_company_settings' });
  }
});

app.post('/api/admin/company-settings', authOptional, authRequired, adminRequired, async (req,res)=>{
  try{
    const c = req.body || {};
    const thrIn = Number(
      c.free_shipping_threshold_lv != null
        ? c.free_shipping_threshold_lv
        : c.free_shipping_threshold_cents
    );
    const thrCents = Number.isFinite(thrIn)
      ? (thrIn > 1000 ? Math.round(thrIn) : Math.round(thrIn * 100)) // allow LV input
      : null;
    const thrFinal = thrCents == null ? null : Math.max(0, thrCents);

    // Ensure one row exists
    const r = await pool.query('SELECT id FROM company_settings ORDER BY id ASC LIMIT 1');
    const payload = {
      company_name: (c.company_name||'').toString(),
      bulstat: (c.bulstat||'').toString(),
      vat_number: (c.vat_number||'').toString(),
      mol: (c.mol||'').toString(),
      address: (c.address||'').toString(),
      city: (c.city||'').toString(),
      country: (c.country||'България').toString(),
      email: (c.email||'').toString(),
      phone: (c.phone||'').toString(),
      bank_name: (c.bank_name||'').toString(),
      iban: (c.iban||'').toString(),
    };

    if (r.rowCount === 0) {
      await pool.query(
        `INSERT INTO company_settings(
          company_name, bulstat, vat_number, mol,
          address, city, country, email, phone,
          bank_name, iban, free_shipping_threshold_cents
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          payload.company_name, payload.bulstat, payload.vat_number, payload.mol,
          payload.address, payload.city, payload.country, payload.email, payload.phone,
          payload.bank_name, payload.iban,
          (thrFinal==null?DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS:thrFinal)
        ]
    
      );
    } else {
      await pool.query(
        `UPDATE company_settings
           SET company_name=$1, bulstat=$2, vat_number=$3, mol=$4,
               address=$5, city=$6, country=$7, email=$8, phone=$9,
               bank_name=$10, iban=$11,
               free_shipping_threshold_cents=COALESCE($12, free_shipping_threshold_cents)
         WHERE id=$13`,
        [
          payload.company_name, payload.bulstat, payload.vat_number, payload.mol,
          payload.address, payload.city, payload.country, payload.email, payload.phone,
          payload.bank_name, payload.iban,
          thrFinal,
          r.rows[0].id
        ]
      );

    }

    // refresh cache immediately
    __freeShipThresholdCache = {
      value: (thrFinal==null?await getFreeShippingThresholdCents(pool):thrFinal),
      ts: Date.now()
    };
    res.json({ ok:true });
  }catch(e){
    console.error(e);
    res.status(500).json({ error: 'cannot_save_company_settings' });
  }
});

// Upload / remove company logo (admin)
// Stored in /uploads and referenced in company_settings.logo_filename
app.post('/api/admin/company-logo', authOptional, authRequired, adminRequired, upload.single('logo'), async (req, res) => {
  try{
    if (!req.file || !req.file.filename) return res.status(400).json({ error:'no_file' });
    const filename = String(req.file.filename);

    // Ensure one row exists
    const r = await pool.query('SELECT id, logo_filename FROM company_settings ORDER BY id ASC LIMIT 1');
    if (r.rowCount === 0) {
      await pool.query('INSERT INTO company_settings(company_name,country,logo_filename) VALUES($1,$2,$3)', ['','България', filename]);
      return res.json({ ok:true, logo_url: '/uploads/' + filename });
    }
    const prev = String(r.rows[0]?.logo_filename || '').trim();
    await pool.query('UPDATE company_settings SET logo_filename=$1 WHERE id=$2', [filename, r.rows[0].id]);

    // Best-effort cleanup of previous logo (do NOT fail request)
    try{
      if (prev && prev !== filename) {
        const prevPath = path.join(uploadsDir, prev);
        if (fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
      }
    }catch(_e){}

    res.json({ ok:true, logo_url: '/uploads/' + filename });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'cannot_save_logo' });
  }
});

app.delete('/api/admin/company-logo', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    const r = await pool.query('SELECT id, logo_filename FROM company_settings ORDER BY id ASC LIMIT 1');
    if (r.rowCount === 0) return res.json({ ok:true });
    const prev = String(r.rows[0]?.logo_filename || '').trim();
    await pool.query('UPDATE company_settings SET logo_filename=NULL WHERE id=$1', [r.rows[0].id]);
    try{
      if (prev) {
        const prevPath = path.join(uploadsDir, prev);
        if (fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
      }
    }catch(_e){}
    res.json({ ok:true });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'cannot_delete_logo' });
  }
});


//
// Promo codes
//
app.get('/api/promo/active', async (_req, res) => {
  try{
    const p = await getActivePromo(pool);
    if (!p) return res.json({ active:false });
    res.json({ active:true, code: p.code, discount_percent: p.discount_percent, note: p.note || null });
  }catch(e){
    console.error('[promo] active failed', e);
    res.status(500).json({ active:false });
  }
});

app.post('/api/promo/validate', async (req, res) => {
  const b = req.body || {};
  const code = normPromo(b.code);
  const payment_method = String(b.payment_method || 'cod');
  const subtotal_cents = Math.max(0, Number(b.subtotal_cents || 0));
  if (!code) return res.status(400).json({ error:'bad_code' });

  // For Stripe card checkout we keep it simple to avoid Stripe coupon complexity.
  if (payment_method === 'card') return res.status(400).json({ error:'promo_not_supported_for_card' });

  try{
    const q = await pool.query(
      `SELECT id, code, discount_percent, note
         FROM promo_codes
        WHERE code=$1 AND active=TRUE
          AND (starts_at IS NULL OR starts_at <= now())
          AND (ends_at IS NULL OR ends_at >= now())
          AND (usage_limit IS NULL OR used_count < usage_limit)
        LIMIT 1`,
      [code]
    );
    if (q.rowCount === 0) return res.status(404).json({ error:'promo_invalid' });
    const p = q.rows[0];
    const discount_cents = Math.round(subtotal_cents * (Number(p.discount_percent || 0) / 100));
    res.json({ ok:true, code:p.code, discount_percent:p.discount_percent, discount_cents, note:p.note||null });
  }catch(e){
    console.error('[promo] validate failed', e);
    res.status(500).json({ error:'server_error' });
  }
});

// Admin promo CRUD
app.get('/api/admin/promo-codes', authOptional, authRequired, adminRequired, async (_req, res) => {
  const q = await pool.query(
    `SELECT id, code, discount_percent, active, starts_at, ends_at, usage_limit, used_count, note, created_at, updated_at
       FROM promo_codes
      ORDER BY updated_at DESC, id DESC`
  );
  res.json(q.rows);
});

app.post('/api/admin/promo-codes', authOptional, authRequired, adminRequired, async (req, res) => {
  const b = req.body || {};
  const id = b.id ? Number(b.id) : null;
  const code = normPromo(b.code);
  const discount_percent = Math.max(0, Math.min(95, Number(b.discount_percent || 0)));
  const active = (b.active === false) ? false : true;
  const starts_at = b.starts_at ? String(b.starts_at) : null;
  const ends_at = b.ends_at ? String(b.ends_at) : null;
  const usage_limit = (b.usage_limit === '' || b.usage_limit === null || typeof b.usage_limit === 'undefined') ? null : Math.max(1, Number(b.usage_limit || 0));
  const note = b.note ? safeText(b.note, 240) : null;

  if (!code || !isFinite(discount_percent)) return res.status(400).json({ error:'bad_input' });

  try{
    if (id) {
      await pool.query(
        `UPDATE promo_codes
            SET code=$1, discount_percent=$2, active=$3, starts_at=$4, ends_at=$5, usage_limit=$6, note=$7, updated_at=now()
          WHERE id=$8`,
        [code, discount_percent, active, starts_at, ends_at, usage_limit, note, id]
      );
    } else {
      await pool.query(
        `INSERT INTO promo_codes(code,discount_percent,active,starts_at,ends_at,usage_limit,note)
         VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [code, discount_percent, active, starts_at, ends_at, usage_limit, note]
      );
    }
    res.json({ ok:true });
  }catch(e){
    const msg = String(e && e.message ? e.message : e);
    if (msg.toLowerCase().includes('duplicate') || msg.toLowerCase().includes('unique')) {
      return res.status(409).json({ error:'code_taken' });
    }
    console.error('[promo] admin save failed', e);
    res.status(500).json({ error:'server_error' });
  }
});

app.delete('/api/admin/promo-codes/:id', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id || 0);
  if (!id) return res.status(400).json({ error:'bad_id' });
  await pool.query('DELETE FROM promo_codes WHERE id=$1', [id]);
  res.json({ ok:true });
});

// Admin: category promotions (automatic discounts)
app.get('/api/admin/category-promotions', authOptional, authRequired, adminRequired, async (req,res)=>{
  try{
    const { rows } = await pool.query(
      `SELECT id, scope, category, percent, is_active, start_at, end_at, created_at, updated_at
         FROM category_promotions
        ORDER BY is_active DESC, scope ASC, category ASC, id DESC`
    );
    res.json(rows);
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});

app.post('/api/admin/category-promotions', authOptional, authRequired, adminRequired, async (req,res)=>{
  const scope = String(req.body?.scope || '').toLowerCase();
  const category = safeText(req.body?.category || '', 80);
  const subcategory = safeText(req.body?.subcategory || '', 80);
  const percent = Math.max(0, Math.min(90, Number(req.body?.percent || 0)));
  const is_active = (req.body?.is_active === false) ? false : true;

  const start_at = req.body?.start_at ? new Date(req.body.start_at) : new Date();
  const end_at = req.body?.end_at ? new Date(req.body.end_at) : null;

  if(scope !== 'all' && scope !== 'category' && scope !== 'subcategory') return res.status(400).json({ error:'bad_scope' });
  if(scope === 'category' && !category) return res.status(400).json({ error:'bad_category' });
  if(scope === 'subcategory' && (!category || !subcategory)) return res.status(400).json({ error:'bad_subcategory' });
  if(percent <= 0 || percent > 90) return res.status(400).json({ error:'bad_percent' });
  if(!(start_at instanceof Date) || isNaN(start_at.getTime())) return res.status(400).json({ error:'bad_start' });
  if(end_at && (!(end_at instanceof Date) || isNaN(end_at.getTime()))) return res.status(400).json({ error:'bad_end' });
  if(end_at && end_at.getTime() <= start_at.getTime()) return res.status(400).json({ error:'bad_range' });

  const client = await pool.connect();
  try{
    await client.query('BEGIN');

    if(is_active){
      if(scope === 'all'){
        await client.query(`UPDATE category_promotions SET is_active=FALSE WHERE scope='all' AND is_active=TRUE`);
      }else if(scope === 'category'){
        await client.query(`UPDATE category_promotions SET is_active=FALSE WHERE scope='category' AND category=$1 AND is_active=TRUE`, [category]);
      }else if(scope === 'subcategory'){
        // Best-effort: if the column doesn't exist, we'll just not auto-deactivate
        try{
          await client.query(
            `UPDATE category_promotions SET is_active=FALSE WHERE scope='subcategory' AND category=$1 AND subcategory=$2 AND is_active=TRUE`,
            [category, subcategory]
          );
        }catch(_e){}
      }
    }

    const baseVals = [scope, (scope==='all'?null:category), percent, is_active];
    // Try most complete insert first
    let rows;
    try{
      const r = await client.query(
        `INSERT INTO category_promotions(scope, category, percent, is_active, subcategory, start_at, end_at)
         VALUES($1,$2,$3,$4,$5,$6,$7)
         RETURNING *`,
        [...baseVals, (scope==='subcategory'?subcategory:null), start_at.toISOString(), (end_at ? end_at.toISOString() : null)]
      );
      rows = r.rows;
    }catch(e1){
      // Fallback: without time window columns
      try{
        const r = await client.query(
          `INSERT INTO category_promotions(scope, category, percent, is_active, subcategory)
           VALUES($1,$2,$3,$4,$5)
           RETURNING *`,
          [...baseVals, (scope==='subcategory'?subcategory:null)]
        );
        rows = r.rows;
      }catch(e2){
        // Fallback: legacy without subcategory column
        const r = await client.query(
          `INSERT INTO category_promotions(scope, category, percent, is_active)
           VALUES($1,$2,$3,$4)
           RETURNING *`,
          baseVals
        );
        rows = r.rows;
      }
    }

    await client.query('COMMIT');
    res.json((rows && rows[0]) ? rows[0] : {});
  }catch(e){
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error:'failed' });
  }finally{
    client.release();
  }
});

app.delete('/api/admin/category-promotions/:id', authOptional, authRequired, adminRequired, async (req,res)=>{
  const id = Number(req.params.id);
  if(!id) return res.status(400).json({ error:'bad_id' });
  try{
    await pool.query(`DELETE FROM category_promotions WHERE id=$1`, [id]);
    res.json({ ok:true });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});

// Public: active category promotions
app.get('/api/category-promotions/active', async (req,res)=>{
  try{
    const promo = await getActiveCategoryPromotions(pool);
    res.json({
      all_percent: promo.all_percent,
      by_category: Object.fromEntries(promo.by_category.entries()),
      by_subcategory: Object.fromEntries(promo.by_subcategory.entries())
    });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});



// Health/config

// Public: categories (nested with subcategories)
app.get('/api/categories', async (req, res) => {
  try{
    const { rows: cats } = await pool.query(
      `SELECT id,name,sort_order,is_active FROM categories WHERE is_active=TRUE ORDER BY sort_order ASC, name ASC`
    );
    const { rows: subs } = await pool.query(
      `SELECT id,category_id,name,sort_order FROM subcategories ORDER BY sort_order ASC, name ASC`
    );
    const byCat = new Map();
    for(const c of cats){ byCat.set(c.id, { id:c.id, name:c.name, subcategories:[] }); }
    for(const s of subs){
      const c = byCat.get(s.category_id);
      if(c) c.subcategories.push({ id:s.id, name:s.name });
    }
    res.json(Array.from(byCat.values()));
  }catch(e){
    console.error(e);
    res.json([]);
  }
});

// Admin: categories CRUD (nested)
app.get('/api/admin/categories', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    const { rows: cats } = await pool.query(`SELECT id,name,sort_order,is_active FROM categories ORDER BY sort_order ASC, name ASC`);
    const { rows: subs } = await pool.query(`SELECT id,category_id,name,sort_order FROM subcategories ORDER BY sort_order ASC, name ASC`);
    const byCat = new Map();
    for(const c of cats){ byCat.set(c.id, { id:c.id, name:c.name, subcategories:[] }); }
    for(const s of subs){
      const c = byCat.get(s.category_id);
      if(c) c.subcategories.push({ id:s.id, name:s.name });
    }
    res.json(Array.from(byCat.values()));
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});

app.post('/api/admin/categories', authOptional, authRequired, adminRequired, async (req,res)=>{
  const name = safeText(req.body?.name, 80);
  if(!name) return res.status(400).json({ error:'bad_input' });
  try{
    const { rows } = await pool.query(`INSERT INTO categories(name) VALUES($1) RETURNING id`, [name]);
    res.json({ ok:true, id: rows[0].id });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});
app.put('/api/admin/categories/:id', authOptional, authRequired, adminRequired, async (req,res)=>{
  const id = Number(req.params.id);
  const name = safeText(req.body?.name, 80);
  if(!id || !name) return res.status(400).json({ error:'bad_input' });
  try{
    await pool.query(`UPDATE categories SET name=$1 WHERE id=$2`, [name,id]);
    // keep products.category text consistent if same as old? (best-effort)
    res.json({ ok:true });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});
app.delete('/api/admin/categories/:id', authOptional, authRequired, adminRequired, async (req,res)=>{
  const id = Number(req.params.id);
  if(!id) return res.status(400).json({ error:'bad_input' });
  try{
    await pool.query(`DELETE FROM categories WHERE id=$1`, [id]);
    res.json({ ok:true });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});

app.post('/api/admin/categories/:id/subcategories', authOptional, authRequired, adminRequired, async (req,res)=>{
  const category_id = Number(req.params.id);
  const name = safeText(req.body?.name, 80);
  if(!category_id || !name) return res.status(400).json({ error:'bad_input' });
  try{
    const { rows } = await pool.query(
      `INSERT INTO subcategories(category_id,name) VALUES($1,$2) RETURNING id`,
      [category_id,name]
    );
    res.json({ ok:true, id: rows[0].id });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});
app.put('/api/admin/subcategories/:id', authOptional, authRequired, adminRequired, async (req,res)=>{
  const id = Number(req.params.id);
  const name = safeText(req.body?.name, 80);
  if(!id || !name) return res.status(400).json({ error:'bad_input' });
  try{
    await pool.query(`UPDATE subcategories SET name=$1 WHERE id=$2`, [name,id]);
    res.json({ ok:true });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});
app.delete('/api/admin/subcategories/:id', authOptional, authRequired, adminRequired, async (req,res)=>{
  const id = Number(req.params.id);
  if(!id) return res.status(400).json({ error:'bad_input' });
  try{
    await pool.query(`DELETE FROM subcategories WHERE id=$1`, [id]);
    res.json({ ok:true });
  }catch(e){
    console.error(e);
    res.status(500).json({ error:'failed' });
  }
});

app.get('/api/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); } catch (e) { return res.status(500).json({ ok:false }); }
  res.json({ ok:true });
});
app.get('/api/config', (_req, res) => {
  res.json({
    stripeEnabled: stripeEnabled && !!STRIPE_PUBLISHABLE_KEY,
    stripePublishableKey: STRIPE_PUBLISHABLE_KEY ? 'set' : ''
  });
});

// AUTH
app.post('/api/auth/register', async (req, res) => {
  const email = safeText(req.body.email, 200).toLowerCase();
  const password = String(req.body.password || '');
  if (!email || password.length < 6) return res.status(400).json({ error: 'bad_input' });

  const hash = await bcrypt.hash(password, 12);
  try {
    const q = await pool.query(
      "INSERT INTO users(email,password_hash,role) VALUES($1,$2,'user') RETURNING id,email,role",
      [email, hash]
    );
    const user = q.rows[0];
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user });
  } catch (e) {
    if (String(e).toLowerCase().includes('unique')) return res.status(409).json({ error: 'email_taken' });
    res.status(500).json({ error: 'server_error' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const email = safeText(req.body.email, 200).toLowerCase();
  const password = String(req.body.password || '');
  const q = await pool.query('SELECT id,email,role,password_hash FROM users WHERE email=$1', [email]);
  const u = q.rows[0];
  if (!u) return res.status(401).json({ error: 'bad_credentials' });

  const ok = await bcrypt.compare(password, u.password_hash);
  if (!ok) return res.status(401).json({ error: 'bad_credentials' });

  const token = jwt.sign({ id: u.id, email: u.email, role: u.role }, JWT_SECRET, { expiresIn: '7d' });
  // Also set token as HttpOnly cookie so admin actions work even if localStorage is blocked/cleared.
  res.cookie('rt_token', token, { httpOnly: true, sameSite: 'lax', maxAge: 7*24*60*60*1000 });
  res.json({ token, user: { id: u.id, email: u.email, role: u.role } });
});

// Convenience endpoint: validate token and return user
app.get('/api/auth/me', authOptional, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  res.json({ user: req.user });
});

// Customer profile (Account panel)
app.get('/api/me/profile', authOptional, authRequired, async (req, res) => {
  const q = await pool.query(
    `SELECT full_name, phone, city, address, notes, updated_at
     FROM user_profiles WHERE user_id=$1`,
    [req.user.id]
  );
  res.json(q.rows[0] || { full_name: '', phone: '', city: '', address: '', notes: '' });
});

app.post('/api/me/profile', authOptional, authRequired, async (req, res) => {
  const b = req.body || {};
  const full_name = safeText(b.full_name, 200);
  const phone = safeText(b.phone, 80);
  const city = safeText(b.city, 120);
  const address = safeText(b.address, 400);
  const notes = safeText(b.notes, 1000);

  await pool.query(
    `INSERT INTO user_profiles(user_id, full_name, phone, city, address, notes, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6, now())
     ON CONFLICT (user_id) DO UPDATE
       SET full_name=EXCLUDED.full_name,
           phone=EXCLUDED.phone,
           city=EXCLUDED.city,
           address=EXCLUDED.address,
           notes=EXCLUDED.notes,
           updated_at=now()`,
    [req.user.id, full_name, phone, city, address, notes]
  );

  res.json({ ok: true });
});

// Products
app.get('/api/products', async (_req, res) => {
  try{
    // Prefer doing the promotion matching in SQL using lower(trim()) so it works even if JS-side mapping breaks.
    // Fallback gracefully for older schemas.
    let rows = null;

    // Variant A: schema with start_at/end_at + subcategory
    try{
      const q = await pool.query(`
        SELECT p.*,
               COALESCE((
                 SELECT MAX(cp.percent)
                   FROM category_promotions cp
                  WHERE cp.is_active = TRUE
                    AND (cp.start_at IS NULL OR cp.start_at <= now())
                    AND (cp.end_at IS NULL OR cp.end_at > now())
                    AND (
                      cp.scope = 'all'
                      OR (cp.scope = 'category' AND lower(trim(cp.category)) = lower(trim(p.category)))
                      OR (
                        cp.scope = 'subcategory'
                        AND lower(trim(cp.category)) = lower(trim(p.category))
                        AND lower(trim(cp.subcategory)) = lower(trim(COALESCE(p.subcategory,'')))
                      )
                    )
               ), 0) AS promo_percent_calc
          FROM products p
         WHERE p.is_active = TRUE AND p.deleted_at IS NULL
         ORDER BY p.id DESC
      `);
      rows = q.rows;
    }catch(e1){
      // Variant B: no start_at/end_at columns
      try{
        const q = await pool.query(`
          SELECT p.*,
                 COALESCE((
                   SELECT MAX(cp.percent)
                     FROM category_promotions cp
                    WHERE cp.is_active = TRUE
                      AND (
                        cp.scope = 'all'
                        OR (cp.scope = 'category' AND lower(trim(cp.category)) = lower(trim(p.category)))
                        OR (
                          cp.scope = 'subcategory'
                          AND lower(trim(cp.category)) = lower(trim(p.category))
                          AND lower(trim(cp.subcategory)) = lower(trim(COALESCE(p.subcategory,'')))
                        )
                      )
                 ), 0) AS promo_percent_calc
            FROM products p
           WHERE p.is_active = TRUE AND p.deleted_at IS NULL
           ORDER BY p.id DESC
        `);
        rows = q.rows;
      }catch(e2){
        // Variant C: legacy schema without subcategory column
        const q = await pool.query(`
          SELECT p.*,
                 COALESCE((
                   SELECT MAX(cp.percent)
                     FROM category_promotions cp
                    WHERE cp.is_active = TRUE
                      AND (
                        cp.scope = 'all'
                        OR (cp.scope = 'category' AND lower(trim(cp.category)) = lower(trim(p.category)))
                      )
                 ), 0) AS promo_percent_calc
            FROM products p
           WHERE p.is_active = TRUE AND p.deleted_at IS NULL
           ORDER BY p.id DESC
        `);
        rows = q.rows;
      }
    }

    const out = (rows||[]).map(p=>{
      const base = Number(p.price_cents||0);
      const pct = Math.max(0, Math.min(90, Number(p.promo_percent_calc||0)));
      const finalCents = pct ? Math.max(0, Math.round(base * (100 - pct) / 100)) : base;
      const o = { ...p, promo_percent: pct, price_final_cents: finalCents };
      delete o.promo_percent_calc;
      return o;
    });

    res.json(out);
  }catch(e){
    console.error(e);
    // Absolute fallback: return plain products without promo
    try{
      const q = await pool.query('SELECT * FROM products WHERE is_active=true AND deleted_at IS NULL ORDER BY id DESC');
      res.json(q.rows);
    }catch(_e2){
      res.status(500).json({ error:'failed' });
    }
  }
});

// --- v27 product by id ---
app.get("/api/products/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (Number.isNaN(id)) return res.status(400).json({ error: "bad id" });
    const r = await pool.query("SELECT * FROM products WHERE id=$1 AND deleted_at IS NULL", [id]);
    if (!r.rows.length) return res.status(404).json({ error: "not found" });
    res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server error" });
  }
});

// Маркирай поръчка като "некоректна"
app.post('/api/admin/orders/:id/flag', authOptional, authRequired, adminRequired, async (req, res) => {
  const orderId = Number(req.params.id);
  const reason = (req.body && req.body.reason ? String(req.body.reason) : '').trim() || null;

  if (!Number.isFinite(orderId) || orderId <= 0) return res.status(400).json({ error: 'bad_order_id' });

  // upsert (unique order_id)
  await pool.query(
    `INSERT INTO incorrect_orders (order_id, reason)
     VALUES ($1, $2)
     ON CONFLICT (order_id) DO UPDATE SET reason = EXCLUDED.reason, created_at = NOW()`,
    [orderId, reason]
  );
  res.json({ ok: true });
});

// Премахни маркировката "некоректна"
app.delete('/api/admin/orders/:id/flag', authOptional, authRequired, adminRequired, async (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isFinite(orderId) || orderId <= 0) return res.status(400).json({ error: 'bad_order_id' });
  await pool.query(`DELETE FROM incorrect_orders WHERE order_id = $1`, [orderId]);
  res.json({ ok: true });
});

// Проверка дали клиентът има история с некоректни поръчки (по имейл / телефон / име+адрес)
// Връща: { has_history: boolean, matched_on: string[], matches: [{order_id, created_at, reason, matched_on: string[]}] }
app.get('/api/admin/orders/:id/incorrect-history', authOptional, authRequired, adminRequired, async (req, res) => {
  try {
    const orderId = Number(req.params.id);
    if (!Number.isFinite(orderId) || orderId <= 0) return res.status(400).json({ error: 'bad_order_id' });

    const curQ = await pool.query(
      `SELECT id, customer_email, customer_phone_norm, customer_name, shipping_address
       FROM orders WHERE id=$1`,
      [orderId]
    );
    if (!curQ.rows.length) return res.status(404).json({ error: 'not_found' });
    const cur = curQ.rows[0];

    // Normalization is done in SQL to keep matching logic consistent.
    const matchesQ = await pool.query(
      `WITH cur AS (
         SELECT
           $1::int AS id,
           lower(trim(coalesce($2,''))) AS email_norm,
           regexp_replace(coalesce($3,''), '\\D', '', 'g') AS phone_norm,
           lower(regexp_replace(trim(coalesce($4,'')), '\\s+', ' ', 'g')) AS name_norm,
           lower(regexp_replace(trim(coalesce($5,'')), '\\s+', ' ', 'g')) AS addr_norm
       )
       SELECT
         o2.id AS order_id,
         io.created_at,
         io.reason,
         ARRAY_REMOVE(ARRAY[
           CASE WHEN (cur.email_norm <> '' AND lower(trim(coalesce(o2.customer_email,''))) = cur.email_norm) THEN 'email' END,
           CASE WHEN (cur.phone_norm <> '' AND regexp_replace(coalesce(o2.customer_phone_norm,''), '\\D', '', 'g') = cur.phone_norm) THEN 'phone' END,
           CASE WHEN (cur.name_norm <> '' AND cur.addr_norm <> '' AND
                      lower(regexp_replace(trim(coalesce(o2.customer_name,'')), '\\s+', ' ', 'g')) = cur.name_norm AND
                      lower(regexp_replace(trim(coalesce(o2.shipping_address,'')), '\\s+', ' ', 'g')) = cur.addr_norm
                 ) THEN 'name+address' END
         ], NULL) AS matched_on
       FROM cur
       JOIN incorrect_orders io ON true
       JOIN orders o2 ON o2.id = io.order_id
       WHERE o2.id <> cur.id
         AND (
           (cur.email_norm <> '' AND lower(trim(coalesce(o2.customer_email,''))) = cur.email_norm)
           OR (cur.phone_norm <> '' AND regexp_replace(coalesce(o2.customer_phone_norm,''), '\\D', '', 'g') = cur.phone_norm)
           OR (
             cur.name_norm <> '' AND cur.addr_norm <> '' AND
             lower(regexp_replace(trim(coalesce(o2.customer_name,'')), '\\s+', ' ', 'g')) = cur.name_norm AND
             lower(regexp_replace(trim(coalesce(o2.shipping_address,'')), '\\s+', ' ', 'g')) = cur.addr_norm
           )
         )
       ORDER BY io.created_at DESC
       LIMIT 10`,
      [orderId, cur.customer_email, cur.customer_phone_norm, cur.customer_name, cur.shipping_address]
    );

    const matches = matchesQ.rows.map(r => ({
      order_id: r.order_id,
      created_at: r.created_at,
      reason: r.reason,
      matched_on: r.matched_on || []
    }));
    const matchedOnSet = new Set();
    for (const m of matches) for (const f of (m.matched_on || [])) matchedOnSet.add(f);

    res.json({
      has_history: matches.length > 0,
      matched_on: Array.from(matchedOnSet),
      matches
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'server_error' });
  }
});



// Admin: upload (supports multiple images; requires admin)
app.post('/api/admin/upload', authOptional, authRequired, adminRequired,
  upload.fields([{ name: 'image', maxCount: 1 }, { name: 'images', maxCount: 12 }]),
  (req, res) => {
    try {
      const files = []
        .concat((req.files && req.files.image) ? req.files.image : [])
        .concat((req.files && req.files.images) ? req.files.images : []);
      if (!files.length) return res.status(400).json({ error: 'no file' });
      const urls = files.map(f => '/uploads/' + f.filename);
      res.json({ url: urls[0], urls });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'upload failed' });
    }
  }
);

// Admin: create/update product
app.post('/api/admin/products', authOptional, authRequired, adminRequired, async (req, res) => {
  const p = req.body || {};
  const id = p.id ? Number(p.id) : null;

  const sku = p.sku ? safeText(p.sku, 40) : null;
  const name = safeText(p.name, 200);
  const category = safeText(p.category, 60) || 'Други';
  const subcategory = p.subcategory ? safeText(p.subcategory, 60) : null;
  const price_cents = Number(p.price_cents || 0);
  const stock_qty = Number.isFinite(Number(p.stock_qty)) ? Math.max(0, Number(p.stock_qty)) : 0;
  const short_desc = p.short_desc ? safeText(p.short_desc, 250) : null;
  const description = p.description ? safeText(p.description, 5000) : null;
  const brand = p.brand ? safeText(p.brand, 80) : null;
  const color = p.color ? safeText(p.color, 60) : null;
  const material = p.material ? safeText(p.material, 60) : null;
  const condition = p.condition ? safeText(p.condition, 60) : null;
  const tags = Array.isArray(p.tags) ? p.tags.map(x=>safeText(x,40)).slice(0,15) : null;
  const sizes = Array.isArray(p.sizes) ? p.sizes.map(x=>safeText(x,16)).slice(0,20) : ['S','M','L','XL'];
  const image_urls = Array.isArray(p.image_urls) ? p.image_urls.map(x=>safeText(x,400)).filter(Boolean).slice(0,12) : null;
  const image_url = p.image_url ? safeText(p.image_url, 400) : (image_urls && image_urls[0] ? image_urls[0] : null);
  const is_active = p.is_active !== false;

  if (!name || !Number.isFinite(price_cents)) return res.status(400).json({ error: 'bad_input' });

  try {
    const doUpsert = async () => {
      // Some older DB volumes might still miss products.image_urls. In that case,
      // we retry with a lightweight migration instead of failing to save.
      if (id) {
        if (__products_has_image_urls) {
          await pool.query(
            `UPDATE products SET sku=$1,name=$2,category=$3,price_cents=$4,short_desc=$5,description=$6,brand=$7,color=$8,material=$9,condition=$10,tags=$11,sizes=$12,stock_qty=$13,image_url=$14,image_urls=$15,is_active=$16
             WHERE id=$17`,
            [sku,name,category,price_cents,short_desc,description,brand,color,material,condition,tags,sizes,stock_qty,image_url,image_urls,is_active,id]
          );
          try{ await pool.query('UPDATE products SET subcategory=$1 WHERE id=$2', [subcategory, id]); }catch(_e){}
        } else {
          await pool.query(
            `UPDATE products SET sku=$1,name=$2,category=$3,price_cents=$4,short_desc=$5,description=$6,brand=$7,color=$8,material=$9,condition=$10,tags=$11,sizes=$12,stock_qty=$13,image_url=$14,is_active=$15
             WHERE id=$16`,
            [sku,name,category,price_cents,short_desc,description,brand,color,material,condition,tags,sizes,stock_qty,image_url,is_active,id]
          );
          try{ await pool.query('UPDATE products SET subcategory=$1 WHERE id=$2', [subcategory, id]); }catch(_e){}
        }
      } else {
        if (__products_has_image_urls) {
          await pool.query(
            `INSERT INTO products(sku,name,category,price_cents,short_desc,description,brand,color,material,condition,tags,sizes,stock_qty,image_url,image_urls,is_active)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
            [sku,name,category,price_cents,short_desc,description,brand,color,material,condition,tags,sizes,stock_qty,image_url,image_urls,is_active]
          );
        } else {
          await pool.query(
            `INSERT INTO products(sku,name,category,price_cents,short_desc,description,brand,color,material,condition,tags,sizes,stock_qty,image_url,is_active)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
            [sku,name,category,price_cents,short_desc,description,brand,color,material,condition,tags,sizes,stock_qty,image_url,is_active]
          );
        }
      }
    };

    try {
      await doUpsert();
      // Email automation: new product (only when creating a NEW active product)
      try{
        if(!id && is_active){
          const a = await getAutomationSettings();
          if(a.enable_new_product){
            const subject = `Ново: ${name}`;
            const body = `Добавихме нов артикул в категория "${category}".\n\n${name}\n\nВиж продукта в сайта.`;
            const html = `<p><strong>Ново:</strong> ${escapeHtml(name)}</p><p>Категория: ${escapeHtml(category)}</p><p>${escapeHtml(short_desc||'').slice(0,220)}</p><p>Виж продукта в сайта.</p>`;
            await queueCampaign({ kind:'new_product', subject, body_html: html, body_text: body, target_scope:'all' });
          }
        }
      }catch(_e){ /* ignore marketing errors */ }

    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      if (msg.toLowerCase().includes('image_urls') && msg.toLowerCase().includes('does not exist')) {
        console.log('[DB] hotfix: products.image_urls missing, applying migration');
        await pool.query('ALTER TABLE products ADD COLUMN IF NOT EXISTS image_urls TEXT[]');
        await pool.query("UPDATE products SET image_urls = CASE WHEN image_url IS NULL OR image_url='' THEN NULL ELSE ARRAY[image_url] END WHERE image_urls IS NULL");
        __products_has_image_urls = true;
        await doUpsert();
      } else {
        throw e;
      }
    }
    res.json({ ok:true });
  } catch (e) {
    if (String(e).toLowerCase().includes('unique') && String(e).toLowerCase().includes('sku')) {
      return res.status(409).json({ error:'sku_taken' });
    }
    console.error(e);
    res.status(500).json({ error:'server_error' });
  }
});

app.delete('/api/admin/products/:id', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id || 0);
  if (!id) return res.status(400).json({ error:'bad_id' });
  // Soft-delete (trash) so it can be restored later.
  try{
    // Keep all product data; just mark as deleted and hide from the shop.
    await pool.query('UPDATE products SET deleted_at = now(), is_active = FALSE WHERE id=$1', [id]);
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true, trashed:true });
  }catch(e){
    console.error('[products] trash failed:', e);
    res.status(500).json({ error:'product_trash_failed', detail:String(e.message || e) });
  }
});

// Admin: list trashed products
app.get('/api/admin/products', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    res.setHeader('Cache-Control','no-store');
    const trash = String(req.query.trash || '').toLowerCase();
    const onlyTrash = (trash === '1' || trash === 'true' || trash === 'only' || trash === 'trash');
    const where = onlyTrash ? 'WHERE deleted_at IS NOT NULL' : 'WHERE deleted_at IS NULL';
    // Return the fields the admin UI needs for trash restore.
    const r = await pool.query(
      `SELECT id, sku, name, category, subcategory, price_cents, stock_qty, image_url, image_urls, is_active, deleted_at, updated_at
         FROM products
         ${where}
        ORDER BY COALESCE(deleted_at, updated_at, now()) DESC
        LIMIT 1000`
    );
    res.json({ items: r.rows || [] });
  }catch(e){
    console.error('[products] admin list failed:', e);
    res.status(500).json({ error:'admin_products_failed', detail:String(e.message || e) });
  }
});

// Admin: restore a trashed product
app.post('/api/admin/products/:id/restore', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    const id = Number(req.params.id || 0);
    if(!id) return res.status(400).json({ error:'bad_id' });
    await pool.query('UPDATE products SET deleted_at=NULL, is_active=TRUE WHERE id=$1', [id]);
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true, restored:true });
  }catch(e){
    console.error('[products] restore failed:', e);
    res.status(500).json({ error:'product_restore_failed', detail:String(e.message || e) });
  }
});

// Admin: permanently delete a product (purge)
app.delete('/api/admin/products/:id/purge', authOptional, authRequired, adminRequired, async (req, res) => {
  try{
    const id = Number(req.params.id || 0);
    if(!id) return res.status(400).json({ error:'bad_id' });
    await pool.query('DELETE FROM products WHERE id=$1', [id]);
    res.setHeader('Cache-Control','no-store');
    res.json({ ok:true, purged:true });
  }catch(e){
    console.error('[products] purge failed:', e);
    res.status(500).json({ error:'product_purge_failed', detail:String(e.message || e) });
  }
});

app.post('/api/admin/reseed', authOptional, authRequired, adminRequired, async (_req, res) => {
  await seedProducts();
  res.json({ ok:true });
});

// Econt demo endpoints (simple)
app.get('/api/econt/offices', async (_req, res) => {
  res.json([
    { city:'София', office:'София Център' },
    { city:'Пловдив', office:'Пловдив Център' },
    { city:'Варна', office:'Варна Център' }
  ]);
});
app.post('/api/econt/quote', async (req, res) => {
  const method = String(req.body?.method || 'office');
  const subtotal_cents = Math.max(0, Number(req.body?.subtotal_cents || 0));
  const base = method === 'address' ? 1000 : 700;
  const thr = await getFreeShippingThresholdCents(pool);
  const fee = (thr > 0 && subtotal_cents >= thr) ? 0 : base;
  res.json({ fee_cents: fee });
});

// Orders

app.get('/api/orders', (_req,res)=>{
  // This endpoint is POST-only (create order). Frontend should call POST /api/orders.
  res.status(405).json({ error:'method_not_allowed' });
});

app.post('/api/orders', authOptional, async (req, res) => {
  const body = req.body || {};
  const customer_name = safeText(body.customer?.name, 120);
  const customer_phone = safeText(body.customer?.phone, 60);
  const customer_phone_norm = formatBgPhoneStrict(customer_phone);
  const customer_email = body.customer?.email ? safeText(body.customer.email, 200).toLowerCase() : null;
  if(!customer_name) return res.status(400).json({ error:'invalid_name', message:'Моля, въведете име и фамилия.' });
  if(!customer_phone_norm) return res.status(400).json({ error:'invalid_phone', message:'Моля, въведете валиден телефон (напр. 08XXXXXXXX или +3598XXXXXXXX).' });
  if(customer_email && !isValidEmail(customer_email)) return res.status(400).json({ error:'invalid_email', message:'Моля, въведете валиден имейл адрес.' });


  // Optional buyer company details (for invoice)
  const buyer_is_company = !!body.customer?.company?.is_company;
  const buyer_company_name = buyer_is_company ? safeText(body.customer.company?.name, 200) : null;
  const buyer_company_eik = buyer_is_company ? safeText(body.customer.company?.eik, 60) : null;
  const buyer_company_vat = buyer_is_company ? (body.customer.company?.vat ? safeText(body.customer.company.vat, 60) : null) : null;
  const buyer_company_address = buyer_is_company ? safeText(body.customer.company?.address, 300) : null;

  const shipping_address = safeText(body.shipping?.address, 300);
  const shipping_method = String(body.shipping?.method || 'office');
  const courier = 'econt';
  // v163: Stripe removed from checkout.
  // Keep the legacy field for backwards compatibility, but allow only COD.
  // This prevents "server_error" when old frontends submit payment_method="card".
  const payment_method_in = String(body.payment_method || 'cod'); // legacy: cod | card
  const payment_method = (payment_method_in === 'cod') ? 'cod' : 'cod';
  const promo_code_in = body.promo_code ? normPromo(body.promo_code) : '';

  if (!customer_name || !customer_phone || !shipping_address) return res.status(400).json({ error:'missing_fields' });
  if (!Array.isArray(body.items) || body.items.length === 0) return res.status(400).json({ error:'empty_cart' });

  const itemsRaw = Array.isArray(body.items) ? body.items : [];
  const itemsIn = itemsRaw.map(it => ({
    product_id: Number(it.product_id || 0),
    sku: it.sku ? safeText(it.sku, 40) : null,
    product_name: safeText(it.product_name, 200),
    size: safeText(it.size, 16),
    qty: Math.max(1, Number(it.qty || 1)),
    unit_price_cents: Math.max(0, Number(it.unit_price_cents || 0))
  })).filter(it => it.product_id && it.product_name && it.qty > 0);

  if (itemsIn.length === 0) return res.status(400).json({ error:'bad_items' });

  // Transaction: validate price + stock, decrement stock, create order/items
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Detect schema differences across DB versions
    let pcols = new Set();
    let ocols = new Set();
    let iCols = new Set();
    try{ pcols = await getProductsCols(client); }catch(_e){ pcols = new Set(); }
    try{ ocols = await getOrdersCols(client); }catch(_e){ ocols = new Set(); }
    try{ iCols = await getOrderItemsCols(client); }catch(_e){ iCols = new Set(); }

    const stockCol = pcols.has('stock_qty') ? 'stock_qty' : (pcols.has('stock') ? 'stock' : 'stock_qty');
    const priceCol = pcols.has('price_cents') ? 'price_cents' : (pcols.has('price') ? 'price' : 'price_cents');
    const categoryCol = pcols.has('category') ? 'category' : null;
    const subcategoryCol = pcols.has('subcategory') ? 'subcategory' : null;

    // Lock products to prevent race
    const ids = [...new Set(itemsIn.map(i=>i.product_id))];
    // Build a robust product lock query (old DBs might have stock instead of stock_qty).
    const selCols = [
      'id',
      'sku',
      'name',
      (categoryCol ? categoryCol : "NULL") + ' AS category',
      (subcategoryCol ? subcategoryCol : "NULL") + ' AS subcategory',
      `${priceCol} AS price_cents`,
      `${stockCol} AS stock_qty`
    ].join(', ');

    const { rows: prows } = await client.query(
      `SELECT ${selCols} FROM products WHERE id = ANY($1::int[]) FOR UPDATE`,
      [ids]
    );
    const byId = new Map(prows.map(p=>[p.id,p]));

    const activeCatPromos = await getActiveCategoryPromotions(client);


    // validate
    for (const it of itemsIn) {
      const p = byId.get(it.product_id);
      if (!p) throw new Error('product_missing');
      if (p.stock_qty < it.qty) throw new Error('out_of_stock');
      // enforce price from DB (ignore client price) + apply active category promotions
      const promoPct = Math.max(
        Number(activeCatPromos.all_percent||0),
        Number(activeCatPromos.by_category.get(normKey(p.category))||0),
        Number(activeCatPromos.by_subcategory.get(normKey(p.category) + '||' + normKey(p.subcategory))||0)
      );
      it.unit_price_cents = applyPercentDiscount(Number(p.price_cents), promoPct);
      it.product_name = p.name;
      it.sku = p.sku;
    }

    const subtotal_cents = itemsIn.reduce((s,it)=>s + it.unit_price_cents*it.qty, 0);
    const base_ship = (shipping_method === 'address' ? 1000 : 700);
    const thr = await getFreeShippingThresholdCents(client);
    const shipping_fee_cents = (thr > 0 && subtotal_cents >= thr) ? 0 : base_ship;

    // Promo (COD only) — keep card checkout simple (Stripe coupon integration is extra complexity)
    let promo_code = '';
    let discount_cents = 0;
    if (promo_code_in) {
      if (payment_method === 'card') throw new Error('promo_not_supported_for_card');
      const pq = await client.query(
        `SELECT id, code, discount_percent, usage_limit, used_count
           FROM promo_codes
          WHERE code=$1 AND active=TRUE
            AND (starts_at IS NULL OR starts_at <= now())
            AND (ends_at IS NULL OR ends_at >= now())
            AND (usage_limit IS NULL OR used_count < usage_limit)
          FOR UPDATE`,
        [promo_code_in]
      );
      if (pq.rowCount === 0) throw new Error('promo_invalid');
      const p = pq.rows[0];
      promo_code = p.code;
      discount_cents = Math.round(subtotal_cents * (Number(p.discount_percent || 0) / 100));
      discount_cents = Math.max(0, Math.min(discount_cents, subtotal_cents));
      await client.query('UPDATE promo_codes SET used_count = used_count + 1, updated_at=now() WHERE id=$1', [p.id]);
    }

    const total_cents = Math.max(0, subtotal_cents + shipping_fee_cents - discount_cents);

    

    // ocols already detected above

// Build INSERT deterministically to avoid column/value misalignment.
// IMPORTANT: only include columns that exist in the current DB schema.
// Older installs may have a minimal "orders" table (address/total_price/is_guest) and
// will throw if we try to insert newer columns (courier/shipping_method/buyer_* etc).
const cols = [];
const vals = [];

function addIf(name, value){
  if (ocols && ocols.has(String(name).toLowerCase())) {
    cols.push(name);
    vals.push(value);
  }
}

// Core buyer fields (present in both old and new schemas)
addIf('user_id', req.user?.id || null);
addIf('is_guest', !req.user);

addIf('customer_email', customer_email);
addIf('customer_name', customer_name);
addIf('customer_phone', customer_phone_norm);

// Optional invoice/buyer company fields (only if columns exist)
addIf('buyer_is_company', buyer_is_company);
addIf('buyer_company_name', buyer_company_name);
addIf('buyer_company_eik', buyer_company_eik);
addIf('buyer_company_vat', buyer_company_vat);
addIf('buyer_company_address', buyer_company_address);

// Shipping/payment metadata (only if columns exist)
addIf('courier', courier);
addIf('shipping_method', shipping_method);
addIf('payment_method', payment_method);

// Address: new vs legacy
if (ocols.has('shipping_address')) addIf('shipping_address', shipping_address);
else if (ocols.has('address')) addIf('address', shipping_address);

// Amounts: new vs legacy
addIf('shipping_fee_cents', shipping_fee_cents);
addIf('subtotal_cents', subtotal_cents);
addIf('discount_cents', discount_cents);
addIf('promo_code', promo_code || null);

if (ocols.has('total_cents')) addIf('total_cents', total_cents);
else if (ocols.has('total_price')) addIf('total_price', total_cents);

// Defaults
addIf('status', 'PENDING');
addIf('paid', false);

// If the orders table is very old, it's possible we didn't add anything critical.
// Fail fast with a clear server-side error to avoid silent 500s.
if (cols.length === 0) {
  throw new Error('orders_schema_unknown');
}

const ph = cols.map((_,i)=>`$${i+1}`).join(',');
const sql = `INSERT INTO orders(${cols.join(',')}) VALUES(${ph}) RETURNING *`;
const oq = await client.query(sql, vals);
const order = oq.rows[0];


    // If this customer had an abandoned cart reminder, mark it as converted.
    // (Non-fatal if the table doesn't exist on older DBs.)
    try{
      const em = normalizeEmail(customer_email);
      if (em) {
        await client.query(
          `UPDATE abandoned_carts
              SET status='converted', converted_order_id=$2, updated_at=now()
            WHERE email=$1 AND status <> 'converted'`,
          [em, order.id]
        );
      }
    }catch(_e){ /* ignore */ }

    for (const it of itemsIn) {
      // order_items schema compatibility
      if (iCols.has('product_name') && iCols.has('qty') && iCols.has('unit_price_cents')) {
        await client.query(
          `INSERT INTO order_items(order_id, product_id, product_name, sku, size, qty, unit_price_cents)
           VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [order.id, it.product_id, it.product_name, it.sku, it.size, it.qty, it.unit_price_cents]
        );
      } else {
        // legacy fallback: (order_id, product_id, quantity, price)
        const qtyCol = iCols.has('quantity') ? 'quantity' : (iCols.has('qty') ? 'qty' : 'quantity');
        const priceCol2 = iCols.has('price') ? 'price' : (iCols.has('unit_price_cents') ? 'unit_price_cents' : 'price');
        await client.query(
          `INSERT INTO order_items(order_id, product_id, ${qtyCol}, ${priceCol2}) VALUES($1,$2,$3,$4)`,
          [order.id, it.product_id, it.qty, it.unit_price_cents]
        );
      }

      await client.query(`UPDATE products SET ${stockCol} = ${stockCol} - $1 WHERE id=$2`, [it.qty, it.product_id]);
    }

    // Stripe checkout
    if (payment_method === 'card') {
      if (!stripeEnabled || !STRIPE_PUBLISHABLE_KEY) {
        throw new Error('stripe_not_configured');
      }

      const line_items = itemsIn.map(it => ({
        quantity: it.qty,
        price_data: {
          currency: 'eur',
          product_data: { name: it.product_name },
          unit_amount: Number(it.unit_price_cents || 0)
        }
      }));

      // shipping as separate line
      line_items.push({
        quantity: 1,
        price_data: {
          currency: 'eur',
          product_data: { name: 'Доставка (Еконт)' },
          unit_amount: Number(shipping_fee_cents || 0)
        }
      });

      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        line_items,
        success_url: `${BASE_URL}/?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${BASE_URL}/`,
        metadata: { order_id: String(order.id) }
      });

      await client.query('UPDATE orders SET stripe_session_id=$1 WHERE id=$2', [session.id, order.id]);

      await client.query('COMMIT');
      return res.json({ order: { id: order.id }, checkoutUrl: session.url });
    }

    await client.query('COMMIT');

    // send emails async (cod)
    sendOrderEmails(order.id).catch(()=>{});
    res.json({ order: { id: order.id } });
  } catch (e) {
    await client.query('ROLLBACK');

    const msg = String(e.message || e);
    if (msg === 'out_of_stock') return res.status(409).json({ error:'out_of_stock' });
    if (msg === 'product_missing') return res.status(400).json({ error:'product_missing' });
    
    if (msg === 'promo_invalid') return res.status(400).json({ error:'promo_invalid' });
    
    

    console.error('order error:', e);
    const isProd = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
    res.status(500).json(isProd ? { error:'server_error' } : { error:'server_error', detail: msg });
  } finally {
    client.release();
  }
});

// --- Public: Track order by order number + phone (guest-friendly) ---
function normPhoneDigits(v){
  return String(v || '').replace(/\D/g, '');
}

// Canonical BG phone normalization for matching (tolerant to +359/00359/359 prefixes, spaces, dashes).
// Returns the strict local format "0XXXXXXXXX" when possible, else "".
function normBgPhoneForMatch(raw){
  // Reuse the strict formatter introduced in v218 so tracking matches both:
  //  - older orders saved as +359/359/00359
  //  - newer orders saved as 0XXXXXXXXX
  //  - user inputs with spaces/"-" etc.
  return formatBgPhoneStrict(raw);
}

function parseOrderIdFromAny(v){
  const s = String(v || '').trim();
  if(!s) return 0;
  // Accept:
  //  - numeric id: 123
  //  - RT-YYYYMMDD-000123 (order_number)
  //  - any string ending with digits -> last group
  const direct = Number(s);
  if(Number.isFinite(direct) && direct > 0) return Math.floor(direct);
  const m = s.match(/(\d+)(?!.*\d)/);
  if(!m) return 0;
  const id = Number(m[1]);
  return (Number.isFinite(id) && id > 0) ? Math.floor(id) : 0;
}

// Returns order + items if phone matches.
app.get('/api/track/order', async (req, res) => {
  try{
    const orderInput = String(req.query.order || req.query.order_number || req.query.id || '').trim();
    const phoneInput = String(req.query.phone || '').trim();
    const id = parseOrderIdFromAny(orderInput);
    const phoneNorm = normBgPhoneForMatch(phoneInput);
    if(!id || !phoneNorm) return res.status(400).json({ error:'bad_input' });

    // Schema-safe SELECT across DB versions (some installs don't have customer_phone_norm, tracking_number, etc.)
    const ocols = await getOrdersCols(pool);
    const sel = (col, alias) => (ocols.has(col) ? `o.${col} AS ${alias || col}` : `NULL AS ${alias || col}`);
    const selReq = (col, alias) => (ocols.has(col) ? `o.${col} AS ${alias || col}` : `NULL AS ${alias || col}`);

    const oq = await pool.query(
      `SELECT
          o.id,
          ${selReq('status','status')},
          ${sel('paid','paid')},
          ${sel('total_cents','total_cents')},
          ${sel('created_at','created_at')},
          ${sel('courier','courier')},
          ${sel('shipping_method','shipping_method')},
          ${sel('shipping_address','shipping_address')},
          ${sel('payment_method','payment_method')},
          ${sel('tracking_number','tracking_number')},
          ${sel('customer_name','customer_name')},
          ${sel('customer_phone','customer_phone')},
          ${sel('customer_phone_norm','customer_phone_norm')},
          ${sel('customer_email','customer_email')},
          ${sel('buyer_is_company','buyer_is_company')},
          ${sel('buyer_company_name','buyer_company_name')},
          ${sel('buyer_company_eik','buyer_company_eik')},
          ${sel('buyer_company_vat','buyer_company_vat')},
          ${sel('buyer_company_address','buyer_company_address')},
          ${sel('shipping_fee_cents','shipping_fee_cents')},
          ${sel('subtotal_cents','subtotal_cents')},
          ${sel('discount_cents','discount_cents')},
          ${sel('promo_code','promo_code')},
          ${sel('invoice_number','invoice_number')},
          ${sel('invoice_issued_at','invoice_issued_at')}
       FROM orders o
       WHERE o.id=$1`,
      [id]
    );
    if(oq.rowCount === 0) return res.status(404).json({ error:'not_found' });
    const o = oq.rows[0];

    // IMPORTANT: older DBs may store the phone only in customer_phone.
    // Newer DBs also have customer_phone_norm. Compare by digits only.
    const phoneDb = normBgPhoneForMatch(o.customer_phone_norm || o.customer_phone || '');
    if(!phoneDb || phoneDb !== phoneNorm) return res.status(404).json({ error:'not_found' });

    // Schema-safe order_items SELECT (older DBs may use different column names)
    const icols = await getOrderItemsCols(pool);
    const qtyExpr = icols.has('qty') ? 'oi.qty' : (icols.has('quantity') ? 'oi.quantity' : 'NULL');
    const nameExpr = icols.has('product_name') ? 'oi.product_name' : (icols.has('name') ? 'oi.name' : 'NULL');
    const skuExpr  = icols.has('sku') ? 'oi.sku' : 'NULL';
    const sizeExpr = icols.has('size') ? 'oi.size' : 'NULL';
    const pidExpr  = icols.has('product_id') ? 'oi.product_id' : 'NULL';
    const priceExpr = icols.has('unit_price_cents') ? 'oi.unit_price_cents'
      : (icols.has('unit_price') ? 'oi.unit_price'
      : (icols.has('price_cents') ? 'oi.price_cents'
      : (icols.has('price') ? 'oi.price' : 'NULL')));

    const iq = await pool.query(
      `SELECT
          ${pidExpr} AS product_id,
          ${nameExpr} AS product_name,
          ${skuExpr} AS sku,
          ${sizeExpr} AS size,
          ${qtyExpr} AS qty,
          ${priceExpr} AS unit_price_cents,
          p.image_url AS product_image_url,
          p.image_urls AS product_image_urls
       FROM order_items oi
       LEFT JOIN products p ON p.id = (${pidExpr})
       WHERE oi.order_id=$1
       ORDER BY oi.id ASC`,
      [id]
    );

    const items = (iq.rows || []).map(it => {
      const arr = Array.isArray(it.product_image_urls) ? it.product_image_urls : null;
      const img = (arr && arr.length ? arr[0] : null) || it.product_image_url || null;
      return { ...it, product_image: img };
    });

    // If this customer was ever marked as "incorrect" in the past, return a warning.
    // This is used on the "Поръчката е приета" page to show a clear message and a contact button.
    let has_incorrect_history = false;
    let incorrect_history_matched_on = [];
    try{
      const matches = [];
      const hasIncorrect = await tableExists(pool, 'incorrect_orders');
      if (hasIncorrect) {
        if (phoneNorm) {
          const q1 = await pool.query(
            `SELECT 1
               FROM orders o2
               JOIN incorrect_orders io2 ON io2.order_id = o2.id
              WHERE regexp_replace(COALESCE(o2.customer_phone_norm,''), '\\D', '', 'g') = $1
              LIMIT 1`,
            [phoneNorm]
          );
          if (q1.rowCount > 0) matches.push('phone');
        }
        if (o.customer_email) {
          const em = String(o.customer_email || '').toLowerCase().trim();
          if (em) {
            const q2 = await pool.query(
              `SELECT 1
                 FROM orders o2
                 JOIN incorrect_orders io2 ON io2.order_id = o2.id
                WHERE lower(COALESCE(o2.customer_email,'')) = $1
                LIMIT 1`,
              [em]
            );
            if (q2.rowCount > 0) matches.push('email');
          }
        }
        if (o.customer_name) {
          const nm = String(o.customer_name || '').toLowerCase().trim();
          if (nm) {
            const q3 = await pool.query(
              `SELECT 1
                 FROM orders o2
                 JOIN incorrect_orders io2 ON io2.order_id = o2.id
                WHERE lower(COALESCE(o2.customer_name,'')) = $1
                LIMIT 1`,
              [nm]
            );
            if (q3.rowCount > 0) matches.push('name');
          }
        }
      }
      incorrect_history_matched_on = Array.from(new Set(matches));
      has_incorrect_history = incorrect_history_matched_on.length > 0;
    }catch(e){
      // Non-fatal; tracking should still work.
      has_incorrect_history = false;
      incorrect_history_matched_on = [];
    }

    const statusUp = String(o.status || '').toUpperCase();
    res.json({
      order: {
        ...o,
        order_number: makeOrderNumber(o),
        invoice_available: statusUp !== 'CANCELLED',
        has_incorrect_history,
        incorrect_history_matched_on,
      },
      items
    });
  }catch(e){
    console.error('[track] failed', e);
    res.status(500).json({ error:'server_error' });
  }
});

// Download invoice PDF for tracked order (phone validation)
app.get('/api/track/order/:id/invoice.pdf', async (req, res) => {
  try{
    const id = Number(req.params.id);
    const phoneNorm = normBgPhoneForMatch(String(req.query.phone || '').trim());
    if(!id || !phoneNorm) return res.status(400).json({ error:'bad_input' });

    const ocols = await getOrdersCols(pool);
    const sel = (col, alias) => (ocols.has(col) ? `o.${col} AS ${alias || col}` : `NULL AS ${alias || col}`);

    const oq = await pool.query(
      `SELECT
          o.id,
          ${sel('status','status')},
          ${sel('paid','paid')},
          ${sel('total_cents','total_cents')},
          ${sel('created_at','created_at')},
          ${sel('courier','courier')},
          ${sel('shipping_method','shipping_method')},
          ${sel('shipping_address','shipping_address')},
          ${sel('payment_method','payment_method')},
          ${sel('tracking_number','tracking_number')},
          ${sel('customer_name','customer_name')},
          ${sel('customer_phone','customer_phone')},
          ${sel('customer_phone_norm','customer_phone_norm')},
          ${sel('customer_email','customer_email')},
          ${sel('buyer_is_company','buyer_is_company')},
          ${sel('buyer_company_name','buyer_company_name')},
          ${sel('buyer_company_eik','buyer_company_eik')},
          ${sel('buyer_company_vat','buyer_company_vat')},
          ${sel('buyer_company_address','buyer_company_address')},
          ${sel('shipping_fee_cents','shipping_fee_cents')},
          ${sel('subtotal_cents','subtotal_cents')},
          ${sel('discount_cents','discount_cents')},
          ${sel('promo_code','promo_code')},
          ${sel('invoice_requested','invoice_requested')},
          ${sel('invoice_number','invoice_number')},
          ${sel('invoice_issued_at','invoice_issued_at')}
       FROM orders o
       WHERE o.id=$1`,
      [id]
    );
    if(oq.rowCount === 0) return res.status(404).json({ error:'not_found' });
    const o = oq.rows[0];

    const phoneDb = normBgPhoneForMatch(o.customer_phone_norm || o.customer_phone || '');
    if(!phoneDb || phoneDb !== phoneNorm) return res.status(404).json({ error:'not_found' });

    // Cancelled/refused orders must not generate invoices.
    if (String(o.status || '').toUpperCase() === 'CANCELLED') {
      return res.status(400).json({ error: 'cancelled_order', message: 'Поръчката е отказана и за нея не се издава фактура.' });
    }

    // Schema-safe order_items SELECT (older DBs may use different column names)
    const icols = await getOrderItemsCols(pool);
    const qtyExpr = icols.has('qty') ? 'oi.qty' : (icols.has('quantity') ? 'oi.quantity' : 'NULL');
    const nameExpr = icols.has('product_name') ? 'oi.product_name' : (icols.has('name') ? 'oi.name' : 'NULL');
    const skuExpr  = icols.has('sku') ? 'oi.sku' : 'NULL';
    const sizeExpr = icols.has('size') ? 'oi.size' : 'NULL';
    const priceExpr = icols.has('unit_price_cents') ? 'oi.unit_price_cents'
      : (icols.has('unit_price') ? 'oi.unit_price'
      : (icols.has('price_cents') ? 'oi.price_cents'
      : (icols.has('price') ? 'oi.price' : 'NULL')));

    const iq = await pool.query(
      `SELECT
          ${nameExpr} AS product_name,
          ${skuExpr} AS sku,
          ${sizeExpr} AS size,
          ${qtyExpr} AS qty,
          ${priceExpr} AS unit_price_cents
         FROM order_items oi
        WHERE oi.order_id=$1
        ORDER BY oi.id ASC`,
      [id]
    );

    // Ensure invoice number follows the stable order sequence (same as user/admin PDF).
    let invNo = (o.invoice_number || '').toString().trim();
    let invIssuedAt = o.invoice_issued_at;
    const client = await pool.connect();
    try{
      await client.query('BEGIN');
      const lock = await client.query('SELECT invoice_number, invoice_issued_at FROM orders WHERE id=$1 FOR UPDATE', [id]);
      const curNo = (lock.rows[0]?.invoice_number || '').toString().trim();
      const curIssued = lock.rows[0]?.invoice_issued_at || null;
      const seq = await invoiceSeqForOrder(client, id);
      const seq10 = String(seq).padStart(10, '0');
      const desiredNo = `INV-${seq10}`;
      const shouldSetIssued = !curIssued;

      if (!curNo || formatInvoiceSeq10(curNo) !== seq10) {
        await client.query(
          `UPDATE orders
              SET invoice_number=$1,
                  invoice_issued_at = COALESCE(invoice_issued_at, NOW())
            WHERE id=$2`,
          [desiredNo, id]
        );
        invNo = desiredNo;
        invIssuedAt = shouldSetIssued ? new Date() : curIssued;
      } else {
        invNo = curNo;
        invIssuedAt = curIssued;
      }
      await client.query('COMMIT');
    }catch(e){
      await client.query('ROLLBACK');
      console.error('[track-invoice] numbering failed', e);
      invNo = 'INV-' + makeOrderNumber(o);
    }finally{
      client.release();
    }

    const cs = (await pool.query('SELECT * FROM company_settings ORDER BY id ASC LIMIT 1')).rows[0] || {};
    streamInvoicePdf(res, o, iq.rows, invNo, invIssuedAt, cs);
  }catch(e){
    console.error('[track-invoice] failed', e);
    res.status(500).json({ error:'server_error' });
  }
});

// Stripe confirm (for local/tunnel; webhook recommended for production)
app.get('/api/stripe/confirm', authOptional, async (req, res) => {
  const sid = String(req.query.session_id || '');
  if (!sid || !stripeEnabled) return res.status(400).json({ error:'bad_input' });

  try {
    const session = await stripe.checkout.sessions.retrieve(sid);
    if (!session || session.payment_status !== 'paid') return res.status(400).json({ error:'not_paid' });

    const orderId = Number(session.metadata?.order_id || 0);
    if (!orderId) return res.status(400).json({ error:'no_order' });

    await pool.query("UPDATE orders SET paid=true, status='PROCESSING' WHERE id=$1", [orderId]);

    // send emails after payment
    sendOrderEmails(orderId).catch(()=>{});

    res.json({ ok:true, orderId });
  } catch (e) {
    res.status(500).json({ error:'server_error' });
  }
});

// Webhook (optional)
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!STRIPE_WEBHOOK_SECRET) return res.status(400).send('no_webhook_secret');
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const orderId = Number(session.metadata?.order_id || 0);
    if (orderId) {
      await pool.query("UPDATE orders SET paid=true, status='PROCESSING' WHERE id=$1", [orderId]);
      sendOrderEmails(orderId).catch(()=>{});
    }
  }
  res.json({ received: true });
});

// My orders
app.get('/api/my/orders', authOptional, authRequired, async (req, res) => {
  const q = await pool.query(
    `SELECT id, status, paid, total_cents, created_at,
            courier, shipping_method, shipping_address, payment_method, tracking_number,
            customer_name, customer_phone_norm, customer_email, invoice_requested, invoice_number
     FROM orders WHERE user_id=$1 ORDER BY id DESC`,
    [req.user.id]
  );
  const rows = q.rows.map(o => ({...o, order_number: makeOrderNumber(o)}));
  res.json(rows);
});

// Детайл за поръчка на потребителя + артикули
app.get('/api/my/orders/:id', authOptional, authRequired, async (req, res) => {
  const id = Number(req.params.id);
  const oq = await pool.query(
    `SELECT id, status, paid, total_cents, created_at,
            courier, shipping_method, shipping_address, payment_method, tracking_number,
            customer_name, customer_phone_norm, customer_email,
            buyer_is_company, buyer_company_name, buyer_company_eik, buyer_company_vat, buyer_company_address,
            invoice_requested, invoice_number
     FROM orders WHERE id=$1 AND user_id=$2`,
    [id, req.user.id]
  );
  if (oq.rowCount === 0) return res.status(404).json({ error: 'not_found' });
  const o = oq.rows[0];

  // Cancelled/refused orders must not generate invoices.
  if (String(o.status || '').toUpperCase() === 'CANCELLED') {
    return res.status(400).json({ error: 'cancelled_order', message: 'Поръчката е отказана и за нея не се издава фактура.' });
  }

  // Cancelled/refused orders must not generate invoices.
  if (String(o.status || '').toUpperCase() === 'CANCELLED') {
    return res.status(400).json({ error: 'cancelled_order', message: 'Поръчката е отказана и за нея не се издава фактура.' });
  }

  // Auto-check: has this customer ever been marked as incorrect before?
  // Matching is based on: email OR phone OR (name + shipping address).
  // We compute this server-side so the admin UI can show a warning reliably.
  try {
    const mQ = await pool.query(
      `WITH cur AS (
         SELECT
           $1::int AS id,
           lower(trim(coalesce($2,''))) AS email_norm,
           regexp_replace(coalesce($3,''), '\\D', '', 'g') AS phone_norm,
           lower(regexp_replace(trim(coalesce($4,'')), '\\s+', ' ', 'g')) AS name_norm,
           lower(regexp_replace(trim(coalesce($5,'')), '\\s+', ' ', 'g')) AS addr_norm
       )
       SELECT
         ARRAY_REMOVE(ARRAY[
           CASE WHEN (cur.email_norm <> '' AND lower(trim(coalesce(o2.customer_email,''))) = cur.email_norm) THEN 'email' END,
           CASE WHEN (cur.phone_norm <> '' AND regexp_replace(coalesce(o2.customer_phone_norm,''), '\\D', '', 'g') = cur.phone_norm) THEN 'phone' END,
           CASE WHEN (cur.name_norm <> '' AND cur.addr_norm <> '' AND
                      lower(regexp_replace(trim(coalesce(o2.customer_name,'')), '\\s+', ' ', 'g')) = cur.name_norm AND
                      lower(regexp_replace(trim(coalesce(o2.shipping_address,'')), '\\s+', ' ', 'g')) = cur.addr_norm
                 ) THEN 'name+address' END
         ], NULL) AS matched_on
       FROM cur
       JOIN incorrect_orders io2 ON true
       JOIN orders o2 ON o2.id = io2.order_id
       WHERE o2.id <> cur.id
         AND (
           (cur.email_norm <> '' AND lower(trim(coalesce(o2.customer_email,''))) = cur.email_norm)
           OR (cur.phone_norm <> '' AND regexp_replace(coalesce(o2.customer_phone_norm,''), '\\D', '', 'g') = cur.phone_norm)
           OR (
             cur.name_norm <> '' AND cur.addr_norm <> '' AND
             lower(regexp_replace(trim(coalesce(o2.customer_name,'')), '\\s+', ' ', 'g')) = cur.name_norm AND
             lower(regexp_replace(trim(coalesce(o2.shipping_address,'')), '\\s+', ' ', 'g')) = cur.addr_norm
           )
         )
       ORDER BY io2.created_at DESC
       LIMIT 10`,
      [o.id, o.customer_email, o.customer_phone_norm, o.customer_name, o.shipping_address]
    );

    const set = new Set();
    for (const r of mQ.rows) {
      for (const f of (r.matched_on || [])) set.add(f);
    }
    o.has_incorrect_history = set.size > 0;
    o.incorrect_history_matched_on = Array.from(set);
  } catch (e) {
    // Never block the order details if the warning query fails.
    console.error('[admin-order] incorrect history check failed', e);
    o.has_incorrect_history = false;
    o.incorrect_history_matched_on = [];
  }
  const iq = await pool.query(
    `SELECT
        oi.product_id, oi.product_name, oi.sku, oi.size, oi.qty, oi.unit_price_cents,
        p.image_url AS product_image_url,
        p.image_urls AS product_image_urls
     FROM order_items oi
     LEFT JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id=$1
     ORDER BY oi.id ASC`,
    [id]
  );

  const items = (iq.rows || []).map(it => {
    const arr = Array.isArray(it.product_image_urls) ? it.product_image_urls : null;
    const img = (arr && arr.length ? arr[0] : null) || it.product_image_url || null;
    return { ...it, product_image: img };
  });

  res.json({ ...o, order_number: makeOrderNumber(o), items });
});

// Mark invoice requested (user)
app.post('/api/my/orders/:id/invoice/request', authOptional, authRequired, async (req, res) => {
  const id = Number(req.params.id);
  const oq = await pool.query(
    `SELECT id, user_id FROM orders WHERE id=$1 AND user_id=$2`,
    [id, req.user.id]
  );
  if (oq.rowCount === 0) return res.status(404).json({ error: 'not_found' });
  await pool.query(`UPDATE orders SET invoice_requested=TRUE WHERE id=$1 AND user_id=$2`, [id, req.user.id]);
  res.json({ ok: true });
});

// Generate invoice PDF for user's order
app.get('/api/my/orders/:id/invoice.pdf', authOptional, authRequired, async (req, res) => {
  const id = Number(req.params.id);
  const oq = await pool.query(
    `SELECT id, status, paid, total_cents, created_at,
            courier, shipping_method, shipping_address, payment_method, tracking_number,
            customer_name, customer_phone_norm, customer_email,
            buyer_is_company, buyer_company_name, buyer_company_eik, buyer_company_vat, buyer_company_address,
            shipping_fee_cents, subtotal_cents, discount_cents, promo_code,
            invoice_requested, invoice_number, invoice_issued_at
     FROM orders WHERE id=$1 AND user_id=$2`,
    [id, req.user.id]
  );
  if (oq.rowCount === 0) return res.status(404).json({ error: 'not_found' });
  const o = oq.rows[0];

  // Cancelled/refused orders must not generate invoices.
  if (String(o.status || '').toUpperCase() === 'CANCELLED') {
    return res.status(400).json({ error: 'cancelled_order', message: 'Поръчката е отказана и за нея не се издава фактура.' });
  }

  const iq = await pool.query(
    `SELECT oi.product_name, oi.sku, oi.size, oi.qty, oi.unit_price_cents
     FROM order_items oi
     WHERE oi.order_id=$1
     ORDER BY oi.id ASC`,
    [id]
  );

  // Ensure invoice number follows the order sequence (first order => 0000000001).
  // This guarantees stable numbering and prevents duplicates even across deployments.
  let invNo = (o.invoice_number || '').toString().trim();
  let invIssuedAt = o.invoice_issued_at;
  const client = await pool.connect();
  try{
    await client.query('BEGIN');
    const lock = await client.query(
      'SELECT invoice_number, invoice_issued_at, created_at FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE',
      [id, req.user.id]
    );
    const curNo = (lock.rows[0]?.invoice_number || '').toString().trim();
    const curIssued = lock.rows[0]?.invoice_issued_at || null;
    const seq = await invoiceSeqForOrder(client, id);
    const seq10 = String(seq).padStart(10, '0');
    const desiredNo = `INV-${seq10}`;

    // Preserve issued_at if already set; otherwise set now.
    const shouldSetIssued = !curIssued;

    // Update if missing OR not matching the expected order-based sequence.
    if (!curNo || formatInvoiceSeq10(curNo) !== seq10) {
      await client.query(
        `UPDATE orders
            SET invoice_number=$1,
                invoice_issued_at = COALESCE(invoice_issued_at, NOW())
          WHERE id=$2 AND user_id=$3`,
        [desiredNo, id, req.user.id]
      );
      invNo = desiredNo;
      invIssuedAt = shouldSetIssued ? new Date() : curIssued;
    } else {
      invNo = curNo;
      invIssuedAt = curIssued;
    }
    await client.query('COMMIT');
  }catch(e){
    await client.query('ROLLBACK');
    console.error('[invoice] numbering failed', e);
    // fallback (never block PDF)
    invNo = 'INV-' + makeOrderNumber(o);
  }finally{
    client.release();
  }

  const cs = (await pool.query('SELECT * FROM company_settings ORDER BY id ASC LIMIT 1')).rows[0] || {};

    streamInvoicePdf(res, o, iq.rows, invNo, invIssuedAt, cs);
});


/**
 * Admin: download invoice PDF for any order (same PDF as in user panel).
 * Generates an invoice number if missing (sequential per year).
 */
app.get('/api/admin/orders/:id/invoice.pdf', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id);
  const oq = await pool.query(
    `SELECT id, status, paid, total_cents, created_at,
            courier, shipping_method, shipping_address, payment_method, tracking_number,
            customer_name, customer_phone_norm, customer_email,
            buyer_is_company, buyer_company_name, buyer_company_eik, buyer_company_vat, buyer_company_address,
            shipping_fee_cents, subtotal_cents, discount_cents, promo_code,
            invoice_requested, invoice_number, invoice_issued_at
     FROM orders WHERE id=$1`,
    [id]
  );
  if (oq.rowCount === 0) return res.status(404).json({ error: 'not_found' });
  const o = oq.rows[0];

  const iq = await pool.query(
    `SELECT oi.product_name, oi.sku, oi.size, oi.qty, oi.unit_price_cents
     FROM order_items oi
     WHERE oi.order_id=$1
     ORDER BY oi.id ASC`,
    [id]
  );

  // Ensure invoice number follows the order sequence (first order => 0000000001).
  let invNo = (o.invoice_number || '').toString().trim();
  let invIssuedAt = o.invoice_issued_at;
  const client = await pool.connect();
  try{
    await client.query('BEGIN');
    const lock = await client.query('SELECT invoice_number, invoice_issued_at FROM orders WHERE id=$1 FOR UPDATE', [id]);
    const curNo = (lock.rows[0]?.invoice_number || '').toString().trim();
    const curIssued = lock.rows[0]?.invoice_issued_at || null;
    const seq = await invoiceSeqForOrder(client, id);
    const seq10 = String(seq).padStart(10, '0');
    const desiredNo = `INV-${seq10}`;
    const shouldSetIssued = !curIssued;

    if (!curNo || formatInvoiceSeq10(curNo) !== seq10) {
      await client.query(
        `UPDATE orders
            SET invoice_number=$1,
                invoice_issued_at = COALESCE(invoice_issued_at, NOW())
          WHERE id=$2`,
        [desiredNo, id]
      );
      invNo = desiredNo;
      invIssuedAt = shouldSetIssued ? new Date() : curIssued;
    } else {
      invNo = curNo;
      invIssuedAt = curIssued;
    }
    await client.query('COMMIT');
  }catch(e){
    await client.query('ROLLBACK');
    console.error('[admin-invoice] numbering failed', e);
    invNo = 'INV-' + makeOrderNumber(o);
  }finally{
    client.release();
  }

  const cs = (await pool.query('SELECT * FROM company_settings ORDER BY id ASC LIMIT 1')).rows[0] || {};
  streamInvoicePdf(res, o, iq.rows, invNo, invIssuedAt, cs);
});

// Admin orders
app.get('/api/admin/orders', authOptional, authRequired, adminRequired, async (_req, res) => {
  // Последни поръчки + стабилен order_number + маркировка "некоректна" (ако има)
  // IMPORTANT: keep this endpoint schema-safe across older DB snapshots.
  // Some installs have only `customer_phone`, others also have `customer_phone_norm`.
  try{
    const ocols = await getOrdersCols(pool);
    const hasIncorrect = await tableExists(pool, 'incorrect_orders');
    const phoneCol = ocols.has('customer_phone_norm') ? 'customer_phone_norm' : (ocols.has('customer_phone') ? 'customer_phone' : null);
    const emailCol = ocols.has('customer_email') ? 'customer_email' : null;

    const phoneExpr = phoneCol ? `o.${phoneCol}` : `NULL`;
    const emailExpr = emailCol ? `o.${emailCol}` : `NULL`;

    const emailMatchSql = emailCol ? `(
                  lower(trim(coalesce(${emailExpr},''))) <> ''
                  AND lower(trim(coalesce(o2.${emailCol},''))) = lower(trim(coalesce(${emailExpr},'')))
                )` : `FALSE`;
    const phoneMatchSql = phoneCol ? `(
                  regexp_replace(coalesce(${phoneExpr},''), '\\D', '', 'g') <> ''
                  AND regexp_replace(coalesce(o2.${phoneCol},''), '\\D', '', 'g') = regexp_replace(coalesce(${phoneExpr},''), '\\D', '', 'g')
                )` : `FALSE`;

    const q = await pool.query(
      `SELECT
          o.id,
          o.status, o.paid, o.total_cents, o.created_at,
          o.customer_name,
          ${phoneExpr} AS customer_phone,
          ${emailExpr} AS customer_email,
          o.payment_method, o.shipping_method, o.shipping_address,
          ${hasIncorrect ? `(io.order_id IS NOT NULL) AS is_incorrect` : `FALSE AS is_incorrect`},
          ${hasIncorrect ? `io.reason AS incorrect_reason` : `NULL AS incorrect_reason`},
          ${hasIncorrect ? `io.created_at AS incorrect_created_at` : `NULL AS incorrect_created_at`},
          ${hasIncorrect ? `EXISTS (
            SELECT 1
            FROM incorrect_orders io2
            JOIN orders o2 ON o2.id = io2.order_id
            WHERE o2.id <> o.id
              AND (
                ${emailMatchSql}
                OR ${phoneMatchSql}
                OR (
                  lower(regexp_replace(trim(coalesce(o.customer_name,'')), '\\s+', ' ', 'g')) <> ''
                  AND lower(regexp_replace(trim(coalesce(o.shipping_address,'')), '\\s+', ' ', 'g')) <> ''
                  AND lower(regexp_replace(trim(coalesce(o2.customer_name,'')), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(coalesce(o.customer_name,'')), '\\s+', ' ', 'g'))
                  AND lower(regexp_replace(trim(coalesce(o2.shipping_address,'')), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(coalesce(o.shipping_address,'')), '\\s+', ' ', 'g'))
                )
              )
          ) AS has_incorrect_history` : `FALSE AS has_incorrect_history`}
       FROM orders o
       ${hasIncorrect ? `LEFT JOIN incorrect_orders io ON io.order_id = o.id` : ``}
       ORDER BY o.id DESC
       LIMIT 200`
    );

    res.json((q.rows || []).map(o => ({ ...o, order_number: makeOrderNumber(o) })));
  }catch(e){
    console.error('[admin/orders] failed:', e);
    res.status(500).json({ error:'admin_orders_failed', detail:String(e.message || e) });
  }
});

app.get('/api/admin/stats', authOptional, authRequired, adminRequired, async (_req, res) => {
  try{
    // This endpoint is consumed via fetch() in the admin panel.
    // Prevent conditional caching (304 Not Modified) because 304 has no body and breaks JSON parsing.
    res.set('Cache-Control', 'no-store, max-age=0');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');

    const totals = {};

    // Some older DB snapshots don't have this table.
    const hasIncorrect = await tableExists(pool, 'incorrect_orders');

    // Basic counts
    const rTotalOrders = await pool.query(`SELECT COUNT(*)::int AS n FROM orders`);
    totals.orders_total = rTotalOrders.rows[0]?.n || 0;

    // created_at might be missing in very old schemas; if so, keep 0.
    try{
      const rToday = await pool.query(`SELECT COUNT(*)::int AS n FROM orders WHERE created_at >= date_trunc('day', now())`);
      totals.orders_today = rToday.rows[0]?.n || 0;
    }catch(_e){
      totals.orders_today = 0;
    }

    // ---- Revenue (schema-safe: total_cents OR total_price) ----
    const ocols = await getOrdersCols(pool);
    const totalCol = ocols.has('total_cents') ? 'total_cents' : (ocols.has('total_price') ? 'total_price' : null);

    // status column also differs across versions (or may be missing)
    const hasStatus = ocols.has('status');
    const statusOkSql = hasStatus ? `(o.status IS NULL OR o.status <> 'CANCELLED')` : `TRUE`;

    if(totalCol){
      const rRevTotal = await pool.query(`
        SELECT COALESCE(SUM(o.${totalCol}),0)::bigint AS s
        FROM orders o
        ${hasIncorrect ? `LEFT JOIN incorrect_orders io ON io.order_id = o.id` : ``}
        WHERE ${statusOkSql}
        ${hasIncorrect ? `AND io.order_id IS NULL` : ``}
      `);
      totals.revenue_total_cents = Number(rRevTotal.rows[0]?.s || 0);

      const rRev30 = await pool.query(`
        SELECT COALESCE(SUM(o.${totalCol}),0)::bigint AS s
        FROM orders o
        ${hasIncorrect ? `LEFT JOIN incorrect_orders io ON io.order_id = o.id` : ``}
        WHERE o.created_at >= (now() - interval '30 days')
          AND ${statusOkSql}
          ${hasIncorrect ? `AND io.order_id IS NULL` : ``}
      `);
      totals.revenue_30d_cents = Number(rRev30.rows[0]?.s || 0);
    }else{
      totals.revenue_total_cents = 0;
      totals.revenue_30d_cents = 0;
    }

    // ---- Top products (schema-safe across order_items versions) ----
    const icols = await getOrderItemsCols(pool);
    const qtyCol = icols.has('qty') ? 'qty' : (icols.has('quantity') ? 'quantity' : null);
    const priceCol =
      icols.has('unit_price_cents') ? 'unit_price_cents' :
      (icols.has('price_cents') ? 'price_cents' :
      (icols.has('unit_price') ? 'unit_price' :
      (icols.has('price') ? 'price' : null)));

    const nameCol = icols.has('product_name') ? 'product_name' : (icols.has('name') ? 'name' : null);
    const prodIdCol = icols.has('product_id') ? 'product_id' : null;

    // If older schema stores item price in major units (e.g. 19.99) instead of cents,
    // convert to cents on the fly. We treat *_cents columns as already-cents.
    const priceIsCents = !!(priceCol && /_cents$/i.test(priceCol));
    // Build a schema-safe expression that yields price in cents.
    // If price is stored in major units (e.g. 19.99), convert and round to integer cents.
    const priceExpr = priceCol
      ? (priceIsCents
          ? `COALESCE(oi.${priceCol}, 0)`
          : `ROUND(COALESCE(oi.${priceCol}, 0)::numeric * 100)`
        )
      : null;

    let topRows = [];
    // Prefer grouping by product_id; if missing, fallback to grouping by product_name.
    if(qtyCol && priceExpr && (prodIdCol || nameCol)){
      const groupKey = prodIdCol ? `oi.${prodIdCol}` : `oi.${nameCol}`;
      const selectId = prodIdCol ? `oi.${prodIdCol}` : `NULL`;
      const selectName = nameCol ? `MAX(oi.${nameCol})` : (prodIdCol ? `NULL` : `MAX(oi.${groupKey})`);

      // created_at might be missing in some very old schemas.
      // If it fails, retry without the 30-day filter.
      const baseSql = (withDateFilter)=>`
        SELECT
          ${selectId} AS product_id,
          ${selectName} AS product_name,
          COALESCE(SUM(oi.${qtyCol}),0)::int AS qty,
          COALESCE(SUM( (oi.${qtyCol}::numeric) * ((${priceExpr})::numeric) ),0) AS revenue_cents
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        ${hasIncorrect ? `LEFT JOIN incorrect_orders io ON io.order_id = o.id` : ``}
        WHERE ${withDateFilter ? `o.created_at >= (now() - interval '30 days') AND` : ``}
          ${statusOkSql}
          ${hasIncorrect ? `AND io.order_id IS NULL` : ``}
        GROUP BY ${groupKey}
        ORDER BY qty DESC, revenue_cents DESC
        LIMIT 10
      `;

      try{
        try{
          const top = await pool.query(baseSql(true));
          topRows = top.rows || [];
        }catch(_e){
          const top = await pool.query(baseSql(false));
          topRows = top.rows || [];
        }
      }catch(_e2){
        // Do not fail the whole stats endpoint if top-products query fails on an unexpected schema.
        topRows = [];
      }
    }else{
      // If schema is too old / unexpected, return empty list instead of failing.
      topRows = [];
    }

    res.json({ totals, top_products: topRows });
  }catch(e){
    console.error(e);
    res.status(500).json({ error: 'failed' });
  }
});


app.get('/api/admin/orders/:id', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id || 0);

  // Order + linked account (if any)
  const oq = await pool.query(
    `SELECT
        o.*,
        (io.order_id IS NOT NULL) AS is_incorrect,
        io.reason AS incorrect_reason,
        io.created_at AS incorrect_created_at,
        u.id   AS account_id,
        u.email AS account_email,
        u.role AS account_role
     FROM orders o
     LEFT JOIN incorrect_orders io ON io.order_id = o.id
     LEFT JOIN users u ON u.id = o.user_id
     WHERE o.id = $1`,
    [id]
  );
  if (oq.rowCount === 0) return res.status(404).json({ error: 'not_found' });
  const o = oq.rows[0];

  // Auto-check: has this customer ever had an incorrect order before?
  // We compute it server-side (email / phone / name+address) and return a short summary.
  try {
    const histQ = await pool.query(
      `WITH cur AS (
         SELECT
           lower(trim(coalesce($1,''))) AS email_norm,
           regexp_replace(coalesce($2,''), '\\D', '', 'g') AS phone_norm,
           lower(regexp_replace(trim(coalesce($3,'')), '\\s+', ' ', 'g')) AS name_norm,
           lower(regexp_replace(trim(coalesce($4,'')), '\\s+', ' ', 'g')) AS addr_norm
       )
       SELECT ARRAY_REMOVE(ARRAY_AGG(DISTINCT m.match_field), NULL) AS matched_on
       FROM cur
       JOIN (
         SELECT
           CASE WHEN (cur.email_norm <> '' AND lower(trim(coalesce(o2.customer_email,''))) = cur.email_norm) THEN 'email' END AS match_field
         FROM orders o2
         JOIN incorrect_orders io2 ON io2.order_id = o2.id
         WHERE o2.id <> $5
           AND (cur.email_norm <> '' AND lower(trim(coalesce(o2.customer_email,''))) = cur.email_norm)
         UNION ALL
         SELECT
           CASE WHEN (cur.phone_norm <> '' AND regexp_replace(coalesce(o2.customer_phone_norm,''), '\\D', '', 'g') = cur.phone_norm) THEN 'phone' END
         FROM orders o2
         JOIN incorrect_orders io2 ON io2.order_id = o2.id
         WHERE o2.id <> $5
           AND (cur.phone_norm <> '' AND regexp_replace(coalesce(o2.customer_phone_norm,''), '\\D', '', 'g') = cur.phone_norm)
         UNION ALL
         SELECT
           CASE WHEN (
             cur.name_norm <> '' AND cur.addr_norm <> '' AND
             lower(regexp_replace(trim(coalesce(o2.customer_name,'')), '\\s+', ' ', 'g')) = cur.name_norm AND
             lower(regexp_replace(trim(coalesce(o2.shipping_address,'')), '\\s+', ' ', 'g')) = cur.addr_norm
           ) THEN 'name+address' END
         FROM orders o2
         JOIN incorrect_orders io2 ON io2.order_id = o2.id
         WHERE o2.id <> $5
           AND (
             cur.name_norm <> '' AND cur.addr_norm <> '' AND
             lower(regexp_replace(trim(coalesce(o2.customer_name,'')), '\\s+', ' ', 'g')) = cur.name_norm AND
             lower(regexp_replace(trim(coalesce(o2.shipping_address,'')), '\\s+', ' ', 'g')) = cur.addr_norm
           )
       ) m ON true`,
      [o.customer_email, o.customer_phone_norm, o.customer_name, o.shipping_address, o.id]
    );
    const matched_on = (histQ.rows[0] && Array.isArray(histQ.rows[0].matched_on)) ? histQ.rows[0].matched_on.filter(Boolean) : [];
    o.has_incorrect_history = matched_on.length > 0;
    o.incorrect_history_matched_on = matched_on;
  } catch (e) {
    console.error('[incorrect-history] failed for order', o.id, e);
    o.has_incorrect_history = false;
    o.incorrect_history_matched_on = [];
  }

  // Items + product images (if product still exists)
  const iq = await pool.query(
    `SELECT
        oi.*,
        p.image_url AS product_image_url,
        p.image_urls AS product_image_urls
     FROM order_items oi
     LEFT JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = $1
     ORDER BY oi.id ASC`,
    [id]
  );

  const items = (iq.rows || []).map(it => {
    const arr = Array.isArray(it.product_image_urls) ? it.product_image_urls : null;
    const img = (arr && arr.length ? arr[0] : null) || it.product_image_url || null;
    return { ...it, product_image: img };
  });

  res.json({
    ...o,
    order_number: makeOrderNumber(o),
    account: o.account_id ? { id: o.account_id, email: o.account_email, role: o.account_role } : null,
    items
  });
});

app.post('/api/admin/orders/:id/paid', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id || 0);
  await pool.query("UPDATE orders SET paid=true, status='PROCESSING' WHERE id=$1", [id]);
  res.json({ ok:true });
});
app.post('/api/admin/orders/:id/status', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id || 0);
  const status = safeText(req.body.status, 30).toUpperCase();
  const allowed = new Set(['PENDING','PROCESSING','SHIPPED','CANCELLED','COMPLETED']);
  if (!allowed.has(status)) return res.status(400).json({ error:'bad_status' });
  await pool.query('UPDATE orders SET status=$1 WHERE id=$2', [status, id]);
  res.json({ ok:true });
});

app.post('/api/admin/orders/:id/tracking', authOptional, authRequired, adminRequired, async (req, res) => {
  const id = Number(req.params.id || 0);
  const tracking_number = safeText(req.body.tracking_number, 80);
  // Allow empty string to clear tracking number
  await pool.query('UPDATE orders SET tracking_number=$1 WHERE id=$2', [tracking_number || null, id]);
  res.json({ ok:true });
});

initDb()
  .then(() => {
    console.log(`Retroteniski server (${APP_VERSION}) starting`);
    try{ startEmailWorker(); }catch(e){}
    try{ startAbandonedCartWorker(); }catch(e){}

app.listen(PORT, () => console.log('RetroTeniski listening on', PORT));
  })
  .catch((e) => {
    console.error('DB init failed:', e);
    process.exit(1);
  });



async function seedDemoProducts(){
  const c = await pool.query("SELECT COUNT(*)::int AS n FROM products");
  if(c.rows[0].n>0) return;
  const demos = [
    {name:"Retro Gradient Tee", sku:"RT-TEE-001", category:"Streetwear", price_cents:4300, stock_qty:12, short_desc:"Streetwear тениска", description:"Плътна материя, ретро визия.", tags:["tee","retro"], sizes:["S","M","L","XL"], image_url:""},
    {name:"Blue Logo Tee", sku:"RT-TEE-002", category:"Streetwear", price_cents:3400, stock_qty:22, short_desc:"Тениска с лого", description:"Удобна кройка, ежедневно носене.", tags:["tee"], sizes:["S","M","L","XL"], image_url:""},
    {name:"Retro Tote Bag", sku:"RT-BAG-001", category:"Аксесоари", price_cents:1900, stock_qty:40, short_desc:"Платнена чанта", description:"Здрава платнена чанта.", tags:["bag"], sizes:[], image_url:""},
    {name:"Sticker Pack", sku:"RT-STK-001", category:"Аксесоари", price_cents:900, stock_qty:100, short_desc:"Комплект стикери", description:"Стикери ретро стил.", tags:["stickers"], sizes:[], image_url:""},
    {name:"Cap Blue", sku:"RT-CAP-001", category:"Шапки", price_cents:2500, stock_qty:35, short_desc:"Синя шапка", description:"Класическа шапка.", tags:["cap"], sizes:[], image_url:""}
  ];
  for(const p of demos){
    await pool.query(
      "INSERT INTO products(sku,name,category,price_cents,stock_qty,short_desc,description,tags,sizes,image_url,is_active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)",
      [p.sku,p.name,p.category,p.price_cents,p.stock_qty,p.short_desc,p.description,p.tags,p.sizes,p.image_url]
    );
  }
}

