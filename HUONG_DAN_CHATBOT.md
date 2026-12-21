# Chatbot hỏi đáp tiếng Việt

Tài liệu này mô tả phân hệ **trợ lý ảo** của hệ thống: kiến trúc, phương pháp,
cách đánh giá và cách mở rộng.

Điểm khác biệt so với các chatbot thường gặp: **toàn bộ mô hình do hệ thống tự
huấn luyện trên bộ dữ liệu tự xây**, chạy hoàn toàn offline, không gọi API của
bất kỳ nhà cung cấp AI nào và không cần khóa API.

---

## 1. Chạy thử trong 3 bước

```bat
:: 1. Tạo bảng và tham số cấu hình (chạy một lần)
node config\migrations\016_chatbot.js

:: 2. Huấn luyện bộ phân loại ý định + in bảng chỉ số cho báo cáo
train_chatbot.bat

:: 3. Bật hệ thống như bình thường
start_all.bat
```

Sau đó:

| Nơi | Đường dẫn |
|---|---|
| Widget chat (mọi trang khách) | nút tròn góc dưới bên phải |
| Trang quản trị chatbot | `http://localhost:3000/admin/chatbot` |
| API tài liệu tự sinh | `http://127.0.0.1:8000/docs` |

> Bỏ qua bước 2 thì lần hỏi đầu tiên sẽ tự huấn luyện ngay trong request và mất
> vài chục giây. Chạy `train_chatbot.bat` trước là để tránh đúng chuyện đó, và
> để có bảng chỉ số đưa vào báo cáo.

---

## 2. Kiến trúc — 5 tầng

```
        "Doanh thu tuần trước bao nhiêu?"
                     │
   ┌─────────────────▼─────────────────────────────────────────┐
   │ ① tien_xu_ly.py    Chuẩn hóa                              │
   │    teencode "dt" → "doanh thu", bỏ dấu câu, gom khoảng    │
   └─────────────────┬─────────────────────────────────────────┘
                     ▼
   ┌───────────────────────────────────────────────────────────┐
   │ ② phan_loai.py     PHÂN LOẠI Ý ĐỊNH   ← học máy tự train  │
   │    TF-IDF từ (1-2 gram) ⊕ TF-IDF n-gram ký tự (2-5)       │
   │    → hoi_doanh_thu, độ tin cậy 0.94                       │
   └─────────────────┬─────────────────────────────────────────┘
                     ▼
   ┌───────────────────────────────────────────────────────────┐
   │ ③ thuc_the.py      TRÍCH XUẤT THAM SỐ                     │
   │    "tuần trước" → {tu: 2026-07-27, den: 2026-08-02}       │
   │    tên món / nguyên liệu tra từ điển sinh động từ CSDL    │
   └─────────────────┬─────────────────────────────────────────┘
                     ▼
   ┌───────────────────────────────────────────────────────────┐
   │ ④ truy_van.py      MẪU SQL CÓ THAM SỐ                     │
   │    SELECT SUM(thanhtien) … WHERE ngay_dat BETWEEN :tu AND │
   │    :den        ← KHÔNG sinh SQL tự do                     │
   └─────────────────┬─────────────────────────────────────────┘
                     ▼
   ┌───────────────────────────────────────────────────────────┐
   │ ⑤ tra_loi.py       SINH CÂU TRẢ LỜI + bảng + biểu đồ      │
   └─────────────────┬─────────────────────────────────────────┘
                     ▼
        "Doanh thu tuần trước (27/07 → 02/08): 128.450.000đ …"
                     │
              ghi vào chatbot_hoi_thoai
```

Điều phối: `ml_service/chatbot/bot.py`.

### Bản đồ tệp

| Tệp | Vai trò |
|---|---|
| `ml_service/chatbot/tien_xu_ly.py` | Chuẩn hóa, bỏ dấu, đo tương đồng 3-gram |
| `ml_service/chatbot/y_dinh.py` | **Bộ từ điển 37 ý định + trình sinh dữ liệu** |
| `ml_service/chatbot/phan_loai.py` | Huấn luyện, đánh giá, suy luận, quét ngưỡng |
| `ml_service/chatbot/thuc_the.py` | Thời gian tiếng Việt, từ điển món/nguyên liệu |
| `ml_service/chatbot/truy_van.py` | Mẫu SQL an toàn + phân quyền |
| `ml_service/chatbot/tra_loi.py` | Sinh câu trả lời tiếng Việt |
| `ml_service/chatbot/bot.py` | Điều phối + nhật ký |
| `ml_service/chatbot/train.py` | CLI huấn luyện, in bảng chỉ số |
| `services/chatbotService.js` | Cầu nối Node → Python, có bộ dự phòng |
| `routes/chatbot.js` | API công khai + trang quản trị |
| `views/partials/chatbot.ejs` | Widget chat (nhúng trong footer) |
| `views/admin/chatbot.ejs` | Trang quản trị chatbot |

