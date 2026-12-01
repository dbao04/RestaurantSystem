/**
 * SINH NOI TIEP DU LIEU KHACH AN MO PHONG (sau migration 003).
 *
 * Migration 003 sinh 12 thang 01/08/2025 -> 03/08/2026. Tu 04/08/2026 toi nay gan
 * nhu trong, nen moi chuc nang du bao ("8 tuan gan nhat", "du lieu ban toi ngay X",
 * he so mua vu) dang dung so lieu cu. Script nay lap khoang trong do bang CUNG quy
 * luat cua 003 (he so thu, thang, ngay le, khung gio, kich ban bua an, tang truong
 * nhe theo thoi gian) de 12 thang gan nhat lien mach toi hom qua.
 *
 *   node scripts/moPhongNoiTiep.js --thu        chi in so lieu se sinh, khong ghi
 *   node scripts/moPhongNoiTiep.js              sinh that
 *   node scripts/moPhongNoiTiep.js --den 2026-12-15   doi ngay ket thuc
 *
 * AN TOAN
 *   - Moi dong deu gan co mo phong nhu 003: hopdong.la_du_lieu_mo_phong = 1,
 *     xuat_kho.ly_do = 'ban_hang_mo_phong', phieu_nhap.ghi_chu = 'mo_phong'
 *     (so_luong_con_lai = 0 -> KHONG cong vao ton kho that).
 *   - Chay lai: chi xoa du lieu MO PHONG trong DUNG khoang ngay cua script roi sinh
 *     lai (PRNG co seed -> cung ket qua). Don that / du lieu 003 khong bi dung toi.
 *   - Don sinh ra da thanh toan (3) hoac trang thai 2 nhu 003 - khong co don "dang
 *     mo" (0/1/5/6) nen khong lan vao KDS, so do ban, chot cuoi ngay.
 */
require('dotenv').config({ override: true });
const db = require('../config/db');

const args = process.argv.slice(2);
const CHAY_THU = args.includes('--thu');
const iDen = args.indexOf('--den');
const homQua = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })();

const GOC_003 = '2025-08-01';          // ngay dau cua 003 - de tinh he so tang truong noi tiep
const TU = '2026-08-04';               // ngay sau ngay cuoi cua 003
const DEN = iDen >= 0 ? args[iDen + 1] : homQua;
const SEED = 20261201;

