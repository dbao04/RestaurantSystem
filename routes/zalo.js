/**
 * ZALO CA NHAN CUA NHA HANG
 *   GET  /staff/zalo                    trang ket noi (Ban dieu hanh): quet QR, trang thai, ngat
 *   GET  /api/staff/zalo/trang-thai     trang thai + anh QR (trang hoi lai khi dang cho quet)
 *   POST /api/staff/zalo/ket-noi        bat dau dang nhap bang QR
 *   POST /api/staff/zalo/ngat           dang xuat, xoa phien da luu
 *   POST /dang-nhap-zalo/gui-ma         khach: gui ma OTP toi Zalo cua so dien thoai
 *   POST /dang-nhap-zalo/xac-nhan       khach: nhap ma -> dang nhap
 *   POST /dang-nhap-zalo/qr/tao         khach: tao ma ngan + QR mo chat Zalo nha hang
 *   GET  /dang-nhap-zalo/qr/trang-thai  khach: da gui ma qua Zalo chua (hoi moi 2s)
 *   POST /dang-nhap-zalo/qr/hoan-tat    khach: nhap SDT de xac minh hoac bo qua
 */
const express = require('express');
const zalo = require('../services/zaloCaNhanService');
const dn = require('../services/zaloDangNhapService');

const router = express.Router();
const bat = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const laDieuHanh = (req) => require('../services/phanQuyenVaiTro').laDieuHanh(req.session || {}, req.hoSo);
function canQuanLy(req, res, next) {
  if (laDieuHanh(req)) return next();
  const api = req.originalUrl.startsWith('/api/');
  if (api) return res.status(403).json({ ok: false, thong_bao: 'Chỉ Ban điều hành được quản lý kết nối Zalo.' });
  if (req.session && req.session.stafflogin) {
    return res.status(403).render('error', { title: 'Không có quyền truy cập', statusCode: 403, hoSo: res.locals.hoSo || null,
      message: 'Kết nối Zalo nhà hàng dành cho Ban điều hành (Quản lý nhà hàng, Trợ lý quản lý).' });
  }
  return res.redirect('/staff/login');
}

router.get('/staff/zalo', canQuanLy, bat(async (req, res) => {
  res.render('staff/zalo', {
    title: 'Kết nối Zalo nhà hàng', activePage: 'zalo',
    tt: zalo.trangThaiCongKhai(), tk: await zalo.thongKe().catch(() => ({ so_khach: 0, dang_nhap: 0, tin_hom_nay: 0 })),
    coKhoaMaHoa: !!process.env.SESSION_SECRET,
    chuyenTinWeb: await zalo.batChuyenTinWeb().catch(() => true),
  });
}));
router.get('/api/staff/zalo/trang-thai', canQuanLy, (req, res) => res.json({ ok: true, ...zalo.trangThaiCongKhai() }));
router.post('/api/staff/zalo/ket-noi', canQuanLy, bat(async (req, res) => res.json({ ok: true, ...(await zalo.batDauQuetQR()) })));
router.post('/api/staff/zalo/chuyen-tin-web', canQuanLy, bat(async (req, res) => {
  await zalo.datChuyenTinWeb(!!(req.body || {}).bat);
  res.json({ ok: true, bat: await zalo.batChuyenTinWeb() });
}));
router.post('/api/staff/zalo/ngat', canQuanLy, bat(async (req, res) => { await zalo.ngatKetNoi(); res.json({ ok: true }); }));

// ------------------------------------------------------------------ khach dang nhap bang Zalo
const ipCua = (req) => String(req.ip || (req.socket && req.socket.remoteAddress) || '').slice(0, 64);
function traLoi(res, e) {
  if (e instanceof dn.LoiZalo) return res.status(e.ma).json({ ok: false, thong_bao: e.message });
  console.error('[zalo-dang-nhap]', e);
  return res.status(500).json({ ok: false, thong_bao: 'Hệ thống đang bận, vui lòng thử lại.' });
}
router.post('/dang-nhap-zalo/gui-ma', bat(async (req, res) => {
  try { res.json(await dn.guiMa((req.body || {}).sdt, ipCua(req))); } catch (e) { traLoi(res, e); }
}));
/** Dat phien khach - cung cac truong voi POST /login (server.js). */
function dangNhapPhien(req, res, kh, them = {}) {
  req.session.userlogin = true;
  req.session.userId = kh.id;
  req.session.usersdt = kh.sodienthoai;
  req.session.username = kh.ten;
  req.session.dangNhapZalo = true;
  delete req.session.phaiDoiMatKhau;
  delete req.session.zaloQr;
  const tiep = require('../middleware/auth').duongTiepHopLe(req.session.tiepSauDangNhap);
  delete req.session.tiepSauDangNhap;
  req.session.save(() => res.json({ ok: true, ten: kh.ten, moi: kh.moi, tiep: tiep || '/', ...them }));
}
router.post('/dang-nhap-zalo/xac-nhan', bat(async (req, res) => {
  try { dangNhapPhien(req, res, await dn.xacNhan((req.body || {}).sdt, (req.body || {}).ma)); } catch (e) { traLoi(res, e); }
}));