---

## 3. Bộ dữ liệu — tự xây

Không có bộ dữ liệu hỏi đáp tiếng Việt công khai nào chứa các ý định đặc thù của
một nhà hàng (hỏi hiệu suất bếp, hỏi bàn trống, hỏi đơn đang chờ). Vì vậy bộ dữ
liệu được xây từ đầu.

### Cách sinh

Mỗi ý định được mô tả bằng một số **mẫu câu** dùng hai ký pháp:

```python
"{doanh thu|dt} <tg> {là bao nhiêu|bao nhiêu|thế nào}"
#  └ chọn một trong 2   └ chỗ trống      └ chọn một trong 3
#  → 2 × 3 = 6 biến thể, mỗi biến thể điền một mốc thời gian mẫu
```

### Quy mô

| Chỉ số | Giá trị |
|---|---|
| Số ý định | **37** (6 chung · 21 khách hàng · 10 quản lý) |
| Số mẫu câu viết tay | **~300** |
| Số câu sinh ra | **~4.400** |
| Độ dài trung bình | ~5,4 từ |
| Tập kiểm thử viết tay | **65 câu** |
| Tập ngoài phạm vi | **20 câu** |

> **Phạm vi đã thu hẹp có chủ đích.** Bản đầu có 44 ý định, trong đó 8 ý định
> chạm vào **tiền và kho**: doanh thu, so sánh doanh thu, lợi nhuận, giá trị đơn
> trung bình, tồn kho, nguyên liệu sắp hết, lô sắp hết hạn, hiệu suất nhân viên.
> Toàn bộ 8 ý định này **đã được gỡ bỏ** — xem mục 7, Lớp 5.

Bộ sinh dùng seed cố định (`SEED = 20260804`, trùng quy ước với bộ sinh dữ liệu
lịch sử ở migration 003) nên **chạy lại cho ra đúng bộ dữ liệu cũ** — số liệu
trong luận văn tái lập được.

### Tăng cường dữ liệu đặc thù tiếng Việt

30% số câu được nhân bản sang **dạng không dấu** (`"doanh thu hôm qua"` →
`"doanh thu hom qua"`). Người Việt gõ không dấu rất nhiều, nhất là trên điện
thoại; nếu không dạy mô hình điều này thì bot gần như vô dụng trên thực tế.

---

## 4. Ba nguyên tắc phương pháp luận

Đây là phần hội đồng thường hỏi nhất — cùng tinh thần với phần dự báo chuỗi
thời gian của hệ thống.

### 4.1. Chia tập theo **nhóm mẫu câu**, không chia ngẫu nhiên

Nếu chia ngẫu nhiên từng câu, hai câu sinh ra từ **cùng một mẫu** sẽ rơi vào cả
tập huấn luyện lẫn tập kiểm thử. Mô hình gần như đã "thấy trước" câu kiểm thử →
độ chính xác đẹp giả tạo, khoảng 99%.

Hệ thống dùng `GroupShuffleSplit` với nhóm là **mã mẫu câu**: toàn bộ câu sinh
từ một mẫu chỉ nằm ở một bên. Con số thu được thấp hơn nhưng đo đúng thứ cần đo:
**khả năng hiểu một cách diễn đạt chưa từng thấy**.

Đây chính là phiên bản dành cho văn bản của nguyên tắc "chia theo mốc thời gian,
không dùng `train_test_split` ngẫu nhiên" ở phần dự báo.

### 4.2. Luôn có mô hình nền

Mô hình nền `Nền – đoán nhãn phổ biến nhất` luôn có mặt trong bảng so sánh. Bất
kỳ mô hình nào không vượt được nó thì không có giá trị thực tế.

### 4.3. Tập kiểm thử viết tay mới là thước đo thật

Ngoài tập sinh, có **66 câu do người viết tự do** — có lỗi chính tả, viết tắt,
diễn đạt vòng vo, không theo mẫu nào:

```
"cho mình hỏi quán mình mấy giờ đóng cửa vậy ạ"
"toi nay con ban trong khong ban"
"thang nay so voi thang truoc the nao"
```

Mô hình được **chọn theo F1-macro trên tập viết tay**, không theo tập sinh.

---

## 5. Biểu diễn đặc trưng — hai kênh song song

| Kênh | Đặc trưng | Bắt được gì |
|---|---|---|
| 1 | TF-IDF trên **từ** (1–2 gram) | Cụm từ mang nghĩa: "doanh thu", "tồn kho" |
| 2 | TF-IDF trên **n-gram ký tự** (2–5), bản bỏ dấu | Gõ không dấu, sai chính tả, viết dính |

Hai kênh ghép bằng `FeatureUnion`.

