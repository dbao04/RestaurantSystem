/**
 * DANG NHAP ZALO CHINH THUC (Zalo Login - OAuth v4, PKCE) cho KHACH.
 *
 * Khac hai cach dang nhap qua Zalo nha hang (zaloDangNhapService - gui ma OTP / quet QR
 * gui ma), cach nay KHONG can Zalo nha hang ket noi: khach bam nut -> trang cua Zalo (may
 * tinh hien QR de quet bang app, dien thoai mo app) -> bam Cho phep -> quay ve, dang nhap.
 *
 * Can: ung dung tren developers.zalo.me (App ID + Secret Key), khai bao Callback URL
 * <APP_URL>/dang-nhap-zalo/oauth/callback (HTTPS, ten mien da xac thuc voi Zalo).
 * Bien moi truong: ZALO_APP_ID, ZALO_APP_SECRET, (tuy chon) ZALO_OAUTH_CALLBACK.
 *
 * Zalo chi tra MA ZALO (rieng cho ung dung), TEN, ANH - KHONG co so dien thoai. Lan dau,
 * khach co the nhap so (so da co tai khoan -> phai nhap mat khau tai khoan do de noi,
 * tranh chiem tai khoan nguoi khac) hoac bo qua (tai khoan Zalo chua co so, "ZO_...").
 *
 * LUU Y: tai lieu Zalo dung trang bang JavaScript nen khong doi chieu tu dong duoc; cac dia
 * chi duoi day theo OAuth v4 hien hanh. Lan chay that dau tien voi App ID se xac nhan -
 * Zalo tra loi gi, thong bao loi hien nguyen van de sua dung cho nay.
 */
const crypto = require('crypto');
const db = require('../config/db');

const URL_XIN_QUYEN = 'https://oauth.zaloapp.com/v4/permission';
const URL_TOKEN = 'https://oauth.zaloapp.com/v4/access_token';
const URL_HO_SO = 'https://graph.zalo.me/v2.0/me?fields=id,name,picture';

class LoiOauth extends Error { constructor(msg, ma = 400) { super(msg); this.ma = ma; } }

const appId = () => String(process.env.ZALO_APP_ID || '').trim();
const appSecret = () => String(process.env.ZALO_APP_SECRET || '').trim();
const daCauHinh = () => !!(appId() && appSecret());

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** PKCE: code_verifier ngau nhien 43 ky tu, code_challenge = base64url(SHA-256(verifier)). */
function taoPkce() {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/** Dia chi callback: bien ZALO_OAUTH_CALLBACK, khong co thi APP_URL, cuoi cung la host cua yeu cau. */
function diaChiCallback(req) {
  if (process.env.ZALO_OAUTH_CALLBACK) return process.env.ZALO_OAUTH_CALLBACK;
  const goc = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  return goc.replace(/\/+$/, '') + '/dang-nhap-zalo/oauth/callback';
}

/** Buoc 1: tao link sang trang xin quyen cua Zalo, luu verifier + state vao phien. */
function batDau(req) {
  if (!daCauHinh()) throw new LoiOauth('Chưa cấu hình đăng nhập Zalo (thiếu ZALO_APP_ID / ZALO_APP_SECRET).', 503);
  const { verifier, challenge } = taoPkce();
  const state = b64url(crypto.randomBytes(16));
  req.session.zaloOauth = { verifier, state, callback: diaChiCallback(req), luc: Date.now() };
  const q = new URLSearchParams({ app_id: appId(), redirect_uri: req.session.zaloOauth.callback, code_challenge: challenge, state });
  return `${URL_XIN_QUYEN}?${q.toString()}`;
}

/** Buoc 2: Zalo goi ve callback (?code&state) -> doi lay access token -> doc ho so. */
async function xuLyCallback(req) {
  const cho = req.session.zaloOauth;
  delete req.session.zaloOauth;
  if (!cho || Date.now() - cho.luc > 10 * 60000) throw new LoiOauth('Phiên đăng nhập Zalo đã hết hạn – vui lòng bấm đăng nhập lại.');
  if (!req.query.state || req.query.state !== cho.state) throw new LoiOauth('Yêu cầu đăng nhập không hợp lệ (sai state) – vui lòng thử lại.');
  if (req.query.error || !req.query.code) throw new LoiOauth('Bạn đã hủy hoặc Zalo từ chối đăng nhập.');

  const r = await fetch(URL_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', secret_key: appSecret() },
    body: new URLSearchParams({ code: String(req.query.code), app_id: appId(), grant_type: 'authorization_code', code_verifier: cho.verifier }),
  });
  const tk = await r.json().catch(() => ({}));
  if (!tk.access_token) {
    console.error('[zalo-oauth] doi token that bai:', r.status, JSON.stringify(tk).slice(0, 300));
    throw new LoiOauth(`Zalo không cấp quyền đăng nhập${tk.error_description || tk.message ? ': ' + (tk.error_description || tk.message) : ''}.`, 502);
  }
  const r2 = await fetch(URL_HO_SO, { headers: { access_token: tk.access_token } });
  const hs = await r2.json().catch(() => ({}));
  if (!hs.id) {
    console.error('[zalo-oauth] doc ho so that bai:', r2.status, JSON.stringify(hs).slice(0, 300));
    throw new LoiOauth('Không đọc được thông tin tài khoản Zalo – vui lòng thử lại.', 502);
  }
  const anh = hs.picture && hs.picture.data ? hs.picture.data.url : (typeof hs.picture === 'string' ? hs.picture : null);
  return { id: String(hs.id), ten: boEmoji(hs.name) || 'Khách Zalo', avatar: anh || null };
}

