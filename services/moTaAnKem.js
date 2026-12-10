/**
 * MO TA "VI SAO AN KEM HOP" cho goi y goi kem (trang chi tiet mon + buoc chon
 * mon khi dat ban).
 *
 * Truoc day the goi y ghi so lieu ("Hay duoc goi cung - gap 2,4 lan binh
 * thuong", "13% khach goi mon nay cung goi mon nay"): dung nhung kho hieu voi
 * khach. Nay noi bang loi cua nguoi phuc vu, ghep tu hai phan:
 *
 *   1. HUONG VI cua mon duoc goi y - nhan ra tu ten mon (tieng Viet + ten tieng
 *      Anh trong ghichu_mon): matcha, yuzu, steak, ca hoi, tempura...; khong
 *      khop tu khoa nao thi lay theo vai tro mon (canh, sashimi, trang mieng...).
 *   2. VI SAO HOP voi mon khach dang xem / dang chon - theo cap vai tro: mon
 *      dang chon la do song/lanh thi goi y mon nong "de can vi", mon dam/nong
 *      thi do uong "giai ngay"...
 *
 * Khong goi AI, khong truy van: quy tac thuan, chay moi lan hien the.
 * Vai tro mon lay tu goiYAnKemService.vaiTro().
 */

/* ------------------------------------------------------------------ 1. HUONG VI
   Thu tu quan trong: tu khoa cu the dung truoc (MATCHA truoc DRINK, STEAK truoc
   CA HOI...). Moi muc: [regex tren TEN VIET + TEN ANH viet hoa, { vi, en, ja }]. */