**Vì sao không dùng thư viện tách từ tiếng Việt** (`underthesea`, `pyvi`):
n-gram ký tự đã phủ được phần lớn vai trò của tách từ, đồng thời suy giảm mượt
hơn hẳn khi gặp lỗi gõ — một lỗi nhỏ chỉ làm hỏng vài n-gram thay vì biến cả từ
thành từ lạ. Đổi lại hệ thống không phải thêm một phụ thuộc nặng.

---

## 6. Kết quả thực nghiệm

Chạy `train_chatbot.bat` để sinh bảng này (số liệu thay đổi theo máy):

```
  Mô hình                        DoCX(sinh) F1(sinh) DoCX(tay) F1(tay) F1(từ chối) Train(s) ms/câu
  -----------------------------------------------------------------------------------------------
  Nền - đoán nhãn phổ biến nhất      ...      ...      ...      ...        ...       ...     ...
  kNN cosine (k=5)                   ...      ...      ...      ...        ...       ...     ...
  Naive Bayes (chỉ TF-IDF từ)        ...      ...      ...      ...        ...       ...     ...
  SVM tuyến tính                     ...      ...      ...      ...        ...       ...     ...
* Hồi quy Logistic                   ...      ...      ...      ...        ...       ...     ...
```

Bảng còn được ghi vào bảng `chatbot_danh_gia` và hiển thị lại ở
`/admin/chatbot` — xem được ngay cả khi Python đang tắt.

**Cách đọc bảng khi viết báo cáo:**

- Chênh lệch giữa **Naive Bayes (chỉ TF-IDF từ)** và các mô hình dùng cả hai
  kênh chính là **đóng góp của n-gram ký tự** — đây là một nghiên cứu loại bỏ
  (ablation) có sẵn trong bảng.
- Chênh lệch giữa cột **(sinh)** và cột **(tay)** cho thấy khoảng cách giữa dữ
  liệu sinh theo mẫu và ngôn ngữ tự nhiên thật. Nêu thẳng con số này thay vì
  giấu đi.
- Cột **ms/câu** trả lời câu hỏi "chạy nổi trên máy thường không".
- Cột **F1(từ chối)** là chỉ số **quyết định mô hình nào được chọn** — xem ngay
  dưới đây.

### Chọn mô hình theo F1 *có từ chối*

Bản đầu chọn mô hình theo F1-macro trên tập viết tay. Chỉ số đó chỉ đo khả năng
**nhận dạng** câu nằm trong phạm vi, mà bỏ qua khả năng **từ chối** câu nằm ngoài
— trong khi ở vận hành thật, thứ chặn câu ngoài phạm vi không phải bộ phân loại
mà là ngưỡng tin cậy.

Thiếu sót này đã trả giá thật: Naive Bayes thắng với F1(tay) 97% rồi khi chạy
thật nó gán nhãn `hoi_noi_bo` với độ tin cậy 0,50 cho câu *"tôi để quên áo khoác
ở quán hôm qua"*.

Nay `phan_loai.py` tính thêm **F1-macro trên tập gộp**: tập câu viết tay (trong
phạm vi) cộng tập ngoài phạm vi gán nhãn `khong_hieu`, và áp đúng phép từ chối
theo ngưỡng như lúc chạy thật. Một chỉ số duy nhất, không trọng số tùy tiện, đo
đúng cái người dùng cảm nhận. Mô hình được chọn theo chỉ số này.

### Hiệu chỉnh xác suất cho SVM

`LinearSVC` không có `predict_proba`, nên điểm tin cậy trước đây được tính bằng
softmax trên `decision_function`. Với 37 nhãn, cách này cho đỉnh chỉ 0,1–0,3
trong khi Hồi quy Logistic cho 0,9+. Hai mô hình **dùng chung một ngưỡng từ chối
0,45**, nên hôm nào SVM thắng là bot trả về "chưa hiểu" cho **mọi** câu hỏi —
kể cả "quán mấy giờ mở cửa". Đây không phải giả thuyết: nó đã xảy ra thật.

Nay SVM được bọc trong `CalibratedClassifierCV(method="sigmoid")` — hiệu chỉnh
Platt — để điểm của nó nằm cùng thang xác suất với Logistic. Giá phải trả là
huấn luyện lâu hơn khoảng 3 lần (0,8s → 2,5s), không đáng kể.

### Ngưỡng tin cậy

Bot chỉ trả lời khi độ tin cậy vượt ngưỡng; dưới ngưỡng thì nói "chưa hiểu" và
hỏi lại. `train.py` in bảng quét ngưỡng với ba chỉ số đối nghịch:

| Chỉ số | Ý nghĩa | Mong muốn |
|---|---|---|
| Từ chối đúng | % câu **ngoài phạm vi** bị từ chối | càng cao càng tốt |
| Từ chối oan | % câu **hợp lệ** bị từ chối nhầm | càng thấp càng tốt |
| Đúng & nhận | % câu hợp lệ vừa được nhận vừa đoán đúng | càng cao càng tốt |