// --------------------------------------------------------------------- quy luat (giong 003)
function taoRng(seed) {
  let a = seed >>> 0;
  return function () {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = taoRng(SEED);
const rand = () => rng();
const randInt = (min, max) => Math.floor(rand() * (max - min + 1)) + min;
const chon = (arr) => arr[Math.floor(rand() * arr.length)];
function nhieuChuan(mean = 0, sd = 1) {
  const u = Math.max(rand(), 1e-9);
  const v = Math.max(rand(), 1e-9);
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
const HE_SO_THU = [1.42, 0.84, 0.80, 0.86, 0.95, 1.26, 1.58];
const HE_SO_THANG = { 1: 1.18, 2: 1.10, 3: 0.94, 4: 1.02, 5: 1.06, 6: 1.12, 7: 1.15, 8: 1.08, 9: 0.96, 10: 0.98, 11: 1.04, 12: 1.25 };
const NGAY_LE = {
  '2026-09-02': 1.7,   // Quoc khanh
  '2026-09-25': 1.35,  // Trung thu (15/8 am lich)
  '2026-10-20': 1.5,   // Phu nu Viet Nam
  '2026-11-20': 1.45,  // Nha giao Viet Nam
  '2026-12-24': 1.9, '2026-12-25': 1.8, '2026-12-31': 2.0,
};
const PHAN_BO_GIO = [[10, 3], [11, 12], [12, 16], [13, 9], [14, 4], [15, 3], [16, 4], [17, 7], [18, 15], [19, 18], [20, 14], [21, 7]];
const KICH_BAN = [
  { ten: 'gia_dinh', trong_so: 24, so_khach: [4, 8], loai_don: 'tai_cho', nhom: [
    { pool: 'sashimi', p: 0.85, sl: [1, 2] }, { pool: 'sushi', p: 0.95, sl: [2, 4] }, { pool: 'nuong', p: 0.8, sl: [1, 2] },
    { pool: 'com', p: 0.6, sl: [1, 2] }, { pool: 'khai_vi', p: 0.7, sl: [1, 2] }, { pool: 'nuoc_ngot', p: 0.85, sl: [2, 4] }] },
  { ten: 'nhau', trong_so: 18, so_khach: [3, 6], loai_don: 'tai_cho', nhom: [
    { pool: 'sashimi', p: 0.95, sl: [1, 3] }, { pool: 'nuong', p: 0.9, sl: [2, 3] }, { pool: 'khai_vi', p: 0.8, sl: [1, 2] }, { pool: 'bia', p: 0.95, sl: [3, 8] }] },
  { ten: 'trua_van_phong', trong_so: 22, so_khach: [1, 3], loai_don: 'tai_cho', gio_uu_tien: [11, 12, 13], nhom: [
    { pool: 'com', p: 0.7, sl: [1, 2] }, { pool: 'mi', p: 0.55, sl: [1, 1] }, { pool: 'sup', p: 0.45, sl: [1, 1] }, { pool: 'nuoc_re', p: 0.9, sl: [1, 2] }] },
  { ten: 'cap_doi', trong_so: 13, so_khach: [2, 2], loai_don: 'tai_cho', gio_uu_tien: [18, 19, 20], nhom: [
    { pool: 'sashimi', p: 0.8, sl: [1, 2] }, { pool: 'sushi', p: 0.9, sl: [1, 3] }, { pool: 'trang_mieng', p: 0.75, sl: [1, 2] }, { pool: 'nuoc_ngot', p: 0.8, sl: [2, 2] }] },
  { ten: 'lau_nhom', trong_so: 8, so_khach: [4, 8], loai_don: 'tai_cho', gio_uu_tien: [18, 19, 20], nhom: [
    { pool: 'lau', p: 1.0, sl: [1, 2] }, { pool: 'khai_vi', p: 0.7, sl: [1, 2] }, { pool: 'bia', p: 0.75, sl: [2, 6] }, { pool: 'com', p: 0.4, sl: [1, 1] }] },
  { ten: 'mang_ve', trong_so: 9, so_khach: [1, 2], loai_don: 'mang_ve', nhom: [
    { pool: 'sushi', p: 0.85, sl: [1, 3] }, { pool: 'com', p: 0.6, sl: [1, 1] }, { pool: 'nuoc_re', p: 0.5, sl: [1, 2] }] },
  { ten: 'giao_hang', trong_so: 6, so_khach: [1, 4], loai_don: 'giao_hang', nhom: [
    { pool: 'sushi', p: 0.8, sl: [1, 3] }, { pool: 'com', p: 0.65, sl: [1, 2] }, { pool: 'mon_nong', p: 0.5, sl: [1, 1] }, { pool: 'nuoc_ngot', p: 0.6, sl: [1, 3] }] },
];
const NHOM_DANH_MUC = {
  sashimi: ['SASHIMI', 'SASHIMI COMBO'], sushi: ['GUNKAN', 'NIGIRI', 'SUSHI COMBO', 'MAKI', 'TEMAKI', 'RICE ROLL'],
  nuong: ['GRILLED', 'TEPPAN YAKI'], mon_nong: ['HOT DISH', 'TEMPURA'], khai_vi: ['APPERTIZER', 'SALAD', 'JAPANESE OYSTER'],
  sup: ['SOUP'], mi: ['NOODLE'], lau: ['HOT POT'], com: ['RICE'], trang_mieng: ['DESSERT'],
  nuoc_ngot: ['DRINK'], nuoc_re: ['DRINK'], bia: ['SAKE - BEER'],
};
const LOC_TEN = { nuoc_re: (ten) => /NƯỚC SUỐI|TRÀ|COCA|SPRITE|STING/i.test(ten) };
const LOAI_TIEC = ['Sinh nhật', 'Họp mặt gia đình', 'Liên hoan công ty', 'Hẹn hò', 'Ăn thường', 'Tiếp khách'];

const iso = (d) => d.toISOString().slice(0, 10);
function* duyetNgay(tu, den) {
  const d = new Date(tu + 'T00:00:00Z');
  const cuoi = new Date(den + 'T00:00:00Z');
  while (d <= cuoi) { yield new Date(d); d.setUTCDate(d.getUTCDate() + 1); }
}
function chonGio(kb) {
  if (kb.gio_uu_tien && rand() < 0.8) return chon(kb.gio_uu_tien);
  const tong = PHAN_BO_GIO.reduce((s, [, w]) => s + w, 0);
  let r = rand() * tong;
  for (const [gio, w] of PHAN_BO_GIO) { r -= w; if (r <= 0) return gio; }
  return 19;
}
function chonKichBan() {
  const tong = KICH_BAN.reduce((s, k) => s + k.trong_so, 0);
  let r = rand() * tong;
  for (const k of KICH_BAN) { r -= k.trong_so; if (r <= 0) return k; }
  return KICH_BAN[0];
}

// --------------------------------------------------------------------- chay
async function main() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(DEN) || DEN < TU) throw new Error(`Ngay ket thuc khong hop le: ${DEN}`);
  console.log(`=== Sinh noi tiep du lieu mo phong ${TU} -> ${DEN}${CHAY_THU ? ' (CHAY THU - khong ghi)' : ''} ===`);

  const [mons] = await db.query(
    `SELECT m.id_mon, m.name_mon, m.gia_mon, m.images, l.name_loai FROM monan m JOIN loai_mon l ON l.id_loai = m.id_loai WHERE m.tinhtrang = 1`);
  const tenNen = (s) => String(s).replace(/^\s*\d+\.\s*/, '').trim().toUpperCase();
  const theoDm = new Map();
  for (const m of mons) { const k = tenNen(m.name_loai); if (!theoDm.has(k)) theoDm.set(k, []); theoDm.get(k).push(m); }
  const pool = {};
  const rong = [];
  for (const [nhom, dsDm] of Object.entries(NHOM_DANH_MUC)) {
    pool[nhom] = [];
    for (const dm of dsDm) for (const m of theoDm.get(dm) || []) if (!LOC_TEN[nhom] || LOC_TEN[nhom](m.name_mon)) pool[nhom].push(m);
    if (!pool[nhom].length) rong.push(nhom);
  }
  if (rong.length) throw new Error(`Nhom mon rong: ${rong.join(', ')} - kiem tra ten danh muc trong loai_mon.`);
  const [khachs] = await db.query("SELECT id FROM khach_hang WHERE sodienthoai NOT LIKE 'QR\\_%' AND sodienthoai NOT LIKE 'ZL\\_%'");
  const idKhachs = khachs.map((k) => k.id);

  // Chi so ngay noi tiep 003 -> he so tang truong tiep tuc tang deu.
  const ngayGoc = new Date(GOC_003 + 'T00:00:00Z');
  const rows = [];
  const tieuHao = new Map();
  let soDon = 0, soNgay = 0;
  for (const d of duyetNgay(TU, DEN)) {
    const ngay = iso(d);
    const chiSo = Math.round((d - ngayGoc) / 86400000);
    const heSo = HE_SO_THU[d.getUTCDay()] * (HE_SO_THANG[d.getUTCMonth() + 1] || 1) * (NGAY_LE[ngay] || 1) * (1 + 0.12 * (chiSo / 368));
    const soDonNgay = Math.max(0, Math.round(38 * heSo + nhieuChuan(0, 4)));
    soNgay++;
    for (let i = 0; i < soDonNgay; i++) {
      const kb = chonKichBan();
      const gio = chonGio(kb);
      const gioDat = `${String(gio).padStart(2, '0')}:${String(randInt(0, 59)).padStart(2, '0')}:00`;
      const sesis = `SIM${ngay.replace(/-/g, '')}${String(i).padStart(3, '0')}`;
      const soKhach = randInt(kb.so_khach[0], kb.so_khach[1]);
      const idUser = rand() < 0.45 && idKhachs.length ? chon(idKhachs) : 0;
      const loaiTiec = chon(LOAI_TIEC);
      const tinhTrang = rand() < 0.04 ? 2 : 3;
      const daChon = new Set();
      for (const g of kb.nhom) {
        if (rand() > g.p) continue;
        const ds = pool[g.pool];
        const soMon = randInt(g.sl[0], g.sl[1]);
        for (let k = 0; k < soMon; k++) {
          const mon = chon(ds);
          if (daChon.has(mon.id_mon)) continue;
          daChon.add(mon.id_mon);
          const nhieu = g.pool === 'bia' || g.pool === 'nuoc_ngot' || g.pool === 'nuoc_re';
          const sl = nhieu ? randInt(1, Math.min(4, Math.ceil(soKhach / 1.5) + 1)) : randInt(1, 2);
          rows.push([sesis, mon.id_mon, mon.name_mon, idUser, ngay, gioDat.slice(0, 5), sl, loaiTiec, String(soKhach),
            mon.gia_mon, mon.gia_mon * sl, mon.images || '', tinhTrang, 1, ngay, gioDat, kb.loai_don, 1]);
          if (tinhTrang === 3) { const key = `${ngay}|${mon.id_mon}`; tieuHao.set(key, (tieuHao.get(key) || 0) + sl); }
        }
      }
      if (daChon.size) soDon++;
    }
  }
  const doanhThu = rows.filter((r) => r[12] === 3).reduce((s, r) => s + Number(r[10]), 0);
  console.log(`  ${soNgay} ngay · ${soDon} don · ${rows.length} dong mon · doanh thu mo phong ${Math.round(doanhThu).toLocaleString('vi-VN')}d`);

  // Xuat kho theo cong thuc (gop ngay x nguyen lieu), hao hut 2-6% nhu 003.
  const [cts] = await db.query('SELECT id_mon, id_nl, so_luong_tieu_hao FROM cong_thuc');
  const ctMon = new Map();
  for (const c of cts) { if (!ctMon.has(c.id_mon)) ctMon.set(c.id_mon, []); ctMon.get(c.id_mon).push(c); }
  const xuat = new Map();
  for (const [key, sl] of tieuHao) {
    const [ngay, idMon] = key.split('|');
    for (const c of ctMon.get(Number(idMon)) || []) { const k = `${ngay}|${c.id_nl}`; xuat.set(k, (xuat.get(k) || 0) + c.so_luong_tieu_hao * sl); }
  }
  const xuatRows = [...xuat].map(([k, sl]) => { const [ngay, idNl] = k.split('|'); return [Number(idNl), Math.round(sl * (1.02 + rand() * 0.04) * 1000) / 1000, 'ban_hang_mo_phong', ngay]; });
  console.log(`  ${xuatRows.length} dong xuat kho mo phong`);

  if (CHAY_THU) { console.log('Chay thu xong - chua ghi gi.'); await db.end(); return; }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // Chay lai an toan: chi xoa du lieu MO PHONG trong dung khoang ngay nay.
    const [x1] = await conn.query('DELETE FROM hopdong WHERE la_du_lieu_mo_phong = 1 AND ngay_dat BETWEEN ? AND ?', [TU, DEN]);
    const [x2] = await conn.query("DELETE FROM xuat_kho WHERE ly_do = 'ban_hang_mo_phong' AND ngay_xuat BETWEEN ? AND ?", [TU, DEN]);
    const [pnCu] = await conn.query("SELECT id_pn FROM phieu_nhap WHERE ghi_chu = 'mo_phong' AND ngay_nhap BETWEEN ? AND ?", [TU, DEN]);
    if (pnCu.length) {
      await conn.query('DELETE FROM chi_tiet_phieu_nhap WHERE id_pn IN (?)', [pnCu.map((p) => p.id_pn)]);
      await conn.query('DELETE FROM phieu_nhap WHERE id_pn IN (?)', [pnCu.map((p) => p.id_pn)]);
    }
    if (x1.affectedRows || x2.affectedRows || pnCu.length) console.log(`  ~ xoa mo phong cu trong khoang: ${x1.affectedRows} dong don, ${x2.affectedRows} xuat kho, ${pnCu.length} phieu nhap`);

    const COT = `(sesis, id_mon, name_mon, id_user, dates, tg, soluong, noidung, so_user, gia, thanhtien, images,
                  tinhtrang, trangthai_bep, ngay_dat, gio_dat, loai_don, la_du_lieu_mo_phong)`;
    for (let i = 0; i < rows.length; i += 500) {
      const lo = rows.slice(i, i + 500);
      await conn.query(`INSERT INTO hopdong ${COT} VALUES ${lo.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').join(',')}`, lo.flat());
    }
    for (let i = 0; i < xuatRows.length; i += 500) {
      const lo = xuatRows.slice(i, i + 500);
      await conn.query(`INSERT INTO xuat_kho (id_nl, so_luong, ly_do, ngay_xuat) VALUES ${lo.map(() => '(?,?,?,?)').join(',')}`, lo.flat());
    }
    // Phieu nhap thu Hai hang tuan (so_luong_con_lai = 0: chi la lich su gia nhap, khong cong ton).
    const [nls] = await conn.query('SELECT id_nl, gia_von, han_su_dung_ngay FROM nguyen_lieu WHERE gia_von > 0');
    const [nccs] = await conn.query('SELECT id_ncc FROM nha_cung_cap WHERE trangthai = 1');
    const tb = new Map();
    for (const [k, sl] of xuat) { const id = Number(k.split('|')[1]); tb.set(id, (tb.get(id) || 0) + sl / soNgay); }
    let soPhieu = 0;
    for (const d of duyetNgay(TU, DEN)) {
      if (d.getUTCDay() !== 1) continue;
      const ngay = iso(d);
      const [pn] = await conn.query('INSERT INTO phieu_nhap (ma_phieu, id_ncc, ngay_nhap, ghi_chu, trangthai) VALUES (?, ?, ?, ?, 1)',
        [`PN${ngay.replace(/-/g, '')}`, nccs.length ? chon(nccs).id_ncc : null, ngay, 'mo_phong']);
      let tong = 0;
      const ct = [];
      for (const nl of nls) {
        const t = tb.get(nl.id_nl) || 0;
        if (t <= 0) continue;
        const soLuong = Math.round(t * 7 * 1.2 * (0.85 + rand() * 0.3) * 100) / 100;
        if (soLuong < 0.01) continue;
        const gia = Number(nl.gia_von) * (0.95 + rand() * 0.12);
        tong += soLuong * gia;
        const hsd = new Date(d); hsd.setUTCDate(hsd.getUTCDate() + Number(nl.han_su_dung_ngay || 7));
        ct.push([pn.insertId, nl.id_nl, soLuong, Math.round(gia), `L${ngay.replace(/-/g, '')}`, iso(hsd), 0]);
      }
      if (ct.length) {
        await conn.query(`INSERT INTO chi_tiet_phieu_nhap (id_pn, id_nl, so_luong, gia_nhap, so_lo, han_su_dung, so_luong_con_lai)
                          VALUES ${ct.map(() => '(?,?,?,?,?,?,?)').join(',')}`, ct.flat());
      }
      await conn.query('UPDATE phieu_nhap SET tong_tien = ? WHERE id_pn = ?', [Math.round(tong), pn.insertId]);
      soPhieu++;
    }
    await conn.commit();
    console.log(`  + ${rows.length} dong don, ${xuatRows.length} xuat kho, ${soPhieu} phieu nhap. Xong.`);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
    await db.end();
  }
}

main().catch((e) => { console.error('That bai:', e.message); process.exit(1); });
