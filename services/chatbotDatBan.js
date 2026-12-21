/**
 * TRO LY AO DAT BAN QUA HOI THOAI (conversational booking).
 *
 * Nang tro ly ao tu "hoi - dap" len "THUC HIEN NGHIEP VU": khach nhan tin
 * "toi mai cho minh dat ban 6 nguoi" -> bot hoi not thong tin con thieu, kiem
 * tra ban trong, tom tat, cho khach XAC NHAN roi moi tao luot dat.
 *
 * MAY TRANG THAI HOI THOAI
 * ------------------------
 *
 *     (khong)
 *        | khach noi y dinh dat ban
 *        v
 *   THU_THAP ---- thieu ngay / gio / so khach -> hoi tung muc (slot filling)
 *        | du 3 muc
 *        v
 *   KIEM_TRA  -- goi reservationService.kiemTraKhaDung (CHI DOC, khong ghi)
 *        |-- het ban     -> de xuat gio khac (nut bam) -> quay lai THU_THAP
 *        |-- vi pham luat (qua khu, ngoai gio, qua dong...) -> bao + hoi lai muc do
 *        v
 *   CHO_XAC_NHAN -- tom tat + nut "Xac nhan dat ban" / "Doi gio" / "Huy"
 *        |-- chua dang nhap -> moi dang nhap, giu nguyen trang thai
 *        v
 *   TAO_LUOT_DAT -- goi reservationService.taoLuotDat -> tra ma dat ban
 *
 * Bat cu luc nao: "huy" / "thoi" -> xoa trang thai. Doi y giua chung ("doi
 * sang 8h", "them 2 nguoi") -> cap nhat muc tuong ung va kiem tra lai.
 *
 * NGUYEN TAC AN TOAN
 * ------------------
 * 1. Bot KHONG ghi thang vao CSDL. Moi thao tac di qua dung service ma form
 *    dat ban tren web dang dung, nen giu nguyen moi luat nghiep vu: gio mo cua,
 *    dat sat gio, dat qua xa, tran so khach online, khach bi chan, khach hay
 *    no-show, khoa o ban chong dat trung, tien coc.
 * 2. Phai co buoc XAC NHAN tuong minh. Mo hinh ngon ngu / bo phan tich co the
 *    hieu sai; mot luot dat sai ton mot ban that cua nha hang.
 * 3. Ten va so dien thoai lay tu PHIEN DANG NHAP phia server, khong lay tu cau
 *    chat - giong quy dinh cua form (route POST /api/dat-ban can dang nhap).
 *
 * VI SAO PHAN TICH BANG LUAT (khong dung hoc may) O DAY
 * ----------------------------------------------------
 * Ngay, gio, so nguoi la thuc the co CAU TRUC RO (so + don vi). Luat cho do
 * chinh xac gan tuyet doi, giai thich duoc tung buoc va khong can du lieu gan
 * nhan. Hoc may chi dang dung o cho mo ho that su: nhan dang Y DINH.
 */
const dv = require('./reservationService');

const HET_HAN_MS = 20 * 60 * 1000; // bo do dang dat ban sau 20 phut im lang

// ----------------------------------------------------------------- tien ich

function boDau(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}:/\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SO_CHU = {
  mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10,
  'muoi mot': 11, 'muoi hai': 12, 'muoi lam': 15, 'hai muoi': 20,
};

const TEN_THU = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

function ngayISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function congNgay(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

function hienNgay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const homNay = new Date();
  const lech = Math.round((dt - new Date(homNay.getFullYear(), homNay.getMonth(), homNay.getDate())) / 86400000);
  const nhan = lech === 0 ? ' (hôm nay)' : lech === 1 ? ' (ngày mai)' : '';
  return `${TEN_THU[dt.getDay()]}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}${nhan}`;
}