Nhờ bảng này, việc chọn ngưỡng là một **quyết định có biện luận**, không phải
con số chọn bừa. Ngưỡng mặc định 0,45; quản lý chỉnh qua khóa
`chatbot.nguong_tin_cay` trong bảng `cau_hinh`.

---

## 7. An ninh — năm lớp độc lập

### Lớp 1 — Không sinh SQL tự do

Mỗi ý định gắn cứng với một hàm xử lý viết sẵn, bên trong là câu SQL cố định
với **tham số ràng buộc** (`:tu`, `:den`, `:id`). Văn bản người dùng chỉ bao giờ
đi vào **vị trí tham số**, không bao giờ trở thành **cú pháp SQL**.

Hệ quả: không có đường nào để injection; không thể hỏi ra bảng không nằm trong
`truy_van.py`; không thể sinh ra câu SQL sai cú pháp.

Đây là điểm khác biệt căn bản với cách tiếp cận "để mô hình ngôn ngữ tự viết
SQL" — cách đó mạnh hơn về độ linh hoạt nhưng phải kèm cả một tầng kiểm duyệt
câu lệnh, và vẫn không bảo đảm tuyệt đối.

### Lớp 2 — Quyền suy từ phiên đăng nhập

Tham số `quyen` gửi sang Python được suy ra từ `req.session` phía server,
**không bao giờ lấy từ body request**. Khách sửa JSON cũng không thể tự nâng
mình lên quản lý.

10 ý định nhóm `quan_ly` còn lại bị chặn **trước khi chạm vào CSDL**. Mô hình chỉ
làm nhiệm vụ nhận dạng, không được phép là chốt bảo vệ an ninh.

### Lớp 3 — Dữ liệu cá nhân lấy từ phiên

Câu "đơn của tôi tới đâu rồi" tra theo `id_kh` **lấy từ phiên đăng nhập**, không
lấy từ nội dung câu hỏi. Người dùng không thể gõ "đơn của khách số 15".

### Lớp 4 — Giới hạn tần suất và độ dài

20 câu / 60 giây cho mỗi phiên; câu hỏi tối đa 500 ký tự.

---

### Lớp 5 — Bot không biết đường nào dẫn tới tiền và kho

Phân quyền ở lớp 2 vẫn đúng, nhưng mọi lớp phòng thủ đều có thể sai, và cái giá
của một lần sai ở đây là con số doanh thu hoặc giá vốn của nhà hàng lọt ra ngoài.
Cách chắc chắn nhất để một dữ liệu không bị lộ qua chatbot là **chatbot không hề
biết đường nào dẫn tới dữ liệu đó**.

Vì vậy 8 ý định về tiền và kho đã bị gỡ khỏi cả bốn tầng: bộ dữ liệu huấn luyện,
tầng truy vấn, mẫu câu trả lời và ô gợi ý câu hỏi. Kèm theo đó:

* `_tong_quan()` trong `truy_van.py` **không còn trả về bất kỳ trường tiền nào**
  (trước đây trả cả `doanh_thu`, `chi_phi_nguyen_lieu`, `loi_nhuan_gop`,
  `gia_tri_don_tb` cho mọi ý định dùng chung nó — nghĩa là chỉ cần hỏi "hôm nay
  bao nhiêu đơn" là cả cụm số liệu tài chính đi kèm xuống trình duyệt, dù câu trả
  lời không đọc ra).
* "Top món bán chạy" và "món bán chậm" chỉ còn cột **số phần bán**, bỏ cột doanh
  thu và lợi nhuận cùng phép JOIN sang giá vốn nguyên liệu.
* "Giờ cao điểm" đo bằng **số đơn** thay vì doanh thu.
* Tầng trích thực thể không còn nạp bảng `nguyen_lieu`.

**Nhãn từ chối có chủ đích.** Một bộ phân loại 37 nhãn luôn phải chọn một trong
37 nhãn đó. Sau khi gỡ 8 ý định, câu "doanh thu tuần trước bao nhiêu" không còn
nhãn nào đúng để về, nên mô hình đẩy nó sang `hoi_top_mon` với độ tin cậy 0,484 —
trên ngưỡng — và bot trả về bảng món bán chạy. Vì vậy có thêm một ý định
`hoi_noi_bo` **không truy vấn gì cả**, chỉ để bot nhận ra câu hỏi thuộc số liệu
nội bộ và từ chối cho đúng, kèm chỉ dẫn xem ở trang `/analytics`.

Người quản lý xem các số này ở trang **Phân tích** và **Dự báo** — nơi đã có
phân quyền theo chức danh.

## 7b. Khi bot không hiểu — dẫn về người thật

Đây là câu bot nói **nhiều nhất** trong thực tế. Một bộ phân loại 37 nhãn sẽ gặp
vô số câu nằm ngoài 37 nhãn đó: *"món này ăn cay không"*, *"cho bé 3 tuổi ăn được
món nào"*, *"tôi để quên áo khoác ở quán hôm qua"* — toàn những việc chỉ **người
thật** trả lời được.