const HUONG_VI = [
  [/MATCHA|TRÀ XANH|GREEN TEA/, {
    vi: 'Vị trà xanh thanh mát, hơi đắng nhẹ',
    en: 'Fresh green-tea flavour with a gentle bitterness',
    ja: '抹茶のすっきりとしたほろ苦さ',
  }],
  [/YUZU/, {
    vi: 'Hương yuzu chua thanh, thơm mát',
    en: 'Bright, fragrant yuzu citrus',
    ja: '柚子の爽やかな酸味と香り',
  }],
  [/PANNA|KEM|ICE ?CREAM|MOCHI|PUDDING|BÁNH|CAKE/, {
    vi: 'Ngọt dịu, mát lạnh',
    en: 'Lightly sweet and cool',
    ja: 'やさしい甘さでひんやり',
  }],
  [/TIGER|HEINEKEN|HEIEKEN|SAPPORO|ASAHI|KIRIN|BIA|BEER/, {
    vi: 'Bia lạnh sảng khoái, vị đắng nhẹ',
    en: 'Crisp, refreshing cold beer',
    ja: 'キリッと冷えた爽快なビール',
  }],
  [/SAKE|JUNMAI|DAIGINJO|GINJO/, {
    vi: 'Sake êm, hậu ngọt nhẹ',
    en: 'Smooth sake with a soft, sweet finish',
    ja: 'まろやかで後味ほんのり甘い日本酒',
  }],
  // Truoc STEAK: "CA HOI SOT TAO STEAK" la ca, khong phai thit.
  [/CÁ HỒI|SALMON/, {
    vi: 'Cá hồi béo ngậy, mềm tan',
    en: 'Rich, buttery salmon',
    ja: 'とろけるような脂ののったサーモン',
  }],
  [/STEAK|BÒ|BEEF|WAGYU|KOBE/, {
    vi: 'Thịt mềm, đậm đà, thơm mùi áp chảo',
    en: 'Tender, rich and seared to order',
    ja: '柔らかく濃厚、香ばしく焼き上げた一皿',
  }],
  [/LƯƠN|UNAGI|EEL/, {
    vi: 'Lươn nướng sốt ngọt mặn, béo mềm',
    en: 'Grilled eel with a sweet-savoury glaze',
    ja: '甘辛いタレで焼いたふっくら鰻',
  }],
  // "STIR-FRIED" (xao) khong phai chien gion.
  [/TEMPURA|CHIÊN|KARAAGE|KATSU|(?<!STIR[- ])FRIED/, {
    vi: 'Lớp vỏ chiên giòn rụm, nóng hổi',
    en: 'Hot, light and crispy',
    ja: '揚げたてサクサクの食感',
  }],
  [/HÀU|OYSTER/, {
    vi: 'Hàu tươi ngọt vị biển',
    en: 'Fresh oysters with a clean taste of the sea',
    ja: '海の旨みたっぷりの新鮮な牡蠣',
  }],
  [/CƠM TRẮNG|STEAMED RICE/, {
    vi: 'Cơm trắng Nhật dẻo thơm',
    en: 'Fluffy steamed Japanese rice',
    ja: 'ふっくら炊いた白ご飯',
  }, { vai_tro: 'mon_chinh' }],
  [/SÒ ĐIỆP|SCALLOP/, {
    vi: 'Sò điệp ngọt thịt, thơm béo',
    en: 'Sweet, tender scallops',
    ja: '甘みのあるぷりぷりのホタテ',
  }],
  // Chi mon canh/sup: "SÒ ĐỎ" sashimi khong phai nuoc dung.
  [/NGHÊU|CLAM/, {
    vi: 'Nước dùng nghêu ngọt thanh',
    en: 'Light, naturally sweet clam broth',
    ja: 'あさりの旨みが溶けたやさしいスープ',
  }, { chi: ['canh'] }],
  [/MISO/, {
    vi: 'Nước dùng miso đậm vị, ấm bụng',
    en: 'Warming, savoury miso broth',
    ja: 'コクのある温かい味噌汁',
  }, { chi: ['canh'] }],
  [/LẨU|HOT ?POT|SHABU|SUKIYAKI/, {
    vi: 'Nồi lẩu nóng hổi, nước dùng đậm',
    en: 'A steaming pot with a rich broth',
    ja: '濃厚なだしの熱々の鍋',
  }],
  // UDON dung rieng: "GYUDON" (com bo) chua chu UDON.
  [/MÌ|(^|[^A-Z])UDON|RAMEN|SOBA|NOODLE/, {
    vi: 'Sợi mì dai, đậm vị',
    en: 'Springy noodles, full of flavour',
    ja: 'コシのある麺の旨み',
  }],
  [/NƯỚNG|GRILL|YAKI/, {
    vi: 'Thơm mùi nướng, đậm vị',
    en: 'Smoky and full of flavour from the grill',
    ja: '香ばしく焼き上げた濃い味わい',
  }],
  [/TRỨNG|EGG|TAMAGO/, {
    vi: 'Trứng mềm mịn, béo nhẹ',
    en: 'Silky, gently rich egg',
    ja: 'なめらかでやさしいコクの卵料理',
  }, { chi: ['khai_vi', 'canh', 'mon_nong', 'mon_chinh', 'khac'] }],
  [/PHÔ MAI|CHEESE/, {
    vi: 'Béo thơm vị phô mai',
    en: 'Rich and cheesy',
    ja: 'チーズのコクと香り',
  }, { chi: ['khai_vi', 'mon_nong', 'khac'] }],
  [/SALAD|GỎI/, {
    vi: 'Rau tươi giòn, sốt chua nhẹ',
    en: 'Crisp fresh greens with a light dressing',
    ja: 'シャキシャキ野菜とさっぱりドレッシング',
  }],
];