// Quet QR: token nam trong phien (khong gui ra trinh duyet), trinh duyet chi thay ma ngan + anh QR.
router.post('/dang-nhap-zalo/qr/tao', bat(async (req, res) => {
  try {
    const kq = await dn.taoMaQR(ipCua(req));
    req.session.zaloQr = kq.token;
    const { token, ...congKhai } = kq;
    req.session.save(() => res.json({ ok: true, ...congKhai }));
  } catch (e) { traLoi(res, e); }
}));
router.get('/dang-nhap-zalo/qr/trang-thai', bat(async (req, res) => {
  try {
    if (!req.session.zaloQr) return res.status(404).json({ ok: false, thong_bao: 'Chưa tạo mã – tải lại trang.' });
    const kq = await dn.trangThaiQR(req.session.zaloQr);
    if (kq.trang_thai === 'xong') return dangNhapPhien(req, res, kq.khach, { trang_thai: 'xong' });
    res.json({ ok: true, ...kq });
  } catch (e) { traLoi(res, e); }
}));
router.post('/dang-nhap-zalo/qr/hoan-tat', bat(async (req, res) => {
  try {
    if (!req.session.zaloQr) return res.status(404).json({ ok: false, thong_bao: 'Chưa tạo mã – tải lại trang.' });
    const b = req.body || {};
    dangNhapPhien(req, res, await dn.hoanTatQR(req.session.zaloQr, { sdt: b.sdt, boQua: !!b.bo_qua }), { trang_thai: 'xong' });
  } catch (e) { traLoi(res, e); }
}));

// ------------------------------------------------------------------ Zalo Login chinh thuc (OAuth)
// Khong phu thuoc Zalo nha hang - chi can ZALO_APP_ID / ZALO_APP_SECRET (services/zaloOauthService.js).
const oa = require('../services/zaloOauthService');
const loiTrangDangNhap = (req, res, msg, ma = 400) =>
  res.status(ma).render('login', { title: res.locals.t ? res.locals.t('tai_khoan.dang_nhap') : 'Đăng nhập', error: msg });

router.get('/dang-nhap-zalo/oauth', (req, res) => {
  try {
    const url = oa.batDau(req);
    req.session.save(() => res.redirect(url));
  } catch (e) { loiTrangDangNhap(req, res, e.message, e.ma || 500); }
});
router.get('/dang-nhap-zalo/oauth/callback', bat(async (req, res) => {
  try {
    const hoSo = await oa.xuLyCallback(req);
    const kh = await oa.timKhach(hoSo);
    if (kh) {
      // Da noi tai khoan -> dang nhap luon (dangNhapPhien tra JSON; o day can chuyen trang).
      req.session.userlogin = true; req.session.userId = kh.id; req.session.usersdt = kh.sodienthoai;
      req.session.username = kh.ten; req.session.dangNhapZalo = true; delete req.session.phaiDoiMatKhau;
      const tiep = require('../middleware/auth').duongTiepHopLe(req.session.tiepSauDangNhap);
      delete req.session.tiepSauDangNhap;
      return req.session.save(() => res.redirect(tiep || '/'));
    }
    req.session.zaloOauthCho = { ...hoSo, luc: Date.now(), sai: 0 };
    req.session.save(() => res.redirect('/dang-nhap-zalo/hoan-tat'));
  } catch (e) {
    if (!(e instanceof oa.LoiOauth)) console.error('[zalo-oauth]', e);
    loiTrangDangNhap(req, res, e instanceof oa.LoiOauth ? e.message : 'Không đăng nhập được bằng Zalo – vui lòng thử lại.', e.ma || 500);
  }
}));
const choHopLe = (req) => {
  const c = req.session.zaloOauthCho;
  return c && Date.now() - c.luc < 15 * 60000 ? c : null;
};
router.get('/dang-nhap-zalo/hoan-tat', (req, res) => {
  const c = choHopLe(req);
  if (!c) return res.redirect('/login');
  res.render('dang-nhap-zalo', { title: res.locals.t('zalo.ht_tieu_de'), hoSo: c });
});
router.post('/dang-nhap-zalo/hoan-tat', bat(async (req, res) => {
  const c = choHopLe(req);
  if (!c) return res.status(410).json({ ok: false, thong_bao: 'Phiên đăng nhập Zalo đã hết hạn – vui lòng đăng nhập lại.' });
  if (c.sai >= 5) return res.status(429).json({ ok: false, thong_bao: 'Nhập sai mật khẩu quá nhiều lần – vui lòng đăng nhập lại sau.' });
  const b = req.body || {};
  try {
    const kh = await oa.hoanTat(c, { sdt: b.sdt, matKhau: b.mat_khau, boQua: !!b.bo_qua });
    delete req.session.zaloOauthCho;
    dangNhapPhien(req, res, kh);
  } catch (e) {
    if (e instanceof oa.LoiOauth) {
      if (e.ma === 401) { c.sai += 1; req.session.zaloOauthCho = c; }
      return req.session.save(() => res.status(e.ma).json({ ok: false, thong_bao: e.message }));
    }
    console.error('[zalo-oauth] hoan tat:', e);
    res.status(500).json({ ok: false, thong_bao: 'Hệ thống đang bận, vui lòng thử lại.' });
  }
}));

module.exports = router;