Bản đầu chỉ nói "mình chưa hiểu ý bạn" rồi liệt kê lại năng lực của bot. Với
người đang cần một câu trả lời cụ thể thì đó là ngõ cụt: họ hỏi lại lần hai, vẫn
không hiểu, rồi thôi.

Nay mọi ngõ cụt đều dẫn về nhân viên, và lời mời khác nhau tùy người đang hỏi:

| Người hỏi | Câu trả lời | Nút hiện ra |
|---|---|---|
| Chưa đăng nhập | "Bạn **đăng ký** hoặc **đăng nhập** rồi vào **mục Chat**…" | **Đăng nhập** · Đăng ký |
| Đã đăng nhập | "Bạn vào **mục Chat** để nhắn trực tiếp với nhân viên…" | **Nhắn với nhân viên** |

Máy chủ quyết định biến thể nào qua cờ `can_dang_nhap` (suy từ phiên, không đoán
ở trình duyệt): khách đã đăng nhập mà lại mời "đăng ký" thì vừa thừa vừa khó
hiểu, còn khách chưa đăng nhập mà đưa thẳng `/chat` thì bấm vào chỉ bị đá về
trang đăng nhập.

Cùng một lời mời được dùng ở **ba** đường: bot không hiểu (`tra_loi._khong_hieu`),
Python tắt (`chatbotService.traLoiDuPhong`), và chatbot bị tắt qua cấu hình
(`routes/chatbot.js`). Với người dùng thì cả ba đều là "bot không trả lời được",
nên phải nói cùng một câu.

Dòng "hay ý bạn là…" chỉ gợi ý những ý định người đó **được phép dùng** — không
lọc thì khách vãng lai có thể nhận lại *"Hay ý bạn là: Số lượt khách?"*, vừa
quảng cáo một năng lực họ không dùng được, vừa hé lộ rằng bot tra được số liệu
nội bộ.

---

## 8. Không làm sập web

Theo đúng nguyên tắc chung của hệ thống, `services/chatbotService.js` bọc mọi
lời gọi sang cổng 8000. Nếu Python chưa bật hoặc lỗi, nó chuyển sang **bộ trả
lời dự phòng** viết bằng JavaScript: so khớp từ khóa cho vài ý định phổ biến
nhất (giờ mở cửa, địa chỉ, liên hệ, thanh toán, giao hàng, món bán chạy), đọc
nội dung từ bảng `cau_hinh`.

Chế độ dự phòng được **ghi rõ trên giao diện** để người dùng không tưởng nhầm
đó là năng lực đầy đủ. Và nó **không bao giờ trả về số liệu kinh doanh nội bộ**.

---

## 9. Hội thoại nhiều lượt

Bot có bộ nhớ một bước. Khi thiếu tham số bắt buộc:

```
Khách:  giá bao nhiêu
Bot:    Bạn muốn hỏi giá món nào ạ?          ← ghi nhớ: đang chờ tham số "mon"
Khách:  gà nướng
Bot:    Gà nướng (GÀ) có giá 200.000đ        ← ghép vào ý định đang chờ
```

Ngữ cảnh lưu trong **phiên phía server**, không lấy từ body — nếu tin body thì
người dùng có thể tự khai "ý định đang chờ" bất kỳ để lách qua bước phân loại.

Điều kiện ghép: lượt mới phải có tham số cần **và** độ tin cậy dưới 0,75. Nếu
người dùng đổi hẳn chủ đề thì ý định mới được tôn trọng.

---

## 10. Vòng lặp cải tiến

Bảng `chatbot_hoi_thoai` ghi lại mọi lượt hỏi. Trang `/admin/chatbot` hiển thị
**danh sách câu bot chưa hiểu**, sắp theo số lần gặp.

```
Câu chưa hiểu (từ nhật ký thật)
        │
        ▼
Thêm mẫu câu vào ml_service/chatbot/y_dinh.py
        │
        ▼
train_chatbot.bat  (hoặc bấm "Huấn luyện lại" trên trang quản trị)
        │
        ▼
Độ phủ tăng — đo lại bằng chính bảng thống kê đó
```

Đây là một vòng MLOps thu nhỏ và **đo được**: tỷ lệ hiểu trước/sau mỗi lần bổ
sung là một biểu đồ tốt cho báo cáo.

Khách còn chấm 👍/👎 mỗi câu trả lời (`chatbot_hoi_thoai.huu_ich`) — dữ liệu để
đo mức hài lòng thật.

---

## 11. Thêm một ý định mới

1. Mở `ml_service/chatbot/y_dinh.py`, thêm mục vào `Y_DINH` với **ít nhất 8 mẫu
   câu** (ít hơn thì phép chia theo nhóm không đủ mẫu cho cả hai bên):