function tien(n) {
  return `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
}

// ------------------------------------------------------- nhan dang y dinh

const RE_DAT_BAN = /\b(dat|book|giu|dat truoc|dat giup|dat dum|dat ho)\s*(\d+\s*|mot\s*|hai\s*|ba\s*)?(ban|cho|cho ngoi)\b|\bbook(ing)?\b|\breserv/;
// Cau hoi ve CHINH SACH dat ban -> de kho kien thuc tra loi, khong mo luong dat.
const RE_CHINH_SACH = /\b(lam sao|lam the nao|the nao|nhu the nao|cach nao|cach dat|co can|can coc|dat coc|coc bao nhieu|tien coc|huy|chinh sach|quy dinh|truoc bao lau|bao lau|o dau|online duoc khong|co mat phi|phi)\b/;
const RE_HUY = /^(huy|thoi|khong dat nua|khong dat|bo qua|dung lai|khong can nua|thoi khoi|huy dat ban|huy bo|cancel)\b|\b(huy dat ban|khong dat nua|thoi khong dat)\b/;
// Neo ca cau (^...$): "co mon chay khong" khong duoc hieu thanh "co" = dong y.
const RE_XAC_NHAN = /^(xac nhan( dat ban)?|dong y|ok|oke|okay|okie|chot|dat luon|dat di|dung roi|dung|uh|u|um|vang|da vang|da|co|yes|duoc|duoc roi|xac nhan luon)( a| nha| nhe| luon| di| roi| ban oi| giup minh| dum minh| nhe ban)*$/;
const RE_TIEP_TUC = /\b(tiep tuc dat ban|tiep tuc|dat tiep)\b/;

// ---------------------------------------------------- trich thuc the

/** Ngay: hom nay, mai, ngay kia, thu X [tuan sau], dd/mm[/yyyy], "ngay 25 [thang 12]". */
function tachNgay(s, homNay = new Date()) {
  let m;
  // dd/mm[/yyyy]
  if ((m = s.match(/\b(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?\b/))) {
    const d = Number(m[1]); const th = Number(m[2]);
    let y = m[3] ? Number(m[3]) : homNay.getFullYear();
    if (y < 100) y += 2000;
    if (d >= 1 && d <= 31 && th >= 1 && th <= 12) {
      let dt = new Date(y, th - 1, d);
      if (!m[3] && dt < congNgay(homNay, 0)) dt = new Date(y + 1, th - 1, d);
      return { ngay: ngayISO(dt), con: s.replace(m[0], ' ') };
    }
  }
  // ngay 25 [thang 12]
  if ((m = s.match(/\bngay\s+(\d{1,2})(?:\s+thang\s+(\d{1,2}))?\b/))) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) {
      let th = m[2] ? Number(m[2]) - 1 : homNay.getMonth();
      let y = homNay.getFullYear();
      let dt = new Date(y, th, d);
      if (dt < congNgay(homNay, 0)) {
        if (m[2]) y += 1; else th += 1;
        dt = new Date(y, th, d);
      }
      return { ngay: ngayISO(dt), con: s.replace(m[0], ' ') };
    }
  }
  if ((m = s.match(/\b(hom nay|toi nay|trua nay|chieu nay|sang nay|bay gio|luc nay)\b/))) {
    return { ngay: ngayISO(homNay), con: s.replace(/\b(hom nay|bay gio|luc nay)\b/, ' ') };
  }
  if ((m = s.match(/\b(ngay kia|ngay mot|(sang|trua|chieu|toi) mot|mot (sang|trua|chieu|toi))\b/))) {
    return { ngay: ngayISO(congNgay(homNay, 2)), con: s.replace(/\b(ngay kia|ngay mot)\b/, ' ').replace(/\bmot\b/, ' ') };
  }
  if ((m = s.match(/\b(ngay mai|mai)\b/))) {
    return { ngay: ngayISO(congNgay(homNay, 1)), con: s.replace(m[0], ' ') };
  }
  // thu 2..7 / thu hai..bay / chu nhat [tuan sau|tuan toi]
  if ((m = s.match(/\b(thu\s*(2|3|4|5|6|7|hai|ba|tu|nam|sau|bay)|chu nhat|cn)\b(\s*(tuan sau|tuan toi))?/))) {
    const map = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6 };
    const thu = m[2] ? map[m[2]] : 0;
    const tuanSau = !!m[4];
    let lech = (thu - homNay.getDay() + 7) % 7;
    if (tuanSau) {
      // "thu 6 tuan sau" = thu 6 cua tuan ke tiep (tuan tinh tu thu Hai).
      const thuHaiTuanNay = congNgay(homNay, -((homNay.getDay() + 6) % 7));
      const dt = congNgay(thuHaiTuanNay, 7 + ((thu + 6) % 7));
      return { ngay: ngayISO(dt), con: s.replace(m[0], ' ') };
    }
    return { ngay: ngayISO(congNgay(homNay, lech)), con: s.replace(m[0], ' ') };
  }
  return { ngay: null, con: s };
}

/** So khach: "6 nguoi", "ban 6", "sau nguoi", "2 vo chong"... */
function tachSoKhach(s) {
  let m;
  if ((m = s.match(/\b(\d{1,3})\s*(nguoi lon|nguoi|khach|ng|pax|suat|mang|thanh vien)\b/))) {
    return { so: Number(m[1]), con: s.replace(m[0], ' ') };
  }
  // "ban 6" = 6 nguoi, nhung "ban 7 gio" la gio -> loai bang lookahead.
  if ((m = s.match(/\bban\s*(cho\s*)?(\d{1,3})(?!\s*(h|g|gio|:|ruoi)\b)(\s*(nguoi|cho|khach))?\b/))) {
    return { so: Number(m[2]), con: s.replace(m[0], ' ') };
  }
  const chu = Object.keys(SO_CHU).sort((a, b) => b.length - a.length).join('|');
  if ((m = s.match(new RegExp(`\\b(${chu})\\s*(nguoi|khach|mang)\\b`)))) {
    return { so: SO_CHU[m[1]], con: s.replace(m[0], ' ') };
  }
  if ((m = s.match(/\b(2 vo chong|vo chong|hai vo chong|cap doi|2 dua|hai dua|2 ban|minh voi nguoi yeu|di hai nguoi)\b/))) {
    return { so: 2, con: s.replace(m[0], ' ') };
  }
  return { so: null, con: s };
}

/**
 * Gio: "19h", "7h30", "7 gio toi", "19:30", "7h ruoi", "8 gio sang".
 * Khong ghi buoi: 1-9h hieu la chieu/toi (khach nha hang thuong dat bua toi).
 */
/**
 * Buoi trong ngay. "sang" khi bo dau vua la "sáng" vua la "sang" ("doi sang 8h")
 * -> chi tinh la buoi sang khi dung sau con so gio ("8h sang") hoac di voi
 * nay/mai/mot ("sang mai"). Chay tren CA CAU (truoc khi cat phan ngay).
 */
function tachBuoi(s) {
  return (s.match(/\b(trua|chieu|toi|dem)\b/) || [])[1]
    || (/(\d\s*(h|g|gio)?\s*(\d{1,2}|ruoi)?\s*sang\b)|\bsang (nay|mai|mot|som)\b|^sang$/.test(s) ? 'sang' : null);
}

function tachGio(s, buoiMacDinh = null) {
  const buoi = tachBuoi(s) || buoiMacDinh;
  let m = s.match(/\b(\d{1,2})\s*(?::|h|g|gio)\s*(\d{1,2}|ruoi|kem)?\b/);
  if (!m) m = s.match(/\b(\d{1,2})\s+(sang|trua|chieu|toi)\b/); // "7 toi"
  if (!m) return { gio: null, buoi, con: s };
  let h = Number(m[1]);
  let p = 0;
  if (m[2] === 'ruoi') p = 30;
  else if (/^\d+$/.test(m[2] || '')) p = Number(m[2]);
  if (h > 23 || p > 59) return { gio: null, buoi, con: s };
  h = quyGio(h, buoi);
  return { gio: `${String(h).padStart(2, '0')}:${String(p).padStart(2, '0')}`, buoi, con: s.replace(m[0], ' ') };
}

function quyGio(h, buoi) {
  if (h >= 13) return h;
  if (buoi === 'sang') return h === 12 ? 0 : h;
  if (buoi === 'trua') return h <= 3 ? h + 12 : h;
  if (buoi === 'chieu' || buoi === 'toi' || buoi === 'dem') return h < 12 ? h + 12 : h;
  return h <= 9 ? h + 12 : h;
}

function tachDip(s) {
  if (/\bsinh nhat\b/.test(s)) return 'Sinh nhật';
  if (/\bky niem\b/.test(s)) return 'Kỷ niệm';
  if (/\b(tiep khach|cong ty|hop mat|lien hoan|tat nien|year end)\b/.test(s)) return 'Họp mặt / tiếp khách';
  if (/\b(hen ho|cau hon|valentine)\b/.test(s)) return 'Hẹn hò';
  return null;
}

/** Rut moi thuc the tu mot cau. `cho` = muc bot dang hoi (de hieu cau tra loi chi co so). */
function trichThongTin(cau, cho = null, homNay = new Date(), buoiMacDinh = null) {
  const s = boDau(cau);
  const kq = {};
  const n = tachNgay(s, homNay);
  if (n.ngay) kq.ngay = n.ngay;
  const k = tachSoKhach(n.con);
  if (k.so) kq.so_khach = k.so;
  const g = tachGio(k.con, tachBuoi(s) || buoiMacDinh);
  if (g.gio) kq.gio = g.gio;
  if (g.buoi && g.buoi !== buoiMacDinh) kq.buoi = g.buoi;
  const dip = tachDip(s);
  if (dip) kq.dip = dip;

  // Cau tra loi chi gom mot con so -> hieu theo muc dang hoi.
  const chiSo = s.match(/^(\d{1,3})$/) || s.match(/^(?:khoang |tam |chung )?(\d{1,3})(?: a| nha| nhe| thoi)?$/);
  if (chiSo && !kq.so_khach && !kq.gio) {
    const v = Number(chiSo[1]);
    if (cho === 'so_khach') kq.so_khach = v;
    else if (cho === 'gio' && v <= 23) kq.gio = `${String(quyGio(v, kq.buoi || buoiMacDinh)).padStart(2, '0')}:00`;
  }
  const chiChu = s.match(new RegExp(`^(${Object.keys(SO_CHU).join('|')})( nguoi)?$`));
  if (chiChu && cho === 'so_khach' && !kq.so_khach) kq.so_khach = SO_CHU[chiChu[1]];
  return kq;
}

// ------------------------------------------------------------ phan hoi

function phanHoi(van_ban, { goi_y = [], lien_ket = null, y_dinh = 'dat_ban', khop = 'đặt bàn qua hội thoại' } = {}) {
  const o = { van_ban, y_dinh, tin_cay: 1, nguon: 'dat_ban', _khop: khop };
  if (goi_y.length) { o.goi_y = goi_y; o.goi_y_bat_buoc = true; }
  if (lien_ket) o.lien_ket = lien_ket;
  return o;
}

function canHoi(tt) {
  if (!tt.ngay) return 'ngay';
  if (!tt.gio) return 'gio';
  if (!tt.so_khach) return 'so_khach';
  return null;
}

function cauHoiMuc(muc, tt) {
  const daCo = [];
  if (tt.ngay) daCo.push(`📅 ${hienNgay(tt.ngay)}`);
  if (tt.gio) daCo.push(`🕖 ${tt.gio}`);
  if (tt.so_khach) daCo.push(`👥 ${tt.so_khach} khách`);
  const dau = daCo.length ? `Mình ghi nhận rồi nha: ${daCo.join(' · ')}\n` : 'Dạ mình đặt bàn giúp bạn ngay nha 😊\n';
  if (muc === 'ngay') {
    return phanHoi(`${dau}Bạn muốn đặt bàn **ngày nào** ạ?`, {
      goi_y: ['Hôm nay', 'Ngày mai', 'Thứ Bảy', 'Chủ nhật'],
    });
  }
  if (muc === 'gio') {
    const goiY = tt.buoi === 'trua' ? ['11:00', '11:30', '12:00', '12:30']
      : tt.buoi === 'sang' ? ['8h sáng', '9h sáng', '10h sáng']
        : ['18h', '18h30', '19h', '20h'];
    return phanHoi(`${dau}Bạn đến lúc **mấy giờ** ạ?`, { goi_y: goiY });
  }
  return phanHoi(`${dau}Bàn mình đặt cho **bao nhiêu người** ạ?`, {
    goi_y: ['2 người', '4 người', '6 người', '10 người'],
  });
}

function nutXacNhan() {
  return ['Xác nhận đặt bàn', 'Đổi giờ', 'Hủy đặt bàn'];
}

// ------------------------------------------------------- nghiep vu chinh

/** Muc nao sai theo ma loi cua reservationRules -> xoa de hoi lai. */
function mucLoi(ma, tt) {
  if (['TOO_FAR', 'CLOSED', 'BAD_DATE'].includes(ma)) return ['ngay'];
  if (ma === 'IN_PAST') return tt.ngay < ngayISO(new Date()) ? ['ngay', 'gio'] : ['gio'];
  if (['TOO_SOON', 'BAD_TIME', 'QUA_GIO', 'CHUA_DEN_GIO', 'OUTSIDE_HOURS', 'BAD_DURATION'].includes(ma)) return ['gio'];
  if (['BAD_GUESTS', 'TOO_MANY_ONLINE'].includes(ma)) return ['so_khach'];
  return [];
}

async function kiemTraVaTomTat(tt, session) {
  let kq;
  try {
    kq = await dv.kiemTraKhaDung({
      reservation_date: tt.ngay,
      start_time: tt.gio,
      guest_count: tt.so_khach,
    }, { laOnline: true });
  } catch (e) {
    if (e && e.name === 'LoiDatBan') {
      mucLoi(e.ma, tt).forEach((k) => { delete tt[k]; });
      tt.buoc = 'thu_thap';
      const tiep = canHoi(tt);
      const hoiLai = tiep ? cauHoiMuc(tiep, tt) : null;
      const them = e.ma === 'TOO_MANY_ONLINE' ? ' Hotline: **{hotline}**.' : '';
      return phanHoi(`😥 ${e.message}${them}${hoiLai ? `\n\n${hoiLai.van_ban.split('\n').pop()}` : ''}`, {
        goi_y: hoiLai ? hoiLai.goi_y : ['Hủy đặt bàn'],
        y_dinh: 'dat_ban:loi_luat',
      });
    }
    throw e;
  }

  if (!kq.con_ban) {
    tt.buoc = 'thu_thap';
    const gioKhac = (kq.gio_thay_the || []).slice(0, 4);
    delete tt.gio;
    if (!gioKhac.length) {
      return phanHoi(`Rất tiếc, ${hienNgay(tt.ngay)} lúc ${kq.khung.tu} nhà hàng đã **kín bàn** cho ${tt.so_khach} khách rồi 😥\nBạn thử chọn ngày khác giúp mình nha.`, {
        goi_y: ['Ngày mai', 'Thứ Bảy', 'Chủ nhật', 'Hủy đặt bàn'], y_dinh: 'dat_ban:het_ban',
      });
    }
    return phanHoi(`Rất tiếc, khung **${kq.khung.tu}** ${hienNgay(tt.ngay)} đã kín bàn cho ${tt.so_khach} khách 😥\nNhưng mình vẫn còn bàn vào các giờ này, bạn chọn giúp mình nha:`, {
      goi_y: [...gioKhac.map((g) => `Đặt lúc ${g.gio.replace(':', 'h')}`), 'Hủy đặt bàn'], y_dinh: 'dat_ban:het_ban',
    });
  }

  tt.buoc = 'cho_xac_nhan';
  tt.kiem_tra_luc = Date.now();
  const ban = kq.goi_y && kq.goi_y.ban ? kq.goi_y.ban.map((b) => b.ten).join(', ') : '';
  const khu = kq.goi_y && kq.goi_y.khu_vuc ? ` (${kq.goi_y.khu_vuc})` : '';
  const dong = [
    'Mình kiểm tra rồi nè, nhà hàng **còn bàn** cho bạn 🎉',
    `📅 ${hienNgay(tt.ngay)}`,
    `🕖 ${kq.khung.tu} – ${kq.khung.den}`,
    `👥 ${tt.so_khach} khách${ban ? ` · 🪑 Dự kiến bàn ${ban}${khu}` : ''}`,
  ];
  if (tt.dip) dong.push(`🎈 Dịp: ${tt.dip}`);
  if (kq.coc && Number(kq.coc.soTien) > 0) {
    dong.push(`💰 Cần đặt cọc **${tien(kq.coc.soTien)}**${kq.coc.lyDo ? ` (${kq.coc.lyDo})` : ''}`);
  }
  const daDangNhap = !!(session && session.userlogin && session.usersdt);
  if (daDangNhap) {
    dong.push(`\nĐặt theo tài khoản **${session.username || ''}** · ${session.usersdt}`);
    dong.push('Bạn bấm **Xác nhận đặt bàn** để mình giữ bàn nha.');
    return phanHoi(dong.join('\n'), { goi_y: nutXacNhan(), y_dinh: 'dat_ban:cho_xac_nhan' });
  }
  dong.push('\n🔐 Bạn **đăng nhập** giúp mình để giữ bàn theo tài khoản nha. Đăng nhập xong quay lại đây bấm **Xác nhận đặt bàn** là xong, mình vẫn nhớ thông tin.');
  return phanHoi(dong.join('\n'), {
    goi_y: nutXacNhan(),
    lien_ket: [{ nhan: 'Đăng nhập', url: '/login' }, { nhan: 'Đăng ký tài khoản', url: '/register' }],
    y_dinh: 'dat_ban:can_dang_nhap',
  });
}

async function taoDat(tt, session) {
  if (!(session && session.userlogin && session.usersdt)) {
    return phanHoi('🔐 Bạn đăng nhập giúp mình trước nha, xong quay lại bấm **Xác nhận đặt bàn** là mình giữ bàn ngay.', {
      goi_y: nutXacNhan(),
      lien_ket: [{ nhan: 'Đăng nhập', url: '/login' }, { nhan: 'Đăng ký tài khoản', url: '/register' }],
      y_dinh: 'dat_ban:can_dang_nhap',
    });
  }
  let kq;
  try {
    kq = await dv.taoLuotDat({
      reservation_date: tt.ngay,
      start_time: tt.gio,
      guest_count: tt.so_khach,
      customer_name: session.username || 'Khách',
      phone: session.usersdt,
      customer_id: session.userId || null,
      source: 'ONLINE',
      occasion: tt.dip || null,
      notes: 'Đặt qua trợ lý ảo (chatbot)',
    }, { laNhanVien: false });
  } catch (e) {
    if (e && e.name === 'LoiDatBan') {
      if (e.ma === 'FULL') {
        // Vua co nguoi dat mat ban giua luc kiem tra va xac nhan -> de xuat lai.
        tt.buoc = 'thu_thap';
        delete tt.gio;
        const gioKhac = ((e.chiTiet && e.chiTiet.gio_thay_the) || []).slice(0, 4);
        return phanHoi(`😥 Tiếc quá, bàn vừa có khách khác đặt mất. ${gioKhac.length ? 'Các giờ này vẫn còn bàn nè:' : 'Bạn chọn giờ khác giúp mình nha.'}`, {
          goi_y: [...gioKhac.map((g) => `Đặt lúc ${g.gio.replace(':', 'h')}`), 'Hủy đặt bàn'], y_dinh: 'dat_ban:het_ban',
        });
      }
      const muc = mucLoi(e.ma, tt);
      muc.forEach((k) => { delete tt[k]; });
      if (muc.length) tt.buoc = 'thu_thap';
      const tiep = canHoi(tt);
      return phanHoi(`😥 ${e.message}${muc.length ? '' : '\nBạn gọi hotline **{hotline}** để nhà hàng hỗ trợ trực tiếp nha.'}`, {
        goi_y: tiep ? cauHoiMuc(tiep, tt).goi_y.concat('Hủy đặt bàn') : ['Hủy đặt bàn'],
        y_dinh: 'dat_ban:loi_luat',
      });
    }
    throw e;
  }

  try {
    const realtime = require('./realtime');
    realtime.doi(realtime.MIEN.DAT_BAN, { su_kien: 'RESERVATION_CREATED', reservation_id: kq.id, ma: kq.ma, ngay: kq.khung.ngay });
  } catch { /* thong bao thoi gian thuc khong duoc lam hong luot dat */ }

  const dong = [
    `✅ Đặt bàn thành công! Mã đặt bàn của bạn: **${kq.ma}**`,
    `📅 ${hienNgay(kq.khung.ngay)} · 🕖 ${kq.khung.tu} – ${kq.khung.den}`,
    `👥 ${kq.so_khach} khách${kq.ban && kq.ban.length ? ` · 🪑 Bàn ${kq.ban.map((b) => b.ten).join(', ')}` : ''}`,
  ];
  if (kq.trang_thai === 'PENDING') dong.push('⏳ Nhà hàng sẽ **xác nhận** trong ít phút nữa, bạn để ý thông báo giúp mình nha.');
  else if (kq.trang_thai === 'CONFIRMED') dong.push('🎉 Lượt đặt **đã được xác nhận**, nhà hàng giữ bàn cho bạn.');
  if (kq.coc && Number(kq.coc.soTien) > 0) {
    dong.push(`💰 Vui lòng đặt cọc **${tien(kq.coc.soTien)}** để giữ chỗ (xem hướng dẫn trong trang chi tiết).`);
  }
  dong.push('Hẹn gặp bạn ở nhà hàng nha 🥰');
  const url = `/dat-ban/xong?ma=${encodeURIComponent(kq.ma)}&dt=${encodeURIComponent(session.usersdt)}`;
  return {
    ...phanHoi(dong.join('\n'), { lien_ket: [{ nhan: 'Xem chi tiết & mã QR check-in', url }], y_dinh: 'dat_ban:thanh_cong' }),
    dat_ban: { ma: kq.ma, trang_thai: kq.trang_thai },
  };
}

/**
 * Diem vao duy nhat. Tra ve phan hoi cua bot, hoac null neu cau nay KHONG
 * thuoc luong dat ban (de cac tang khac tra loi).
 *
 * @param {string} cauHoi
 * @param {object} o.session  req.session (doc ten / SDT dang nhap)
 * @param {object} o.nho      bo nho phien cua chatbot - trang thai luu o nho.dat_ban
 */
async function xuLy(cauHoi, { session, nho }) {
  const s = boDau(cauHoi);
  if (!s) return null;
  let tt = nho.dat_ban && (Date.now() - (nho.dat_ban.cap_nhat || 0) < HET_HAN_MS) ? { ...nho.dat_ban } : null;
  const luu = (o) => { o.cap_nhat = Date.now(); nho.dat_ban = o; };
  const xoa = () => { delete nho.dat_ban; };

  if (tt) {
    if (RE_HUY.test(s)) {
      xoa();
      return phanHoi('Dạ mình đã hủy yêu cầu đặt bàn rồi nha. Khi nào cần bạn cứ nhắn **"đặt bàn"** là mình giúp ngay 😊', {
        goi_y: ['Xem thực đơn', 'Món bán chạy nhất'], y_dinh: 'dat_ban:huy',
      });
    }
    if (tt.buoc === 'cho_xac_nhan' && RE_XAC_NHAN.test(s)) {
      // Kiem tra da qua lau -> kiem tra lai truoc khi tao (ban co the da het).
      const kq = await taoDat(tt, session);
      if (kq.dat_ban) xoa(); else luu(tt);
      return kq;
    }
    if (/\bdoi gio\b/.test(s) && !tachGio(s, tt.buoi).gio) {
      delete tt.gio; tt.buoc = 'thu_thap'; luu(tt);
      return cauHoiMuc('gio', tt);
    }
    if (/\bdoi ngay\b/.test(s) && !tachNgay(s).ngay) {
      delete tt.ngay; tt.buoc = 'thu_thap'; luu(tt);
      return cauHoiMuc('ngay', tt);
    }
  }

  // Buoi da biet tu luot truoc ("toi mai ...") -> "doi sang 8h" hieu la 20h.
  const moi = trichThongTin(cauHoi, tt ? tt.cho : null, new Date(), tt && tt.gio ? (Number(tt.gio.slice(0, 2)) >= 17 ? 'toi' : tt.buoi) : (tt && tt.buoi));
  const coMuc = !!(moi.ngay || moi.gio || moi.so_khach);
  const yDinh = RE_DAT_BAN.test(s) && (!RE_CHINH_SACH.test(s) || coMuc);

  if (!tt) {
    if (!yDinh) return null;
    tt = { buoc: 'thu_thap' };
  } else if (!coMuc && !yDinh && !RE_TIEP_TUC.test(s)) {
    // Dang dat ban ma khach hoi chuyen khac -> nhuong cho cac tang khac tra loi,
    // GIU trang thai de khach quay lai ("tiep tuc dat ban") khong phai noi lai.
    return null;
  }

  if (moi.ngay) tt.ngay = moi.ngay;
  if (moi.gio) tt.gio = moi.gio;
  if (moi.so_khach) tt.so_khach = moi.so_khach;
  if (moi.buoi) tt.buoi = moi.buoi;
  if (moi.dip) tt.dip = moi.dip;
  if (coMuc && tt.buoc === 'cho_xac_nhan') tt.buoc = 'thu_thap'; // doi y -> kiem tra lai

  const tiep = canHoi(tt);
  if (tiep) {
    tt.cho = tiep;
    luu(tt);
    return cauHoiMuc(tiep, tt);
  }
  tt.cho = null;
  const kq = await kiemTraVaTomTat(tt, session);
  tt.cho = canHoi(tt);
  luu(tt);
  return kq;
}

module.exports = { xuLy, trichThongTin, boDau, _noi_bo: { tachNgay, tachGio, tachSoKhach, quyGio } };
