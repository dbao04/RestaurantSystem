/**
 * Kiem thu don vi cho bo hieu cau DAT BAN QUA HOI THOAI (services/chatbotDatBan.js).
 * Khong can CSDL: chi kiem phan trich ngay / gio / so khach va nhan dang y dinh.
 *
 *   node --test tests/chatbotDatBan.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const { trichThongTin, xuLy } = require('../services/chatbotDatBan');

// Moc co dinh: Chu nhat 20/12/2026 -> ket qua khong phu thuoc ngay chay test.
const HOM_NAY = new Date(2026, 11, 20, 10, 0, 0);
const t = (cau, cho = null) => trichThongTin(cau, cho, HOM_NAY);

test('ngay tuong doi', () => {
  assert.strictEqual(t('tối nay').ngay, '2026-12-20');
  assert.strictEqual(t('hôm nay').ngay, '2026-12-20');
  assert.strictEqual(t('tối mai').ngay, '2026-12-21');
  assert.strictEqual(t('ngày mai').ngay, '2026-12-21');
  assert.strictEqual(t('ngày kia').ngay, '2026-12-22');
  assert.strictEqual(t('trưa mốt').ngay, '2026-12-22');
});

test('thu trong tuan', () => {
  assert.strictEqual(t('thứ 7').ngay, '2026-12-26');
  assert.strictEqual(t('thứ bảy').ngay, '2026-12-26');
  assert.strictEqual(t('thứ 2').ngay, '2026-12-21');
  assert.strictEqual(t('chủ nhật').ngay, '2026-12-20');
  assert.strictEqual(t('thứ 6 tuần sau').ngay, '2026-12-25');
});

test('ngay tuyet doi', () => {
  assert.strictEqual(t('25/12').ngay, '2026-12-25');
  assert.strictEqual(t('ngày 31').ngay, '2026-12-31');
  assert.strictEqual(t('ngày 5').ngay, '2027-01-05');       // da qua -> thang sau
  assert.strictEqual(t('3/1').ngay, '2027-01-03');           // da qua -> nam sau
  assert.strictEqual(t('ngày 2 tháng 1').ngay, '2027-01-02');
});

test('gio va buoi', () => {
  assert.strictEqual(t('7h tối').gio, '19:00');
  assert.strictEqual(t('19h30').gio, '19:30');
  assert.strictEqual(t('19:30').gio, '19:30');
  assert.strictEqual(t('7 giờ rưỡi tối').gio, '19:30');
  assert.strictEqual(t('7h').gio, '19:00');                  // khong ghi buoi -> toi
  assert.strictEqual(t('11h30').gio, '11:30');
  assert.strictEqual(t('12h trưa').gio, '12:00');
  assert.strictEqual(t('1h trưa').gio, '13:00');
  assert.strictEqual(t('9h sáng').gio, '09:00');
  assert.strictEqual(t('18h').gio, '18:00');
  // "sang" bo dau trung "sáng": "doi sang 8h" KHONG phai 8 gio sang.
  assert.strictEqual(t('đổi sang 8h').gio, '20:00');
  assert.strictEqual(t('doi sang 7h30').gio, '19:30');
  assert.strictEqual(t('8h sang').gio, '08:00');
  assert.strictEqual(t('sáng mai 9h').gio, '09:00');
  // Buoi ke thua tu luot truoc.
  assert.strictEqual(trichThongTin('11h', null, HOM_NAY, 'toi').gio, '23:00');
  assert.strictEqual(trichThongTin('đổi sang 6h', null, HOM_NAY, 'toi').gio, '18:00');
});

test('so khach', () => {
  assert.strictEqual(t('6 người').so_khach, 6);
  assert.strictEqual(t('bàn 4').so_khach, 4);
  assert.strictEqual(t('sáu người').so_khach, 6);
  assert.strictEqual(t('2 vợ chồng').so_khach, 2);
  assert.strictEqual(t('bàn 7 giờ').so_khach, undefined);    // "7 gio" la gio, khong phai 7 nguoi
  assert.strictEqual(t('bàn 7 giờ').gio, '19:00');
});

test('cau day du mot lan', () => {
  const k = t('tối mai cho mình đặt bàn 6 người lúc 7h');
  assert.deepStrictEqual([k.ngay, k.gio, k.so_khach], ['2026-12-21', '19:00', 6]);
  const k2 = t('đặt bàn 25/12 19h30 cho 10 khách, tổ chức sinh nhật');
  assert.deepStrictEqual([k2.ngay, k2.gio, k2.so_khach, k2.dip], ['2026-12-25', '19:30', 10, 'Sinh nhật']);
});

test('cau tra loi chi co so hieu theo muc dang hoi', () => {
  assert.strictEqual(t('6', 'so_khach').so_khach, 6);
  assert.strictEqual(t('7', 'gio').gio, '19:00');
  assert.strictEqual(t('khoảng 8 nha', 'so_khach').so_khach, 8);
  assert.strictEqual(t('6').so_khach, undefined);            // khong dang hoi -> khong doan
});

// ---- Nhan dang y dinh: chi kiem cac nhanh khong cham CSDL.

test('mo luong dat ban khi khach muon dat, hoi muc con thieu', async () => {
  const nho = {};
  const kq = await xuLy('cho mình đặt bàn', { session: {}, nho });
  assert.ok(kq);
  assert.strictEqual(kq.nguon, 'dat_ban');
  assert.strictEqual(nho.dat_ban.cho, 'ngay');
  assert.ok(kq.goi_y_bat_buoc);
});

test('cau hoi chinh sach khong mo luong dat ban', async () => {
  for (const cau of ['đặt bàn có cần cọc không', 'làm sao để đặt bàn', 'hủy đặt bàn thế nào', 'xem thực đơn']) {
    const nho = {};
    assert.strictEqual(await xuLy(cau, { session: {}, nho }), null, cau);
    assert.strictEqual(nho.dat_ban, undefined, cau);
  }
});

test('dien tung muc qua nhieu luot', async () => {
  const nho = {};
  const ss = {};
  await xuLy('mình muốn đặt bàn', { session: ss, nho });
  assert.strictEqual(nho.dat_ban.cho, 'ngay');
  await xuLy('ngày mai', { session: ss, nho });
  assert.strictEqual(nho.dat_ban.cho, 'gio');
  const kq = await xuLy('7h tối', { session: ss, nho });
  assert.strictEqual(nho.dat_ban.cho, 'so_khach');
  assert.match(kq.van_ban, /bao nhiêu người/);
});

test('hoi chuyen khac giua chung -> nhuong lai nhung giu trang thai', async () => {
  const nho = {};
  await xuLy('đặt bàn tối mai', { session: {}, nho });
  assert.strictEqual(await xuLy('có món chay không', { session: {}, nho }), null);
  assert.ok(nho.dat_ban, 'van giu thong tin dang dat');
  assert.ok(nho.dat_ban.ngay);
});

test('huy giua chung', async () => {
  const nho = {};
  await xuLy('đặt bàn 4 người', { session: {}, nho });
  const kq = await xuLy('thôi không đặt nữa', { session: {}, nho });
  assert.strictEqual(kq.y_dinh, 'dat_ban:huy');
  assert.strictEqual(nho.dat_ban, undefined);
});
