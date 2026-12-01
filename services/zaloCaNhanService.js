/**
 * KET NOI ZALO CA NHAN CUA NHA HANG (thu vien KHONG CHINH THUC zca-js).
 *
 * Zalo khong co API cho tai khoan ca nhan. zca-js gia lap Zalo Web: quan ly
 * quet ma QR bang app Zalo cua so nha hang, may chu giu phien dang nhap va:
 *   - nhan tin khach nhan toi so Zalo do (listener WebSocket) -> luu vao bang
 *     `chat`, day realtime len trang "Chat voi khach hang";
 *   - gui tin nhan vien tra loi tren he thong -> toi Zalo cua khach;
 *   - tim tai khoan Zalo theo so dien thoai (dang nhap bang Zalo, gui ma OTP).
 *
 * RUI RO DA CHAP NHAN (xem trao doi voi chu du an):
 *   - Trai dieu khoan Zalo -> tai khoan co the bi han che / khoa. Nen dung mot
 *     so Zalo RIENG cho nha hang. Gioi han toc do gui ben duoi de giam nguy co.
 *   - Zalo doi giao thuc thi thu vien ngung chay toi khi duoc cap nhat: moi loi
 *     o day chi lam mat kenh Zalo, chat tren web van chay binh thuong.
 *   - Phien dang nhap = quyen dung Zalo cua nha hang -> MA HOA (AES-256-GCM,
 *     khoa dan xuat tu SESSION_SECRET) truoc khi luu, khong bao gio gui ra trinh duyet.
 *   - Chi mot noi duoc dung phien: mo Zalo Web o trinh duyet khac se day ket noi
 *     nay ra (DuplicateConnection) -> trang thai bao ro de quan ly biet.
 */
const crypto = require('crypto');
const path = require('path');
const db = require('../config/db');

let zca = null;
const layZca = () => zca || (zca = require('zca-js'));
const THREAD_USER = 0;

const KHOA_PHIEN = 'zalo.phien';
const GIAN_CACH_GUI_MS = 1500;     // toi thieu giua hai tin gui di
const TOI_DA_GUI_PHUT = 20;        // tran so tin / phut toan he thong

let io = null;
let api = null;
let dangQuet = null;               // { actions } khi dang cho quet QR
let trangThai = { ma: 'chua_ket_noi', qr: null, ten: null, avatar: null, uid: null, loi: null, luc: null };
const datTrangThai = (x) => { trangThai = { ...trangThai, ...x, luc: new Date().toISOString() }; };

// ------------------------------------------------------------------ cau truc CSDL

