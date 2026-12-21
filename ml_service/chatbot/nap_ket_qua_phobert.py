"""Dua ket qua thuc nghiem PhoBERT vao bang `chatbot_danh_gia`.

    python -m ml_service.chatbot.nap_ket_qua_phobert [visobert|phobert]

Doc `ml_service/chatbot/phobert/ket_qua/ket_qua_<mo_hinh>.json` (do
huan_luyen_phobert.py hoac notebook Colab tao ra) va them mot dong "PhoBERT"
vao bang so sanh mo hinh -> trang quan tri chatbot hien mo hinh Transformer canh cac mo
hinh hien tai.

`la_mo_hinh_chon = 0`: day la THUC NGHIEM SO SANH, khong doi mo hinh dang chay
that. Luu y `python -m ml_service.chatbot.train` xoa sach bang truoc khi ghi,
nen sau moi lan huan luyen lai can chay lai lenh nay.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

THU_MUC = Path(__file__).resolve().parent / "phobert" / "ket_qua"


def nap(mo_hinh: str = "visobert") -> None:
    from ..db import chay_sql

    TEP = THU_MUC / f"ket_qua_{mo_hinh}.json"
    if not TEP.exists():
        raise SystemExit(f"Chua co {TEP} - hay chay huan_luyen_phobert.py truoc.")
    k = json.loads(TEP.read_text(encoding="utf-8"))
    ten = f"{k['mo_hinh'].split(' (')[0]} (GPU {k.get('gpu', '')})"[:80]
    chay_sql("DELETE FROM chatbot_danh_gia WHERE mo_hinh = :mh", {"mh": ten})
    chay_sql(
        """INSERT INTO chatbot_danh_gia
             (mo_hinh, do_chinh_xac, f1_macro, do_chinh_xac_tay, f1_macro_tay,
              giay_huan_luyen, ms_moi_cau, la_mo_hinh_chon)
           VALUES (:mh, :dcx, :f1, :dcx_t, :f1_t, :giay, :ms, 0)""",
        [{
            "mh": ten,
            "dcx": round(k["do_chinh_xac"], 2),
            "f1": round(k["f1_macro"], 2),
            "dcx_t": round(k["do_chinh_xac_tay"], 2),
            "f1_t": round(k["f1_macro_tay"], 2),
            "giay": round(k["giay_huan_luyen_gpu"], 2),
            "ms": round(k.get("ms_moi_cau_onnx_cpu", k.get("ms_moi_cau_cpu", 0)), 2),
        }],
    )
    print(f"Da nap: {ten} | test {k['do_chinh_xac']:.2f}% | viet tay {k['do_chinh_xac_tay']:.2f}% | "
          f"F1 tu choi {k['f1_tu_choi']:.2f}% | GPU {k.get('gpu')} nhanh hon CPU ~{k.get('tang_toc_gpu')} lan")


if __name__ == "__main__":
    nap(sys.argv[1] if len(sys.argv) > 1 else "visobert")