/* Khong khop tu khoa nao: huong vi theo vai tro mon. */
const HUONG_VI_VAI_TRO = {
  canh:        { vi: 'Nước dùng nóng, vị thanh nhẹ', en: 'A light, warming broth', ja: '温かくやさしい味わいの汁物' },
  khai_vi:     { vi: 'Món nhẹ, vị tươi mát', en: 'Light and fresh', ja: '軽やかでさっぱり' },
  song:        { vi: 'Cá tươi thái lát, ngọt mát tự nhiên', en: 'Fresh sliced fish, naturally sweet', ja: '新鮮な魚の自然な甘み' },
  sushi:       { vi: 'Cơm giấm dẻo cùng hải sản tươi', en: 'Seasoned rice topped with fresh seafood', ja: '酢飯と新鮮な魚介の組み合わせ' },
  mon_nong:    { vi: 'Món nóng đậm đà, thơm mùi bếp', en: 'Hot, hearty and full of flavour', ja: '熱々で味わい深い一品' },
  mon_chinh:   { vi: 'Cơm Nhật dẻo thơm, no bụng', en: 'Fluffy Japanese rice, filling and satisfying', ja: 'ふっくら炊いた日本のご飯' },
  lau:         { vi: 'Nồi lẩu nóng hổi', en: 'A steaming hot pot', ja: '熱々の鍋料理' },
  hau:         { vi: 'Hàu tươi ngọt vị biển', en: 'Fresh oysters with a clean taste of the sea', ja: '海の旨みたっぷりの牡蠣' },
  do_uong:     { vi: 'Đồ uống mát lạnh', en: 'A cool, refreshing drink', ja: '冷たく爽やかなドリンク' },
  ruou:        { vi: 'Rượu Nhật êm, dễ uống', en: 'Smooth, easy-drinking Japanese alcohol', ja: '飲みやすくまろやかなお酒' },
  trang_mieng: { vi: 'Ngọt dịu, nhẹ nhàng', en: 'Lightly sweet', ja: 'やさしい甘さ' },
  khac:        { vi: 'Món được nhiều thực khách yêu thích', en: 'A guest favourite', ja: 'お客様に人気の一品' },
};

/* ------------------------------------------------------------- 2. VI SAO HOP
   Nhom vai tro cua mon dang chon: lanh/tuoi, nong/dam, do uong, ngot. */
const NHOM = {
  // Khai vi KHONG vao nhom lanh: trung hap, khoai tay phô mai... la mon nong.
  song: 'lanh', sushi: 'lanh', hau: 'lanh',
  mon_nong: 'nong', mon_chinh: 'nong', lau: 'nong', canh: 'nong',
  do_uong: 'uong', ruou: 'uong',
  trang_mieng: 'ngot',
};