const boEmoji = (s) => (s == null ? s : String(s).replace(/[\u{10000}-\u{10FFFF}]/gu, '').replace(/[️‍]/g, '').trim());

// ------------------------------------------------------------------ tai khoan
let daDamBao = false;
async function damBao() {
  if (daDamBao) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS zalo_oauth_lien_ket (
      zalo_id VARCHAR(40) NOT NULL PRIMARY KEY,
      id_kh INT NOT NULL,
      ten_zalo VARCHAR(255) NULL,
      avatar VARCHAR(500) NULL,
      tao_luc TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      lan_cuoi TIMESTAMP NULL,
      UNIQUE KEY uq_kh (id_kh)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  daDamBao = true;
}

/** Ma Zalo da noi voi tai khoan -> khach; chua -> null (can buoc hoan tat). */
async function timKhach(hoSo) {
  await damBao();
  const [[r]] = await db.query(
    'SELECT k.id, k.ten, k.sodienthoai FROM zalo_oauth_lien_ket z JOIN khach_hang k ON k.id = z.id_kh WHERE z.zalo_id = ?', [hoSo.id]);
  if (r) await db.query('UPDATE zalo_oauth_lien_ket SET ten_zalo = ?, avatar = ?, lan_cuoi = NOW() WHERE zalo_id = ?', [hoSo.ten, hoSo.avatar, hoSo.id]);
  return r || null;
}

const chuanSdt = (s) => {
  let v = String(s || '').replace(/[^\d+]/g, '');
  if (v.startsWith('+')) v = v.slice(1);
  if (v.startsWith('84') && v.length >= 11) v = '0' + v.slice(2);
  return /^0\d{9}$/.test(v) ? v : null;
};

/**
 * Lan dau dang nhap: noi ma Zalo voi tai khoan.
 *   - boQua       -> tai khoan moi khong kem so (sodienthoai "ZO_...").
 *   - sdt moi     -> tai khoan moi voi so do.
 *   - sdt da co   -> chi noi khi nhap DUNG mat khau tai khoan do (chong chiem tai khoan).
 * @returns {{id, ten, sodienthoai, moi}} | throws LoiOauth (ma 409 = can mat khau)
 */
async function hoanTat(hoSo, { sdt = null, matKhau = null, boQua = false } = {}) {
  await damBao();
  const mk = require('../utils/matKhau');
  const daCo = await timKhach(hoSo);
  if (daCo) return { ...daCo, moi: false };
  let idKh;
  let moi = false;
  if (boQua) {
    const so = ('ZO_' + BigInt(String(hoSo.id).replace(/\D/g, '') || '0').toString(36)).slice(0, 15);
    const [[kh]] = await db.query('SELECT id FROM khach_hang WHERE sodienthoai = ?', [so]);
    if (kh) idKh = kh.id;
    else {
      const [kq] = await db.query('INSERT INTO khach_hang (ten, sodienthoai, passwords) VALUES (?, ?, ?)',
        [hoSo.ten.slice(0, 255), so, await mk.bam(crypto.randomBytes(18).toString('base64'))]);
      idKh = kq.insertId; moi = true;
    }
  } else {
    const s = chuanSdt(sdt);
    if (!s) throw new LoiOauth('Số điện thoại không hợp lệ (10 số, bắt đầu bằng 0).');
    const [[kh]] = await db.query('SELECT id, passwords FROM khach_hang WHERE sodienthoai = ? ORDER BY id LIMIT 1', [s]);
    if (kh) {
      if (!matKhau) throw new LoiOauth('Số này đã có tài khoản – nhập mật khẩu của tài khoản đó để liên kết với Zalo.', 409);
      if (!(await mk.khop(String(matKhau), kh.passwords))) throw new LoiOauth('Mật khẩu không đúng.', 401);
      idKh = kh.id;
    } else {
      const [kq] = await db.query('INSERT INTO khach_hang (ten, sodienthoai, passwords) VALUES (?, ?, ?)',
        [hoSo.ten.slice(0, 255), s, await mk.bam(crypto.randomBytes(18).toString('base64'))]);
      idKh = kq.insertId; moi = true;
    }
  }
  await db.query('DELETE FROM zalo_oauth_lien_ket WHERE id_kh = ? AND zalo_id <> ?', [idKh, hoSo.id]);
  await db.query(`INSERT INTO zalo_oauth_lien_ket (zalo_id, id_kh, ten_zalo, avatar, lan_cuoi) VALUES (?, ?, ?, ?, NOW())
                  ON DUPLICATE KEY UPDATE id_kh = VALUES(id_kh), ten_zalo = VALUES(ten_zalo), avatar = VALUES(avatar), lan_cuoi = NOW()`,
  [hoSo.id, idKh, hoSo.ten, hoSo.avatar]);
  const [[k]] = await db.query('SELECT id, ten, sodienthoai FROM khach_hang WHERE id = ?', [idKh]);
  return { ...k, moi };
}

module.exports = { LoiOauth, daCauHinh, taoPkce, diaChiCallback, batDau, xuLyCallback, timKhach, hoanTat, URL_XIN_QUYEN, URL_TOKEN, URL_HO_SO };
