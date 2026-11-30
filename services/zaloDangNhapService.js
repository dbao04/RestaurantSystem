/**
 * DANG NHAP BANG ZALO (qua Zalo ca nhan cua nha hang - zaloCaNhanService).
 *
 *   1. Khach nhap so dien thoai.
 *   2. He thong tim tai khoan Zalo dang ky so do (findUser) va GUI MA 6 SO toi
 *      chinh Zalo do bang Zalo nha hang.
 *   3. Khach nhap ma -> dang nhap. Nhan duoc ma nghia la khach DANG GIU Zalo cua
 *      so dien thoai -> so dien thoai da xac minh, lay luon ten / anh Zalo.
 *   4. Tai khoan khach (khach_hang) theo so dien thoai: co thi dang nhap vao,
 *      chua co thi tao moi; lien ket uid Zalo de chat hai chieu qua Zalo.
 *
 * Khong dung Zalo Login (OAuth) chinh thuc vi no KHONG tra so dien thoai cho
 * web thuong; cach nay vua co so vua co ten. Khi co App ID Zalo co the them OAuth.
 *
 * Chong lam dung: ma luu dang bam, het han 5 phut, sai 5 lan la huy; gui lai
 * cach 60 giay, toi da 5 lan / so / gio va 10 lan / IP / gio. Thong bao loi
 * KHONG tiet lo ten Zalo cua so dien thoai (tranh do thong tin nguoi khac).
 */
const crypto = require('crypto');
const db = require('../config/db');
const zalo = require('./zaloCaNhanService');

const HAN_PHUT = 5;
const SAI_TOI_DA = 5;
const CHO_GUI_LAI_GIAY = 60;
const TOI_DA_SO_GIO = 5;
const TOI_DA_IP_GIO = 10;

class LoiZalo extends Error { constructor(msg, ma = 400) { super(msg); this.ma = ma; } }