/* LY_DO[vai tro goi y] = { mac_dinh, <nhom mon dang chon>: ... } */
const LY_DO = {
  canh: {
    mac_dinh: { vi: 'Húp kèm cho ấm bụng, cân lại vị giữa các món.', en: 'Sip alongside to warm up and balance the meal.', ja: '合間にすすれば体が温まり、味のバランスも整います。' },
    lanh: { vi: 'Món nóng ấm bụng, đi cùng đồ sống rất dễ chịu.', en: 'A warm bowl that pairs nicely with raw dishes.', ja: '生ものと一緒に、温かい汁物でほっと一息。' },
  },
  khai_vi: {
    mac_dinh: { vi: 'Mở đầu bữa ăn nhẹ nhàng, đánh thức vị giác.', en: 'A light start that wakes up the palate.', ja: '食欲をそそる軽やかな前菜に。' },
  },
  song: {
    mac_dinh: { vi: 'Gọi chung cho cả bàn, mỗi người một miếng.', en: 'Great for sharing around the table.', ja: 'テーブルでシェアするのにぴったり。' },
    nong: { vi: 'Xen kẽ với món nóng, ăn tươi mát không bị ngấy.', en: 'Fresh and cool between hot dishes - never heavy.', ja: '温かい料理の合間に、さっぱりと。' },
  },
  sushi: {
    mac_dinh: { vi: 'Thêm vài miếng sushi cho bữa ăn tròn vị.', en: 'A few pieces of sushi round off the meal.', ja: 'お寿司を添えて、食事をより豊かに。' },
    nong: { vi: 'Xen kẽ với món nóng, ăn tươi mát không bị ngấy.', en: 'Fresh and cool between hot dishes - never heavy.', ja: '温かい料理の合間に、さっぱりと。' },
  },
  mon_nong: {
    mac_dinh: { vi: 'Thêm món nóng cho bữa ăn đầy đặn hơn.', en: 'Adds a hot dish for a fuller meal.', ja: '温かい一品で食事に満足感を。' },
    lanh: { vi: 'Món nóng cân lại vị mát của đồ sống.', en: 'A hot dish to balance the cool, raw flavours.', ja: '生ものの冷たさを温かい料理で中和。' },
  },
  mon_chinh: {
    mac_dinh: { vi: 'Làm nền no bụng cho cả bữa.', en: 'The filling base of the meal.', ja: '食事のしっかりした土台に。' },
    lanh: { vi: 'Thêm món no bụng, ăn cùng đồ sống vừa đủ chất.', en: 'Something filling to go with the raw dishes.', ja: '生ものと合わせて、バランスのよい食事に。' },
  },
  lau: {
    mac_dinh: { vi: 'Nồi lẩu nóng cho cả bàn quây quần.', en: 'A shared hot pot for the whole table.', ja: 'みんなで囲める温かい鍋。' },
  },
  hau: {
    mac_dinh: { vi: 'Khai vị biển tươi, rất hợp nhâm nhi cùng sake.', en: 'A fresh taste of the sea - lovely with sake.', ja: '日本酒との相性抜群の海の幸。' },
  },
  do_uong: {
    mac_dinh: { vi: 'Làm dịu vị giác giữa các món.', en: 'Refreshes the palate between dishes.', ja: '料理の合間に口の中をリフレッシュ。' },
    nong: { vi: 'Uống kèm giúp giải ngấy, làm dịu vị giác.', en: 'Cuts through richness and refreshes the palate.', ja: '脂っこさを和らげ、口の中をさっぱりと。' },
    ngot: { vi: 'Uống cùng món ngọt cho trọn vị.', en: 'Rounds off something sweet nicely.', ja: '甘いものと一緒にどうぞ。' },
  },
  ruou: {
    mac_dinh: { vi: 'Nhâm nhi cùng hải sản và món nướng rất hợp.', en: 'Perfect for sipping with seafood and grilled dishes.', ja: '魚介や焼き物と一緒に楽しめます。' },
    lanh: { vi: 'Làm nổi vị ngọt tươi của hải sản sống.', en: 'Brings out the sweetness of raw seafood.', ja: '生の魚介の甘みを引き立てます。' },
  },
  trang_mieng: {
    mac_dinh: { vi: 'Kết thúc bữa ăn ngọt ngào, nhẹ nhàng.', en: 'A sweet, light finish to the meal.', ja: '食後にやさしい甘さで締めくくり。' },
    nong: { vi: 'Món ngọt mát sau các món đậm vị.', en: 'Something cool and sweet after rich dishes.', ja: 'しっかりした味の後に、ひんやり甘いデザートを。' },
  },
  khac: {
    mac_dinh: { vi: 'Rất hợp để gọi thêm cho cả bàn.', en: 'A great addition for the table.', ja: 'テーブルにもう一品いかがでしょう。' },
  },
};

const NGON_NGU = ['vi', 'en', 'ja'];

/**
 * @param {{name_mon, ghichu_mon?, vai_tro}} goiY  mon duoc goi y
 * @param {string} vaiTroDangChon  vai tro mon khach dang xem / da chon
 * @param {string} nn  'vi' | 'en' | 'ja'
 * @returns {string}
 */
function moTa(goiY, vaiTroDangChon, nn = 'vi') {
  const ng = NGON_NGU.includes(nn) ? nn : 'vi';
  const ten = `${goiY.name_mon || ''} ${goiY.ghichu_mon || ''}`.toUpperCase();
  const vaiTro = goiY.vai_tro || 'khac';

  // Muc co { chi: [...] } chi ap dung cho cac vai tro do; { vai_tro } doi vai tro
  // de chon cau "vi sao hop" (vd. com trang nam trong danh muc khai vi).
  const khop = HUONG_VI.find(([re, , tc]) => re.test(ten) && (!tc || !tc.chi || tc.chi.includes(vaiTro)));
  const huongVi = (khop ? khop[1] : (HUONG_VI_VAI_TRO[vaiTro] || HUONG_VI_VAI_TRO.khac))[ng];

  const vaiTroLyDo = (khop && khop[2] && khop[2].vai_tro) || vaiTro;
  const bang = LY_DO[vaiTroLyDo] || LY_DO.khac;
  const lyDo = (bang[NHOM[vaiTroDangChon]] || bang.mac_dinh)[ng];

  return ng === 'ja' ? `${huongVi}。${lyDo}` : `${huongVi}. ${lyDo}`;
}

module.exports = { moTa };
