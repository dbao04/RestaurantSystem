"""Xuat bo du lieu y dinh sang JSON de fine-tune PhoBERT tren GPU (Google Colab).

    python -m ml_service.chatbot.xuat_du_lieu_phobert

Tao file `ml_service/chatbot/phobert/du_lieu_phobert.json` gom:
  - cau da chuan hoa + nhan + ma nhom mau cau
  - chi so train / test chia GIONG HET `phan_loai.huan_luyen_va_danh_gia`
    (GroupShuffleSplit, cung seed, cung ti le) -> so sanh PhoBERT voi Logistic
    tren CUNG mot tap kiem thu, khong ai duoc loi the
  - tap cau viet tay, tap ngoai pham vi, nguong tu choi dang dung
  - ket qua cua 5 mo hinh hien tai tren chinh cach chia nay (de notebook in
    bang so sanh ngay sau khi huan luyen xong)

Vi sao tach sang Colab: may chu nha hang va Railway khong co GPU. Colab cho
GPU NVIDIA (T4) mien phi, du de fine-tune PhoBERT-base trong vai phut.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from . import phan_loai as pl
from . import y_dinh as yd
from .tien_xu_ly import chuan_hoa

THU_MUC = Path(__file__).resolve().parent / "phobert"
TEP_RA = THU_MUC / "du_lieu_phobert.json"
TI_LE_KIEM_THU = 0.25


def xuat() -> Path:
    from sklearn.model_selection import GroupShuffleSplit

    cau, nhan, ma_mau = yd.sinh_du_lieu(seed=yd.SEED)
    cau_arr = np.array(cau, dtype=object)
    nhan_arr = np.array(nhan)
    chia = GroupShuffleSplit(n_splits=1, test_size=TI_LE_KIEM_THU, random_state=yd.SEED)
    idx_train, idx_test = next(chia.split(cau_arr, nhan_arr, groups=np.array(ma_mau)))

    print("Dang huan luyen lai 5 mo hinh hien tai de lay so lieu doi chung...")
    kq = pl.huan_luyen_va_danh_gia(ti_le_kiem_thu=TI_LE_KIEM_THU, seed=yd.SEED)
    doi_chung = [
        {
            "mo_hinh": k.ten,
            "do_chinh_xac": round(k.do_chinh_xac * 100, 2),
            "f1_macro": round(k.f1_macro * 100, 2),
            "do_chinh_xac_tay": round(k.do_chinh_xac_tay * 100, 2),
            "f1_macro_tay": round(k.f1_macro_tay * 100, 2),
            "f1_tu_choi": round(k.f1_macro_tu_choi * 100, 2),
            "giay_huan_luyen": round(k.giay_huan_luyen, 2),
            "ms_moi_cau": round(k.mili_giay_moi_cau, 3),
            "duoc_chon": k.ten == kq["ten_tot"],
        }
        for k in kq["ket_qua"]
    ]

    du_lieu = {
        "mo_ta": "Bo du lieu y dinh chatbot nha hang - tu xay, chia theo nhom mau cau",
        "seed": yd.SEED,
        "nguong_tin_cay": pl.NGUONG_TIN_CAY,
        "nhan": sorted(set(nhan)),
        "cau": [chuan_hoa(c) for c in cau],
        "nhan_cau": list(nhan),
        "ma_mau": [str(m) for m in ma_mau],
        "idx_train": [int(i) for i in idx_train],
        "idx_test": [int(i) for i in idx_test],
        "kiem_thu_tay": [{"cau": chuan_hoa(c), "nhan": n} for c, n in yd.BO_KIEM_THU_TAY],
        "ngoai_pham_vi": [chuan_hoa(c) for c in yd.BO_NGOAI_PHAM_VI],
        "doi_chung": doi_chung,
    }
    THU_MUC.mkdir(parents=True, exist_ok=True)
    TEP_RA.write_text(json.dumps(du_lieu, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"\nDa ghi {TEP_RA}")
    print(f"  {len(cau)} cau sinh | {len(du_lieu['nhan'])} y dinh | "
          f"train {len(idx_train)} / test {len(idx_test)} | "
          f"viet tay {len(yd.BO_KIEM_THU_TAY)} | ngoai pham vi {len(yd.BO_NGOAI_PHAM_VI)}")
    print("\nDoi chung (cung cach chia):")
    for d in doi_chung:
        print(f"  {d['mo_hinh']:<32} test {d['do_chinh_xac']:>6.2f}%  tay {d['do_chinh_xac_tay']:>6.2f}%  "
              f"F1 tu choi {d['f1_tu_choi']:>6.2f}%{'  <- dang dung' if d['duoc_chon'] else ''}")
    return TEP_RA


if __name__ == "__main__":
    xuat()