let daDamBao = false;
async function damBao() {
  if (daDamBao) return;
  await zalo.damBaoCauTruc();
  await db.query(`
    CREATE TABLE IF NOT EXISTS zalo_otp (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sdt VARCHAR(15) NOT NULL,
      ma_bam CHAR(64) NOT NULL,
      zalo_uid VARCHAR(40) NOT NULL,
      ten_zalo VARCHAR(255) NULL,
      avatar VARCHAR(500) NULL,
      ip VARCHAR(64) NULL,
      het_han DATETIME NOT NULL,
      so_lan_sai TINYINT NOT NULL DEFAULT 0,
      da_dung TINYINT(1) NOT NULL DEFAULT 0,
      tao_luc TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_sdt (sdt, tao_luc), KEY idx_ip (ip, tao_luc)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  daDamBao = true;
}

const bam = (sdt, ma) => crypto.createHash('sha256').update(`${sdt}|${ma}|${process.env.SESSION_SECRET || 'zalo-otp'}`).digest('hex');
const anSo = (s) => s.slice(0, 3) + '****' + s.slice(-3);

async function guiMa(sdtNhap, ip) {
  await damBao();
  if (!zalo.daKetNoi()) throw new LoiZalo('Đăng nhập bằng Zalo đang tạm ngưng – vui lòng đăng nhập bằng mật khẩu.', 503);
  const sdt = zalo.chuanSdt(sdtNhap);
  if (!sdt) throw new LoiZalo('Số điện thoại không hợp lệ (10 số, bắt đầu bằng 0).');
  const [[g]] = await db.query(
    `SELECT COUNT(*) AS n, MAX(tao_luc) AS cuoi, TIMESTAMPDIFF(SECOND, MAX(tao_luc), NOW()) AS giay
       FROM zalo_otp WHERE sdt = ? AND tao_luc > NOW() - INTERVAL 1 HOUR`, [sdt]);
  if (g.cuoi && Number(g.giay) < CHO_GUI_LAI_GIAY) throw new LoiZalo(`Vừa gửi mã – chờ ${CHO_GUI_LAI_GIAY - Number(g.giay)} giây rồi gửi lại.`, 429);
  if (Number(g.n) >= TOI_DA_SO_GIO) throw new LoiZalo('Số này đã yêu cầu mã quá nhiều lần – thử lại sau 1 giờ.', 429);
  if (ip) {
    const [[i]] = await db.query('SELECT COUNT(*) AS n FROM zalo_otp WHERE ip = ? AND tao_luc > NOW() - INTERVAL 1 HOUR', [ip]);
    if (Number(i.n) >= TOI_DA_IP_GIO) throw new LoiZalo('Quá nhiều yêu cầu mã từ thiết bị này – thử lại sau.', 429);
  }
  const u = await zalo.timTheoSdt(sdt);
  if (!u) throw new LoiZalo('Không tìm thấy Zalo của số này (chưa đăng ký Zalo hoặc đã tắt "cho phép tìm bằng số điện thoại"). Hãy đăng nhập bằng mật khẩu.', 404);
  const ma = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await db.query(
    `INSERT INTO zalo_otp (sdt, ma_bam, zalo_uid, ten_zalo, avatar, ip, het_han) VALUES (?, ?, ?, ?, ?, ?, NOW() + INTERVAL ? MINUTE)`,
    [sdt, bam(sdt, ma), u.uid, zalo.bo4Byte(u.ten), u.avatar, ip || null, HAN_PHUT]);
  try {
    await zalo.guiTinHeThong(u.uid, `Mã đăng nhập Nhà Hàng Bảo Đoàn: ${ma}\nMã có hiệu lực ${HAN_PHUT} phút. Không chia sẻ mã này cho bất kỳ ai, kể cả nhân viên nhà hàng.`);
  } catch (e) {
    throw new LoiZalo('Chưa gửi được mã qua Zalo – thử lại sau ít phút hoặc đăng nhập bằng mật khẩu.', 502);
  }
  return { ok: true, sdt_an: anSo(sdt), han_phut: HAN_PHUT };
}

/**
 * Kiem ma; dung -> tra ve khach da lien ket Zalo { id, ten, sodienthoai, moi }.
 */
async function xacNhan(sdtNhap, maNhap) {
  await damBao();
  const sdt = zalo.chuanSdt(sdtNhap);
  const ma = String(maNhap || '').replace(/\D/g, '');
  if (!sdt || ma.length !== 6) throw new LoiZalo('Nhập đúng số điện thoại và mã 6 số.');
  const [[o]] = await db.query(
    'SELECT * FROM zalo_otp WHERE sdt = ? AND da_dung = 0 AND het_han > NOW() ORDER BY id DESC LIMIT 1', [sdt]);
  if (!o) throw new LoiZalo('Mã đã hết hạn hoặc chưa được gửi – bấm gửi lại mã.');
  if (o.so_lan_sai >= SAI_TOI_DA) throw new LoiZalo('Nhập sai quá nhiều lần – bấm gửi lại mã mới.', 429);
  const dung = crypto.timingSafeEqual(Buffer.from(o.ma_bam, 'hex'), Buffer.from(bam(sdt, ma), 'hex'));
  if (!dung) {
    await db.query('UPDATE zalo_otp SET so_lan_sai = so_lan_sai + 1 WHERE id = ?', [o.id]);
    const con = SAI_TOI_DA - o.so_lan_sai - 1;
    throw new LoiZalo(con > 0 ? `Mã không đúng – còn ${con} lần thử.` : 'Nhập sai quá nhiều lần – bấm gửi lại mã mới.');
  }
  await db.query('UPDATE zalo_otp SET da_dung = 1 WHERE id = ?', [o.id]);
  return lienKetKhach({ sdt, uid: o.zalo_uid, ten: zalo.bo4Byte(o.ten_zalo), avatar: o.avatar });
}

/** Tai khoan theo SDT (tao neu chua co), gop khach "ZL_" da nhan tin truoc do, lien ket uid. */
async function lienKetKhach({ sdt, uid, ten, avatar }) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[theoSdt]] = await conn.query('SELECT id, ten, sodienthoai FROM khach_hang WHERE sodienthoai = ? ORDER BY id LIMIT 1 FOR UPDATE', [sdt]);
    const [[lk]] = await conn.query('SELECT z.id_kh, k.sodienthoai FROM zalo_lien_ket z JOIN khach_hang k ON k.id = z.id_kh WHERE z.zalo_uid = ? FOR UPDATE', [uid]);
    let idKh;
    let moi = false;
    if (theoSdt) {
      idKh = theoSdt.id;
      // Khach da nhan tin Zalo truoc khi dang nhap (tai khoan tam "ZL_...") -> chuyen hoi thoai sang tai khoan that.
      if (lk && lk.id_kh !== idKh && String(lk.sodienthoai || '').startsWith('ZL_')) {
        await conn.query('UPDATE chat SET id_kh = ? WHERE id_kh = ?', [idKh, lk.id_kh]);
      }
    } else if (lk && String(lk.sodienthoai || '').startsWith('ZL_')) {
      idKh = lk.id_kh;                                   // nang tai khoan tam thanh tai khoan that
      await conn.query('UPDATE khach_hang SET sodienthoai = ? WHERE id = ?', [sdt, idKh]);
    } else {
      const mk = await require('../utils/matKhau').bam(crypto.randomBytes(18).toString('base64'));
      const [kq] = await conn.query('INSERT INTO khach_hang (ten, sodienthoai, passwords) VALUES (?, ?, ?)', [(ten || 'Khách Zalo').slice(0, 255), sdt, mk]);
      idKh = kq.insertId;
      moi = true;
    }
    // Moi khach mot uid, moi uid mot khach.
    await conn.query('DELETE FROM zalo_lien_ket WHERE id_kh = ? AND zalo_uid <> ?', [idKh, uid]);
    await conn.query(
      `INSERT INTO zalo_lien_ket (zalo_uid, id_kh, ten_zalo, avatar, sdt, nguon) VALUES (?, ?, ?, ?, ?, 'dang_nhap')
       ON DUPLICATE KEY UPDATE id_kh = VALUES(id_kh), ten_zalo = VALUES(ten_zalo), avatar = VALUES(avatar), sdt = VALUES(sdt), nguon = 'dang_nhap'`,
      [uid, idKh, ten, avatar, sdt]);
    const [[kh]] = await conn.query('SELECT id, ten, sodienthoai FROM khach_hang WHERE id = ?', [idKh]);
    await conn.commit();
    return { ...kh, moi };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// =====================================================================================
// DANG NHAP BANG QUET MA QR
//   1. Trang dang nhap tao ma ngan "BDxxxxx" (5 phut) + ma QR mo khung chat Zalo nha hang
//      (https://zalo.me/<so nha hang>). Token bi mat cua ma nam trong PHIEN trinh duyet.
//   2. Khach quet QR bang app Zalo -> khung chat nha hang mo ra -> gui ma.
//   3. Listener Zalo nhan ma tu uid X -> ghi nhan "da quet" + uid / ten Zalo, tra loi xac nhan.
//   4. Trinh duyet (hoi moi 2 giay) thay da quet: uid da lien ket tai khoan -> dang nhap luon;
//      chua -> hoi so dien thoai, xac minh bang findUser(so).uid === X (khong can OTP) hoac
//      bo qua (tai khoan Zalo chua co so).
// KHONG bao gio dang nhap vao Zalo CUA KHACH - khach chi chu dong nhan tin cho nha hang.
// =====================================================================================
const HAN_QR_PHUT = 5;
const TOI_DA_QR_IP_GIO = 15;
const KY_TU = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // bo 0/O, 1/I de doc khong nham

let daDamBaoQR = false;
async function damBaoQR() {
  if (daDamBaoQR) return;
  await damBao();
  await db.query(`
    CREATE TABLE IF NOT EXISTS zalo_dn_qr (
      id INT AUTO_INCREMENT PRIMARY KEY,
      ma VARCHAR(8) NOT NULL,
      token_bam CHAR(64) NOT NULL,
      trang_thai VARCHAR(12) NOT NULL DEFAULT 'cho',
      zalo_uid VARCHAR(40) NULL,
      ten_zalo VARCHAR(255) NULL,
      ip VARCHAR(64) NULL,
      het_han DATETIME NOT NULL,
      tao_luc TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ma (ma), UNIQUE KEY uq_token (token_bam), KEY idx_ip (ip, tao_luc)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  daDamBaoQR = true;
}
const bamToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

async function taoMaQR(ip) {
  await damBaoQR();
  if (!zalo.daKetNoi()) throw new LoiZalo('Đăng nhập bằng Zalo đang tạm ngưng – vui lòng đăng nhập bằng mật khẩu.', 503);
  if (ip) {
    const [[i]] = await db.query('SELECT COUNT(*) AS n FROM zalo_dn_qr WHERE ip = ? AND tao_luc > NOW() - INTERVAL 1 HOUR', [ip]);
    if (Number(i.n) >= TOI_DA_QR_IP_GIO) throw new LoiZalo('Tạo mã quá nhiều lần – thử lại sau.', 429);
  }
  // Ma cu het han qua 1 ngay thi don (bang nho, giai phong ma de dung lai).
  await db.query("DELETE FROM zalo_dn_qr WHERE het_han < NOW() - INTERVAL 1 DAY");
  const token = crypto.randomBytes(24).toString('hex');
  let ma = null;
  for (let lan = 0; lan < 8 && !ma; lan++) {
    const thu = 'BD' + Array.from({ length: 5 }, () => KY_TU[crypto.randomInt(0, KY_TU.length)]).join('');
    try {
      await db.query('INSERT INTO zalo_dn_qr (ma, token_bam, ip, het_han) VALUES (?, ?, ?, NOW() + INTERVAL ? MINUTE)', [thu, bamToken(token), ip || null, HAN_QR_PHUT]);
      ma = thu;
    } catch (e) { if (e.code !== 'ER_DUP_ENTRY') throw e; }
  }
  if (!ma) throw new LoiZalo('Không tạo được mã – thử lại.', 500);
  const tt = zalo.trangThaiCongKhai();
  const link = tt.sdt ? `https://zalo.me/${tt.sdt}` : null;
  const qr = link ? await require('qrcode').toDataURL(link, { width: 280, margin: 1, errorCorrectionLevel: 'M' }) : null;
  return { ma, token, link, qr, ten_zalo_nha_hang: tt.ten || null, han_phut: HAN_QR_PHUT };
}

/**
 * Listener goi khi co tin 1-1 toi Zalo nha hang. Tin chua ma dang nhap -> xu ly, tra true
 * (khong luu vao hoi thoai). Khong phai ma -> false.
 */
async function xuLyTinMa(uid, noiDung, tenTam) {
  const m = /\bBD[-\s]?([A-Z0-9]{5})\b/i.exec(String(noiDung || ''));
  if (!m) return false;
  await damBaoQR();
  const ma = 'BD' + m[1].toUpperCase();
  const [kq] = await db.query(
    "UPDATE zalo_dn_qr SET trang_thai = 'da_quet', zalo_uid = ?, ten_zalo = ? WHERE ma = ? AND trang_thai = 'cho' AND het_han > NOW()",
    [uid, tenTam ? zalo.bo4Byte(String(tenTam)).slice(0, 255) : null, ma]);
  const ok = kq.affectedRows > 0;
  try {
    await zalo.guiTinHeThong(uid, ok
      ? `Đã nhận mã ${ma}. Quay lại trang web Nhà Hàng Bảo Đoàn để hoàn tất đăng nhập.\nNếu bạn không vừa đăng nhập, hãy bỏ qua tin này.`
      : `Mã ${ma} không đúng hoặc đã hết hạn. Hãy tải lại trang đăng nhập để lấy mã mới.`);
  } catch (_) { /* tra loi that bai khong anh huong dang nhap */ }
  return true;
}

async function dongQR(token) {
  await damBaoQR();
  const [[r]] = await db.query('SELECT *, het_han < NOW() AS qua_han FROM zalo_dn_qr WHERE token_bam = ?', [bamToken(token || '')]);
  return r || null;
}

/**
 * Trinh duyet hoi trang thai. Tra ve:
 *   { trang_thai: 'cho' | 'het_han' }                     - chua quet / qua han
 *   { trang_thai: 'can_sdt', ten }                       - da quet, uid chua co tai khoan
 *   { trang_thai: 'xong', khach }                        - dang nhap duoc ngay
 */
async function trangThaiQR(token) {
  const r = await dongQR(token);
  if (!r) throw new LoiZalo('Mã đăng nhập không tồn tại – tải lại trang.', 404);
  if (r.trang_thai === 'da_dung') throw new LoiZalo('Mã đã được dùng – tải lại trang để lấy mã mới.', 410);
  if (r.trang_thai === 'cho') return { trang_thai: r.qua_han ? 'het_han' : 'cho' };
  // da_quet: uid da lien ket voi tai khoan co so that -> dang nhap luon.
  const [[lk]] = await db.query(
    'SELECT k.id, k.ten, k.sodienthoai FROM zalo_lien_ket z JOIN khach_hang k ON k.id = z.id_kh WHERE z.zalo_uid = ?', [r.zalo_uid]);
  if (lk && !String(lk.sodienthoai || '').startsWith('ZL_')) {
    await db.query("UPDATE zalo_dn_qr SET trang_thai = 'da_dung' WHERE id = ?", [r.id]);
    await db.query("UPDATE zalo_lien_ket SET nguon = 'dang_nhap' WHERE zalo_uid = ?", [r.zalo_uid]);
    return { trang_thai: 'xong', khach: { ...lk, moi: false } };
  }
  return { trang_thai: 'can_sdt', ten: r.ten_zalo };
}

/**
 * Sau khi quet: khach nhap so (xac minh = so do dang ky dung Zalo vua nhan ma), hoac bo qua.
 */
async function hoanTatQR(token, { sdt = null, boQua = false } = {}) {
  const r = await dongQR(token);
  if (!r || r.trang_thai !== 'da_quet') throw new LoiZalo('Phiên quét mã không còn hiệu lực – tải lại trang.', 410);
  let khach;
  if (!boQua) {
    const s = zalo.chuanSdt(sdt);
    if (!s) throw new LoiZalo('Số điện thoại không hợp lệ (10 số, bắt đầu bằng 0).');
    const u = await zalo.timTheoSdt(s);
    if (!u) throw new LoiZalo('Không tìm thấy Zalo của số này (có thể đã tắt "cho phép tìm bằng số điện thoại"). Bấm "Bỏ qua" để đăng nhập không kèm số.', 404);
    if (u.uid !== r.zalo_uid) throw new LoiZalo('Số này không phải số của tài khoản Zalo vừa gửi mã. Nhập đúng số đăng ký Zalo của bạn.');
    khach = await lienKetKhach({ sdt: s, uid: r.zalo_uid, ten: u.ten || r.ten_zalo, avatar: u.avatar });
  } else {
    // Khong kem so: dung / tao tai khoan Zalo tam (ZL_...) cua uid nay.
    const idKh = await zalo.timHoacTaoKhach(r.zalo_uid, r.ten_zalo);
    await db.query("UPDATE zalo_lien_ket SET nguon = 'dang_nhap' WHERE zalo_uid = ?", [r.zalo_uid]);
    const [[k]] = await db.query('SELECT id, ten, sodienthoai FROM khach_hang WHERE id = ?', [idKh]);
    khach = { ...k, moi: false };
  }
  await db.query("UPDATE zalo_dn_qr SET trang_thai = 'da_dung' WHERE id = ?", [r.id]);
  return khach;
}

module.exports = { LoiZalo, guiMa, xacNhan, lienKetKhach, anSo, taoMaQR, xuLyTinMa, trangThaiQR, hoanTatQR };