```python
"hoi_wifi": {
    "nhom": "khach",
    "mo_ta": "Hỏi mật khẩu wifi",
    "mau": [
        "{cho|} {xin|hỏi} {mật khẩu|pass} wifi",
        "wifi {tên gì|mật khẩu gì|pass gì}",
        # … tối thiểu 8 mẫu
    ],
},
```

2. Nếu ý định cần dữ liệu: viết hàm `_q_...` trong `truy_van.py` rồi đăng ký vào
   `THU_VIEN`. Nếu chỉ là câu trả lời cố định: thêm vào `NOI_DUNG_TINH` và thêm
   khóa `chatbot.*` vào migration.
3. Viết hàm sinh câu trả lời trong `tra_loi.py`, đăng ký vào `BO_SINH`.
4. Thêm 1–2 câu vào `BO_KIEM_THU_TAY` để ý định mới cũng được đo.
5. Chạy `train_chatbot.bat`.

---

## 12. Hạn chế — nêu trung thực trong báo cáo

1. **Chỉ hiểu trong phạm vi 37 ý định.** Bot không tán gẫu tự do, không trả lời
   câu hỏi ngoài lĩnh vực nhà hàng. Đây là đánh đổi có chủ đích: đổi độ linh
   hoạt lấy tính đúng đắn tuyệt đối của số liệu và an toàn SQL.

2. **Dữ liệu huấn luyện sinh từ mẫu.** Dù đã chia theo nhóm mẫu và có tập viết
   tay, bộ dữ liệu vẫn do một người viết nên chưa phủ hết cách nói của người
   dùng thật. Nhật ký hội thoại chính là cơ chế khắc phục dần.

3. **Trích xuất thực thể dùng luật, không dùng học máy.** Đây là lựa chọn thiết
   kế (tên món là dữ liệu sống, thêm món mới không được bắt huấn luyện lại),
   nhưng đồng nghĩa các cách diễn đạt thời gian lạ có thể không nhận ra.

4. **Câu trả lời sinh theo mẫu.** Văn phong kém tự nhiên hơn mô hình ngôn ngữ
   lớn. Đổi lại bot không bao giờ bịa số liệu.

5. **Món chay lọc theo từ khóa tên món** vì CSDL chưa có cột đánh dấu. Bot có
   nói rõ điều này và khuyên khách xác nhận với nhân viên — dị ứng là vấn đề an
   toàn, không được im lặng suy đoán.

6. **"Hôm nay" neo vào ngày có dữ liệu mới nhất**, không phải ngày hệ thống, để
   trình diễn được trên CSDL mô phỏng. Câu trả lời luôn ghi rõ mốc ngày đang
   dùng.

---

## 13. Hướng phát triển

- **Ghép thêm LLM ở tầng diễn đạt**: giữ nguyên tầng ②③④ (đảm bảo số liệu đúng
  và an toàn SQL), chỉ dùng mô hình ngôn ngữ để viết lại câu trả lời cho tự
  nhiên hơn. Kiến trúc hiện tại đã tách sẵn tầng ⑤ nên chỉ cần thay một hàm.
- **Nhận dạng giọng nói** cho khách quét QR tại bàn.
- **Chuyển tiếp sang nhân viên thật** khi bot từ chối hai lượt liên tiếp — hệ
  thống đã có sẵn phân hệ chat người–người để nối vào.

---

## 14. Đặt bàn qua hội thoại — bot thực hiện nghiệp vụ

Mã nguồn: `services/chatbotDatBan.js`, gắn vào `chatbotService.hoi()` **trước**
mọi tầng khác (chỉ kênh khách, tiếng Việt). Kiểm thử: `tests/chatbotDatBan.test.js`.

Bot không chỉ trả lời "đặt bàn thế nào" mà **đặt bàn thật** cho khách:

```
Khách: tối mai cho mình đặt bàn
Bot:   Bạn đến lúc mấy giờ ạ?            [18h] [18h30] [19h] [20h]
Khách: 7h
Bot:   Bàn mình đặt cho bao nhiêu người ạ? [2 người] [4 người] ...
Khách: 6 người, sinh nhật
Bot:   Còn bàn! 📅 Thứ Hai 21/12 · 🕖 19:00–21:00 · 👥 6 khách · 🪑 S03
       💰 Cọc 600.000đ (giờ cao điểm)     [Xác nhận đặt bàn] [Đổi giờ] [Hủy]
Khách: (bấm Xác nhận)
Bot:   ✅ Mã đặt bàn RSV-261221-XXXX — chờ nhà hàng xác nhận. [Xem chi tiết & QR]
```

### Máy trạng thái hội thoại