let daDamBao = false;
async function damBaoCauTruc() {
  if (daDamBao) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS zalo_lien_ket (
      zalo_uid VARCHAR(40) NOT NULL PRIMARY KEY,
      id_kh INT NOT NULL,
      ten_zalo VARCHAR(255) NULL,
      avatar VARCHAR(500) NULL,
      sdt VARCHAR(15) NULL,
      nguon VARCHAR(20) NOT NULL DEFAULT 'tin_nhan',
      tao_luc TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      cap_nhat_luc TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_kh (id_kh)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // "ADD COLUMN / INDEX IF NOT EXISTS" chi MariaDB hieu - MySQL (Railway) bao loi cu phap,
  // nen hoi information_schema truoc roi moi ALTER.
  const [cot] = await db.query(
    "SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat'");
  const coCot = new Set(cot.map((r) => r.c));
  if (!coCot.has('kenh')) await db.query('ALTER TABLE chat ADD COLUMN kenh VARCHAR(10) NULL');
  if (!coCot.has('zalo_msg_id')) await db.query('ALTER TABLE chat ADD COLUMN zalo_msg_id VARCHAR(40) NULL');
  const [cm] = await db.query(
    "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat' AND INDEX_NAME = 'idx_zalo_msg' LIMIT 1");
  if (!cm.length) await db.query('ALTER TABLE chat ADD INDEX idx_zalo_msg (zalo_msg_id)');
  daDamBao = true;
}

// ------------------------------------------------------------------ ma hoa phien

function khoaMaHoa() {
  const bi = process.env.SESSION_SECRET;
  if (!bi) return null;
  return crypto.createHash('sha256').update('zalo-phien|' + bi).digest();
}
function maHoa(obj) {
  const k = khoaMaHoa();
  if (!k) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const du = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), du.toString('base64')].join('.');
}
function giaiMa(s) {
  const k = khoaMaHoa();
  if (!k || !s) return null;
  try {
    const [iv, tag, du] = String(s).split('.').map((x) => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', k, iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(du), d.final()]).toString('utf8'));
  } catch (_) { return null; }
}
async function luuPhien(cred) {
  const s = maHoa(cred);
  if (!s) { console.warn('[zalo] thieu SESSION_SECRET - khong luu phien, khoi dong lai phai quet QR lai'); return; }
  await db.query(`INSERT INTO cau_hinh (khoa, gia_tri, mo_ta) VALUES (?, ?, 'Phien Zalo ca nhan nha hang (ma hoa)')
                  ON DUPLICATE KEY UPDATE gia_tri = VALUES(gia_tri)`, [KHOA_PHIEN, s]);
}
async function docPhien() {
  const [[r]] = await db.query('SELECT gia_tri FROM cau_hinh WHERE khoa = ?', [KHOA_PHIEN]);
  return r ? giaiMa(r.gia_tri) : null;
}
async function xoaPhien() {
  await db.query('DELETE FROM cau_hinh WHERE khoa = ?', [KHOA_PHIEN]);
}

// ------------------------------------------------------------------ ket noi

async function sauKhiDangNhap(apiMoi) {
  api = apiMoi;
  try {
    const tk = await api.fetchAccountInfo();
    const p = (tk && tk.profile) || {};
    datTrangThai({ uid: p.userId || api.getOwnId(), ten: p.displayName || p.zaloName || null, avatar: p.avatar || null, sdt: chuanSdt(p.phoneNumber) });
  } catch (_) {
    try { datTrangThai({ uid: api.getOwnId() }); } catch (__) { /* bo qua */ }
  }
  const l = api.listener;
  l.on('connected', () => datTrangThai({ ma: 'da_ket_noi', loi: null, qr: null }));
  l.on('message', (m) => { xuLyTinDen(m).catch((e) => console.error('[zalo] xu ly tin den:', e.message)); });
  l.on('closed', (code, reason) => {
    const trung = Number(code) === 3000;
    datTrangThai({ ma: 'loi', loi: trung ? 'Zalo Web / phiên khác đang dùng tài khoản này nên kết nối bị ngắt. Đóng nơi kia rồi bấm Kết nối lại.' : `Mất kết nối Zalo (${code}${reason ? ' ' + reason : ''}).` });
  });
  l.on('error', (e) => console.error('[zalo] listener:', e && e.message ? e.message : e));
  l.start({ retryOnClose: true });
  datTrangThai({ ma: 'da_ket_noi', loi: null, qr: null });
}

/** Goi khi khoi dong may chu: co phien da luu thi dang nhap lai, khong can quet QR. */
async function khoiDong(_io) {
  io = _io;
  try {
    await damBaoCauTruc();
    const cred = await docPhien();
    if (!cred) return;
    datTrangThai({ ma: 'dang_ket_noi' });
    const z = new (layZca().Zalo)({ selfListen: true, checkUpdate: false, logging: false });
    await sauKhiDangNhap(await z.login(cred));
  } catch (e) {
    console.error('[zalo] dang nhap lai bang phien da luu that bai:', e.message);
    datTrangThai({ ma: 'loi', loi: 'Phiên Zalo đã hết hạn hoặc bị đăng xuất trên điện thoại – quét QR lại.' });
  }
}

/** Bat dau dang nhap bang QR. Trang quan ly hoi trangThai() de lay anh QR. */
async function batDauQuetQR() {
  await damBaoCauTruc();
  if (trangThai.ma === 'cho_quet' && dangQuet) return trangThaiCongKhai();
  if (api) await ngatKetNoi({ giuPhien: false });
  datTrangThai({ ma: 'cho_quet', qr: null, loi: null, ten: null, avatar: null, uid: null });
  const { Zalo, LoginQRCallbackEventType: E } = layZca();
  const z = new Zalo({ selfListen: true, checkUpdate: false, logging: false });
  let cred = null;
  z.loginQR({}, (ev) => {
    if (ev.type === E.QRCodeGenerated) {
      dangQuet = { actions: ev.actions };
      const anh = String(ev.data.image || '');
      datTrangThai({ ma: 'cho_quet', qr: anh.startsWith('data:') ? anh : 'data:image/png;base64,' + anh });
    } else if (ev.type === E.QRCodeExpired) {
      datTrangThai({ ma: 'het_han_qr', qr: null });
      try { ev.actions.abort(); } catch (_) { /* */ }
    } else if (ev.type === E.QRCodeScanned) {
      datTrangThai({ ma: 'da_quet', ten: ev.data.display_name, avatar: ev.data.avatar });
    } else if (ev.type === E.QRCodeDeclined) {
      datTrangThai({ ma: 'loi', qr: null, loi: 'Đã từ chối đăng nhập trên điện thoại.' });
    } else if (ev.type === E.GotLoginInfo) {
      cred = { cookie: ev.data.cookie, imei: ev.data.imei, userAgent: ev.data.userAgent };
    }
  }).then(async (apiMoi) => {
    dangQuet = null;
    if (cred) await luuPhien(cred);
    await sauKhiDangNhap(apiMoi);
  }).catch((e) => {
    dangQuet = null;
    if (trangThai.ma === 'het_han_qr') return;
    datTrangThai({ ma: 'loi', qr: null, loi: 'Không đăng nhập được Zalo: ' + String(e.message || e).slice(0, 160) });
  });
  return trangThaiCongKhai();
}

async function ngatKetNoi({ giuPhien = false } = {}) {
  try { if (dangQuet) dangQuet.actions.abort(); } catch (_) { /* */ }
  dangQuet = null;
  try { if (api) api.listener.stop(); } catch (_) { /* */ }
  api = null;
  if (!giuPhien) await xoaPhien();
  datTrangThai({ ma: 'chua_ket_noi', qr: null, loi: null, ten: null, avatar: null, uid: null });
}

/** Trang thai an toan de gui ra trinh duyet (khong co cookie / phien). */
function trangThaiCongKhai() {
  return { ...trangThai, ket_noi: !!api && trangThai.ma === 'da_ket_noi' };
}
const daKetNoi = () => !!api && trangThai.ma === 'da_ket_noi';

// ------------------------------------------------------------------ khach <-> Zalo

/** 84xxxxxxxxx / +84... -> 0xxxxxxxxx. Khong hop le -> null. */
function chuanSdt(s) {
  let v = String(s || '').replace(/[^\d+]/g, '');
  if (v.startsWith('+')) v = v.slice(1);
  if (v.startsWith('84') && v.length >= 11) v = '0' + v.slice(2);
  return /^0\d{9}$/.test(v) ? v : null;
}

/** Khach da lien ket voi uid Zalo -> id_kh; chua co -> tao khach (hoac ghep theo SDT). */
async function timHoacTaoKhach(uid, tenTam) {
  await damBaoCauTruc();
  const [[lk]] = await db.query('SELECT id_kh FROM zalo_lien_ket WHERE zalo_uid = ?', [uid]);
  if (lk) return lk.id_kh;
  let ten = tenTam || null, avatar = null, sdt = null;
  try {
    const info = api ? await api.getUserInfo(uid) : null;
    const p = info && info.changed_profiles ? info.changed_profiles[uid] || Object.values(info.changed_profiles)[0] : null;
    if (p) { ten = p.displayName || p.zaloName || ten; avatar = p.avatar || null; sdt = chuanSdt(p.phoneNumber); }
  } catch (_) { /* nguoi la co the khong lay duoc ho so */ }
  ten = bo4Byte(ten) || null;
  let idKh = null;
  if (sdt) {
    const [[kh]] = await db.query('SELECT id FROM khach_hang WHERE sodienthoai = ? ORDER BY id LIMIT 1', [sdt]);
    if (kh) idKh = kh.id;
  }
  if (!idKh) {
    const sdtLuu = sdt || ('ZL_' + BigInt(String(uid).replace(/\D/g, '') || '0').toString(36)).slice(0, 15);
    const mk = await require('../utils/matKhau').bam(crypto.randomBytes(18).toString('base64'));
    const [kq] = await db.query('INSERT INTO khach_hang (ten, sodienthoai, passwords) VALUES (?, ?, ?)', [(ten || 'Khách Zalo').slice(0, 255), sdtLuu, mk]);
    idKh = kq.insertId;
  }
  await db.query(`INSERT INTO zalo_lien_ket (zalo_uid, id_kh, ten_zalo, avatar, sdt, nguon) VALUES (?, ?, ?, ?, ?, 'tin_nhan')
                  ON DUPLICATE KEY UPDATE id_kh = id_kh`, [uid, idKh, ten, avatar, sdt]);
  return idKh;
}

async function uidCuaKhach(idKh) {
  await damBaoCauTruc();
  const [[r]] = await db.query('SELECT zalo_uid FROM zalo_lien_ket WHERE id_kh = ?', [idKh]);
  return r ? r.zalo_uid : null;
}

// ------------------------------------------------------------------ nhan tin

/**
 * CSDL dang dung bo ma utf8 3 byte (config/db.js charset 'utf8', bang chat utf8): ky tu 4 byte
 * (emoji) bi luu thanh ky tu rac. Bo chung truoc khi luu tin / ten Zalo. Ho tro emoji day du can
 * chuyen ca ket noi lan cac bang sang utf8mb4 - viec cua toan he thong, khong lam rieng o day.
 */
const bo4Byte = (s) => (s == null ? s : String(s).replace(/[\u{10000}-\u{10FFFF}]/gu, '').replace(/[\uFE0F\u200D]/g, '').replace(/[ \t]{2,}/g, ' ').trim());

// Tin minh vua gui qua he thong se quay lai listener (selfListen) - bo qua de khong luu hai lan.
const vuaGui = new Map(); // `${uid}|${noi_dung}` -> het han (ms)
const nhoVuaGui = (uid, nd) => vuaGui.set(`${uid}|${bo4Byte(nd)}`, Date.now() + 15000);
function laTinVuaGui(uid, nd) {
  const k = `${uid}|${bo4Byte(nd)}`;
  const h = vuaGui.get(k);
  if (h && h > Date.now()) { vuaGui.delete(k); return true; }
  for (const [kk, hh] of vuaGui) if (hh <= Date.now()) vuaGui.delete(kk);
  return false;
}

/** Doi mot tin Zalo thanh dong `chat` (noi dung + tep dinh kem neu co). */
function docNoiDung(d) {
  const kq = docNoiDungGoc(d);
  if (kq.noi_dung) kq.noi_dung = bo4Byte(kq.noi_dung);
  if (kq.tep && kq.tep.ten_file) kq.tep.ten_file = bo4Byte(kq.tep.ten_file) || 'Tệp từ Zalo';
  return kq;
}
function docNoiDungGoc(d) {
  if (typeof d.content === 'string') return { noi_dung: d.content, tep: null };
  const c = d.content || {};
  const loai = String(d.msgType || '');
  if (loai === 'chat.photo' && c.href) {
    return { noi_dung: String(c.title || c.description || ''), tep: { loai_file: 'image', duong_dan_file: String(c.href).slice(0, 500), ten_file: 'Ảnh từ Zalo', kich_thuoc_file: null } };
  }
  if ((loai === 'share.file' || loai.includes('file')) && c.href) {
    return { noi_dung: '', tep: { loai_file: 'file', duong_dan_file: String(c.href).slice(0, 500), ten_file: String(c.title || 'Tệp từ Zalo').slice(0, 250), kich_thuoc_file: null } };
  }
  if (loai === 'chat.sticker') return { noi_dung: '[Nhãn dán Zalo]', tep: null };
  if (loai === 'chat.voice') return { noi_dung: '[Tin nhắn thoại – nghe trên Zalo]', tep: null };
  if (loai === 'chat.video.msg') return { noi_dung: '[Video – xem trên Zalo]', tep: null };
  if (c.href) return { noi_dung: String(c.title || c.href), tep: null };
  return { noi_dung: `[Tin nhắn Zalo (${loai || 'khác'}) – xem trên điện thoại]`, tep: null };
}

async function xuLyTinDen(m) {
  if (!m || m.type !== THREAD_USER) return;               // bo qua tin nhom
  const d = m.data || {};
  const uid = String(m.threadId || '');
  if (!uid) return;
  // "Cloud cua toi" (Zalo nha hang tu nhan cho chinh minh): noi nhan tin khach gui tren website.
  // Chu nha hang bam Tra loi tin chuyen tiep -> dua cau tra loi ve khach. Khong bao gio tao "khach".
  if (trangThai.uid && uid === String(trangThai.uid)) {
    if (m.isSelf) await xuLyTraLoiTuCloud(d);
    return;
  }
  const { noi_dung: noiDung, tep } = docNoiDung(d);
  if (m.isSelf && laTinVuaGui(uid, noiDung)) return;      // tin he thong vua gui
  // Khach gui ma dang nhap website (quet QR) -> xu ly o zaloDangNhapService, khong luu vao hoi thoai.
  if (!m.isSelf && noiDung && await require('./zaloDangNhapService').xuLyTinMa(uid, noiDung, d.dName || null)) return;
  // Tin minh gui (anh / tep) co the quay lai TRUOC khi guiChoKhach kip ghi zalo_msg_id
  // -> doi mot nhip roi moi doi chieu msgId, tranh luu trung.
  if (m.isSelf) await ngu(2000);
  await damBaoCauTruc();
  if (d.msgId) {
    const [[co]] = await db.query('SELECT id_chat FROM chat WHERE zalo_msg_id = ? LIMIT 1', [String(d.msgId)]);
    if (co) return;
  }
  const idKh = await timHoacTaoKhach(uid, m.isSelf ? null : d.dName);
  const nguoiGui = m.isSelf ? 'nhanvien' : 'khach';
  const eng = require('./engagementService');
  const idChat = await eng.sendMessage(idKh, null, noiDung, nguoiGui, tep);
  await db.query("UPDATE chat SET kenh = 'zalo', zalo_msg_id = ? WHERE id_chat = ?", [d.msgId ? String(d.msgId) : null, idChat]);
  const payload = {
    id_chat: idChat, id_kh: idKh, noi_dung: noiDung, nguoi_gui: nguoiGui, thoigian: new Date(Number(d.ts) || Date.now()),
    kenh: 'zalo', ten_kh: d.dName || null, ten_nv: m.isSelf ? 'Zalo (trên điện thoại)' : null,
    loai_file: tep ? tep.loai_file : null, duong_dan_file: tep ? tep.duong_dan_file : null, ten_file: tep ? tep.ten_file : null, kich_thuoc_file: null,
  };
  phatZalo(idKh, payload);
}

/** Hop thu "Zalo nha hang" la kenh rieng: day cho nhan vien (staff_room), KHONG vao khung chat website. */
function phatZalo(idKh, payload) {
  if (!io) return;
  io.to('staff_room').emit('zalo:tin', payload);
  io.to('staff_room').emit('zalo:hoi-thoai', { id_kh: idKh, nguoi_gui: payload.nguoi_gui, xem_truoc: payload.noi_dung || payload.ten_file || '' });
}

// ------------------------------------------------------------------ tin website -> Zalo nha hang

const KHOA_CHUYEN = 'zalo.chuyen_tin_web';
let batChuyenCache = null;
async function batChuyenTinWeb() {
  if (batChuyenCache !== null) return batChuyenCache;
  const [[r]] = await db.query('SELECT gia_tri FROM cau_hinh WHERE khoa = ?', [KHOA_CHUYEN]);
  batChuyenCache = !r || r.gia_tri !== '0';           // mac dinh BAT
  return batChuyenCache;
}
async function datChuyenTinWeb(bat) {
  await db.query(`INSERT INTO cau_hinh (khoa, gia_tri, mo_ta) VALUES (?, ?, 'Chuyen tin khach nhan tren website ve Zalo nha hang')
                  ON DUPLICATE KEY UPDATE gia_tri = VALUES(gia_tri)`, [KHOA_CHUYEN, bat ? '1' : '0']);
  batChuyenCache = !!bat;
}
const THE_KHACH = (id) => `[KH#${id}]`;

/**
 * Khach nhan tren website -> chuyen ban sao vao "Cloud cua toi" cua Zalo nha hang (chi dien thoai
 * nha hang thay, khach khong nhan gi). Kem the [KH#id] de khi chu nha hang bam Tra loi tin nay,
 * he thong biet tra loi cho khach nao.
 */
async function chuyenTinWeb(idKh, { ten, sdt, noiDung, tep } = {}) {
  if (!daKetNoi() || !trangThai.uid || !(await batChuyenTinWeb())) return { chuyen: false };
  const nd = String(noiDung || '').trim() || (tep ? (tep.loai_file === 'image' ? '[Ảnh]' : `[Tệp: ${tep.ten_file || 'đính kèm'}]`) : '');
  if (!nd) return { chuyen: false };
  const soHien = sdt && !String(sdt).startsWith('ZL_') && !String(sdt).startsWith('QR_') ? ` · ${sdt}` : '';
  const tin = `🌐 Khách nhắn trên website ${THE_KHACH(idKh)}
👤 ${ten || 'Khách'}${soHien}
“${nd.slice(0, 900)}”

↩ Bấm giữ tin này → Trả lời để gửi lại cho khách.`;
  try {
    await xepHang(async () => { nhoVuaGui(String(trangThai.uid), tin); return api.sendMessage(tin, String(trangThai.uid), THREAD_USER); });
    return { chuyen: true };
  } catch (e) {
    console.error('[zalo] chuyen tin web:', e.message);
    return { chuyen: false, ly_do: e.message };
  }
}

/** Chu nha hang tra loi (trich dan) tin chuyen tiep trong Cloud -> gui cau tra loi cho khach. */
async function xuLyTraLoiTuCloud(d) {
  const q = d.quote;
  if (!q || typeof d.content !== 'string') return;
  const the = /\[KH#(\d+)\]/.exec(String(q.msg || ''));
  if (!the) return;
  const idKh = Number(the[1]);
  const noiDung = d.content.trim();
  if (!noiDung) return;
  await damBaoCauTruc();
  if (d.msgId) {
    const [[co]] = await db.query('SELECT id_chat FROM chat WHERE zalo_msg_id = ? LIMIT 1', [`cloud:${d.msgId}`]);
    if (co) return;
  }
  const [[kh]] = await db.query('SELECT id FROM khach_hang WHERE id = ?', [idKh]);
  if (!kh) return;
  const eng = require('./engagementService');
  const idChat = await eng.sendMessage(idKh, null, noiDung, 'nhanvien');
  await db.query('UPDATE chat SET zalo_msg_id = ? WHERE id_chat = ?', [d.msgId ? `cloud:${d.msgId}` : null, idChat]);
  // Tin web -> tra loi cung chi o khung chat website (hai kenh tach rieng).
  const payload = { id_chat: idChat, id_kh: idKh, noi_dung: noiDung, nguoi_gui: 'nhanvien', thoigian: new Date(), ten_nv: 'Zalo nhà hàng' };
  if (io) {
    io.to(`room_${idKh}`).emit('new-message', payload);
    io.to('staff_room').emit('chat:hoi-thoai', { id_kh: idKh, kenh: 'zalo', nguoi_gui: 'nhanvien', xem_truoc: noiDung });
  }
}

// ------------------------------------------------------------------ gui tin

let hangDoi = Promise.resolve();
let lanGuiCuoi = 0;
const lichSuGui = [];
const ngu = (ms) => new Promise((r) => setTimeout(r, ms));

/** Xep hang gui: cach nhau >= GIAN_CACH_GUI_MS, toi da TOI_DA_GUI_PHUT tin / phut. */
function xepHang(viec) {
  const p = hangDoi.then(async () => {
    const bayGio = Date.now();
    while (lichSuGui.length && lichSuGui[0] < bayGio - 60000) lichSuGui.shift();
    if (lichSuGui.length >= TOI_DA_GUI_PHUT) throw new Error(`Đã gửi ${TOI_DA_GUI_PHUT} tin Zalo trong 1 phút – chờ một chút để tránh bị Zalo khóa.`);
    const cho = lanGuiCuoi + GIAN_CACH_GUI_MS - Date.now();
    if (cho > 0) await ngu(cho);
    try { return await viec(); } finally { lanGuiCuoi = Date.now(); lichSuGui.push(lanGuiCuoi); }
  });
  hangDoi = p.catch(() => {});
  return p;
}

/**
 * Gui tin nhan vien tra loi toi Zalo cua khach.
 * @returns {{gui: boolean, ly_do?: string, msg_id?: string}}
 */
async function guiChoKhach(idKh, noiDung, tep = null, idChat = null) {
  if (!daKetNoi()) return { gui: false, ly_do: 'Zalo nhà hàng chưa kết nối.' };
  const uid = await uidCuaKhach(idKh);
  if (!uid) return { gui: false, ly_do: 'Khách chưa liên kết Zalo.' };
  const msg = String(noiDung || '');
  const dinhKem = [];
  if (tep && tep.duong_dan_file && String(tep.duong_dan_file).startsWith('/uploads/chat/')) {
    dinhKem.push(path.join(__dirname, '..', 'public', String(tep.duong_dan_file).replace(/^\/+/, '')));
  }
  if (!msg && !dinhKem.length) return { gui: false, ly_do: 'Tin trống.' };
  // Khach hoi tren WEBSITE (Zalo cua khach khong co cau hoi do) -> trich cau hoi vao dau tin
  // Zalo de khach doc trong Zalo van hieu dau duoi. Chi trich tin web SAU tin cuoi da di qua Zalo.
  const noiDungGui = msg;
  try {
    const kq = await xepHang(async () => {
      nhoVuaGui(uid, noiDungGui);
      return api.sendMessage(dinhKem.length ? { msg: noiDungGui, attachments: dinhKem } : noiDungGui, uid, THREAD_USER);
    });
    const msgId = kq && kq.message ? String(kq.message.msgId) : (kq && kq.attachment && kq.attachment[0] ? String(kq.attachment[0].msgId) : null);
    if (idChat) await db.query("UPDATE chat SET kenh = 'zalo', zalo_msg_id = ? WHERE id_chat = ?", [msgId, idChat]);
    return { gui: true, msg_id: msgId };
  } catch (e) {
    return { gui: false, ly_do: 'Zalo không gửi được: ' + String(e.message || e).slice(0, 160) };
  }
}

/**
 * Nhan vien tra loi trong hop thu "Zalo nha hang": gui toi Zalo cua khach, gui duoc moi luu
 * vao hoi thoai Zalo (kenh 'zalo'). Tra ve payload da luu hoac nem loi de giao dien bao.
 */
async function nhanVienGuiZalo(idKh, idNv, tenNv, noiDung, tep = null) {
  const kq = await guiChoKhach(idKh, noiDung, tep, null);
  if (!kq.gui) throw new Error(kq.ly_do || 'Không gửi được qua Zalo.');
  const eng = require('./engagementService');
  const idChat = await eng.sendMessage(idKh, idNv || null, bo4Byte(noiDung), 'nhanvien', tep);
  await db.query("UPDATE chat SET kenh = 'zalo', zalo_msg_id = ? WHERE id_chat = ?", [kq.msg_id, idChat]);
  const payload = {
    id_chat: idChat, id_kh: idKh, noi_dung: noiDung, nguoi_gui: 'nhanvien', thoigian: new Date(), ten_nv: tenNv || null, kenh: 'zalo',
    loai_file: tep ? tep.loai_file : null, duong_dan_file: tep ? tep.duong_dan_file : null, ten_file: tep ? tep.ten_file : null, kich_thuoc_file: tep ? tep.kich_thuoc_file : null,
  };
  phatZalo(idKh, payload);
  return payload;
}

/** Tim tai khoan Zalo theo so dien thoai. Khong thay -> null. */
async function timTheoSdt(sdt) {
  if (!daKetNoi()) throw new Error('Zalo nhà hàng chưa kết nối.');
  const s = chuanSdt(sdt);
  if (!s) return null;
  try {
    const u = await api.findUser(s);
    if (!u || !u.uid) return null;
    return { uid: String(u.uid), ten: u.display_name || u.zalo_name || null, avatar: u.avatar || null };
  } catch (_) { return null; }
}

/** Gui mot tin he thong (vd ma OTP) toi uid Zalo - khong luu vao hoi thoai. */
async function guiTinHeThong(uid, noiDung) {
  if (!daKetNoi()) throw new Error('Zalo nhà hàng chưa kết nối.');
  return xepHang(async () => { nhoVuaGui(uid, noiDung); return api.sendMessage(noiDung, uid, THREAD_USER); });
}

/** Thong ke cho trang quan ly. */
async function thongKe() {
  await damBaoCauTruc();
  const [[a]] = await db.query('SELECT COUNT(*) AS so_khach, SUM(nguon = \'dang_nhap\') AS dang_nhap FROM zalo_lien_ket');
  const [[b]] = await db.query("SELECT COUNT(*) AS hom_nay FROM chat WHERE kenh = 'zalo' AND DATE(thoigian) = CURDATE()");
  return { so_khach: Number(a.so_khach) || 0, dang_nhap: Number(a.dang_nhap) || 0, tin_hom_nay: Number(b.hom_nay) || 0 };
}

// Cho test: thay api gia.
function _datApiGia(a, ma = 'da_ket_noi', uid = undefined) { api = a; datTrangThai({ ma, ...(uid !== undefined ? { uid } : {}) }); }

module.exports = {
  damBaoCauTruc, khoiDong, batDauQuetQR, ngatKetNoi, trangThaiCongKhai, daKetNoi,
  chuanSdt, timHoacTaoKhach, uidCuaKhach, xuLyTinDen, guiChoKhach, timTheoSdt, guiTinHeThong, thongKe,
  chuyenTinWeb, batChuyenTinWeb, datChuyenTinWeb, nhanVienGuiZalo,
  maHoa, giaiMa, docNoiDung, bo4Byte, _datApiGia,
};