| Trạng thái | Bot làm gì | Chuyển sang |
|---|---|---|
| THU_THAP | Hỏi lần lượt ngày → giờ → số khách (chỉ hỏi mục còn thiếu) | đủ 3 mục → KIEM_TRA |
| KIEM_TRA | `reservationService.kiemTraKhaDung` — **chỉ đọc** | còn bàn → CHO_XAC_NHAN; hết bàn → đề xuất giờ khác → THU_THAP; vi phạm luật → báo + hỏi lại đúng mục sai |
| CHO_XAC_NHAN | Tóm tắt + nút Xác nhận / Đổi giờ / Hủy | xác nhận → TAO_LUOT_DAT; khách đổi ý → KIEM_TRA lại |
| TAO_LUOT_DAT | `reservationService.taoLuotDat` → trả mã đặt bàn | kết thúc |

Bất cứ lúc nào: "hủy / thôi" xóa trạng thái. Hỏi chuyện khác giữa chừng ("có món
chay không") thì bot trả lời bình thường nhưng **giữ** thông tin đang đặt; quá 20
phút im lặng thì bỏ.

### Trích thông tin bằng luật

| Mục | Hiểu được |
|---|---|
| Ngày | hôm nay, tối nay, mai, ngày kia/mốt, thứ 2–7, chủ nhật, "thứ 6 tuần sau", 25/12, "ngày 31", "ngày 2 tháng 1" (đã qua → tháng/năm sau) |
| Giờ | 19h, 7h30, 19:30, "7 giờ rưỡi tối", "12h trưa"; không ghi buổi thì 1–9h hiểu là chiều/tối; kế thừa buổi từ lượt trước ("đổi sang 8h" → 20:00) |
| Số khách | "6 người", "bàn 4", "sáu người", "2 vợ chồng"; trả lời chỉ một con số thì hiểu theo mục đang hỏi |
| Dịp | sinh nhật, kỷ niệm, tiếp khách/liên hoan, hẹn hò → lưu vào `occasion` |

Bẫy tiếng Việt đã xử lý: "sang" (không dấu) vừa là **sáng** vừa là **sang** ("đổi
sang 8h") → chỉ coi là buổi sáng khi đứng sau con số giờ hoặc đi với nay/mai.
"bàn 7 giờ" là giờ, không phải bàn 7 người.

Phân biệt **ý định đặt** với **câu hỏi chính sách**: "đặt bàn có cần cọc không",
"làm sao để đặt bàn" → nhường kho kiến thức trả lời, không mở luồng đặt.

### Nguyên tắc an toàn

1. **Không ghi thẳng CSDL** — đi qua đúng service của form đặt bàn trên web, nên
   giữ nguyên mọi luật: giờ mở cửa, đặt sát giờ, đặt quá xa, trần 30 khách online,
   khách bị chặn / hay no-show, khóa ô bàn chống đặt trùng, tiền cọc.
2. **Bắt buộc xác nhận tường minh** trước khi tạo lượt đặt; câu "có món chay
   không" không bị hiểu thành "có = đồng ý" (biểu thức xác nhận neo cả câu).
3. **Tên + SĐT lấy từ phiên đăng nhập** phía server; chưa đăng nhập thì bot vẫn
   kiểm tra bàn trống nhưng mời đăng nhập trước khi giữ bàn (giống form web).
4. Lượt đặt từ bot ghi `notes = 'Đặt qua trợ lý ảo (chatbot)'` → thống kê được
   tỉ lệ đặt bàn qua chatbot. Có thông báo thời gian thực cho màn hình nhân viên.
5. Quản lý tắt được bằng khóa `bat_dat_ban = false` trong thiết lập trợ lý.

---

## 15. Thực nghiệm học sâu trên GPU NVIDIA (CUDA): Transformer so với mô hình đang chạy

Mã nguồn: `ml_service/chatbot/phobert/`
- `xuat_du_lieu_phobert.py` (ở thư mục cha): xuất bộ dữ liệu + **chia tập y hệt** `phan_loai.py`.
- `huan_luyen_phobert.py`: fine-tune trên GPU của máy, đo, xuất ONNX.
- `Transformer_Colab_GPU.ipynb`: cùng quy trình cho máy không có GPU (Google Colab T4).
- `nap_ket_qua_phobert.py` (thư mục cha): đưa kết quả vào bảng `chatbot_danh_gia` → hiện trên trang quản trị.

### Câu hỏi thực nghiệm
Mô hình học sâu tiền huấn luyện cho tiếng Việt có hiểu ý định tốt hơn
TF-IDF + Hồi quy Logistic không, và phải trả giá bao nhiêu?

### Thiết lập (công bằng tuyệt đối)
- Cùng 4.447 câu / 37 ý định, **cùng cách chia theo nhóm mẫu câu** (3.279 train / 1.168 test, seed 20260804).
- Cùng 3 thước đo: tập sinh chia nhóm, 67 câu viết tay, F1 có từ chối (+20 câu ngoài phạm vi).
- Mô hình: **ViSoBERT** (`uitnlp/visobert`, UIT – ĐHQG TP.HCM, kiến trúc XLM-R, ~98 triệu tham số), tiền huấn
  luyện trên văn bản **mạng xã hội** tiếng Việt (teencode, không dấu), hợp với tin nhắn chatbot.
  PhoBERT (VinAI) chạy được bằng `--mo-hinh phobert` nhưng hiện là *gated repo* (cần đăng nhập Hugging Face).
- Phần cứng: **NVIDIA GeForce RTX 3050 Laptop GPU 4 GB**, PyTorch 2.11 + **CUDA 12.8**.
- Kỹ thuật GPU: AMP fp16 (Tensor Core), GradScaler, `torch.cuda.synchronize()` khi đo giờ.
  6 epoch, batch 16, lr 3e-5, warmup 10%.

### Kết quả

| Mô hình | Test chia nhóm | Viết tay | F1 có từ chối (ngưỡng 0,45) | Huấn luyện | Dự đoán / câu (CPU) | Dung lượng |
|---|---|---|---|---|---|---|
| **ViSoBERT (fine-tune GPU)** | **64,04%** | **94,03%** | 86,00% (**90,80%** ở ngưỡng 0,85) | 149 giây (GPU) | 37,6 ms (ONNX) | 391 MB |
| Hồi quy Logistic *(đang chạy)* | 52,05% | 92,54% | **90,31%** | 2 giây (CPU) | **0,19 ms** | ~2,6 MB |
| Naive Bayes | 43,92% | 97,01% | 86,48% | 0,1 giây | 0,11 ms | |
| SVM tuyến tính | 50,43% | 92,54% | 81,27% | 1,1 giây | 0,28 ms | |
| kNN cosine | 40,58% | 83,58% | 72,50% | 0,3 giây | 0,47 ms | |
| Nền (đoán nhãn phổ biến) | 3,00% | 16,42% | 0,59% | | | |

**GPU so với CPU** (cùng việc huấn luyện ViSoBERT): GPU 121 ms/bước, CPU 2.456 ms/bước, tức
**GPU nhanh hơn khoảng 20 lần**. Huấn luyện đủ trên GPU mất 2,5 phút, trên CPU ước tính khoảng 50 phút.
Bộ nhớ GPU dùng đỉnh 2,15 GB. Bản ONNX cho kết quả khớp 100% với bản PyTorch.

### Phân tích

1. **Transformer hiểu cách diễn đạt mới tốt hơn rõ rệt:** +12 điểm trên tập chia nhóm (64% so với 52%).
   Nhờ tiền huấn luyện, mô hình biết "còn bàn không" ≈ "có chỗ ngồi không" dù chưa từng thấy mẫu câu đó.
2. **Nhưng "tự tin quá mức":** độ tin cậy trung bình trên câu ngoài phạm vi là 0,59, nên ở ngưỡng 0,45
   nó từ chối kém hơn Logistic (86,0% so với 90,3%). Khi quét ngưỡng, 0,85 cho 90,8%, ngang Logistic.
   Kết luận: **mỗi mô hình cần ngưỡng riêng**, không được dùng chung ngưỡng.
3. **Cái giá:** dự đoán chậm hơn khoảng 200 lần (37,6 ms so với 0,19 ms), nặng hơn khoảng 150 lần, và huấn luyện
   lại cần GPU.

### Quyết định
**Giữ Hồi quy Logistic cho bản chạy thật:** F1 có từ chối (chỉ số phản ánh đúng trải nghiệm người dùng)
ngang nhau, trong khi Logistic chạy được trên máy chủ không có GPU (Railway) và nhẹ hơn rất nhiều.
ViSoBERT được giữ làm **mô hình đối chứng**, đồng thời là hướng nâng cấp khi lượng câu hỏi thật tăng lên:
chạy ONNX trên CPU (37 ms/câu vẫn chấp nhận được) cho những câu mà Logistic không chắc chắn.

> Lưu ý trung thực: kết quả là **một lần chạy với một seed**. Muốn chắc chắn hơn thì chạy nhiều seed và
> báo cáo trung bình ± độ lệch chuẩn.

### Chạy lại
```bat
python -m ml_service.chatbot.xuat_du_lieu_phobert
ml_service\chatbot\phobert\.venv\Scripts\python ml_service\chatbot\phobert\huan_luyen_phobert.py --mo-hinh visobert
python -m ml_service.chatbot.nap_ket_qua_phobert visobert
```
Môi trường ảo `.venv` tách riêng (PyTorch CUDA khoảng 3 GB) để không đụng thư viện của ML service. Tạo lại bằng:
`python -m venv ml_service\chatbot\phobert\.venv` rồi
`pip install torch --index-url https://download.pytorch.org/whl/cu128` và
`pip install "transformers>=4.40,<5" underthesea sentencepiece onnx onnxruntime scikit-learn pandas`.
