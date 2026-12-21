"""Fine-tune PhoBERT / ViSoBERT cho bo phan loai y dinh - chay tren GPU NVIDIA bang CUDA.

THUC NGHIEM SO SANH
-------------------
Mo hinh dang chay that: TF-IDF (tu + n-gram ky tu) + Hoi quy Logistic, tren CPU.
Cau hoi khoa hoc: mot mo hinh hoc sau (Transformer) tien huan luyen cho tieng
Viet co tot hon khong, va phai tra gia bao nhieu (thoi gian, bo nho, GPU)?

Cong bang tuyet doi: CUNG bo du lieu, CUNG cach chia theo nhom mau cau, CUNG ba
thuoc do (tap sinh chia nhom / tap viet tay / F1 co tu choi), CUNG nguong.
Du lieu doc tu `du_lieu_phobert.json` (tao bang xuat_du_lieu_phobert.py).

KY THUAT GPU DUNG O DAY
  - PyTorch + CUDA: day tensor len card (`.to('cuda')`).
  - AMP (Automatic Mixed Precision) fp16: nhan ma tran bang Tensor Core, giam
    mot nua bo nho kich hoat -> vua voi card 4 GB (RTX 3050 Laptop).
  - GradScaler: nhan he so cho loss de gradient fp16 khong bi tran duoi ve 0.
  - torch.cuda.synchronize() truoc khi bam gio: lenh CUDA chay BAT DONG BO, khong
    dong bo thi do thoi gian bi sai (do luc gui lenh chu khong phai luc xong).

Chay (dung moi truong ao rieng de khong dung thu vien cua ML service):

    ml_service\\chatbot\\phobert\\.venv\\Scripts\\python ml_service\\chatbot\\phobert\\huan_luyen_phobert.py

Ket qua ghi vao ml_service/chatbot/phobert/ket_qua/.
"""
from __future__ import annotations

import argparse
import json
import os
import random
import time
from pathlib import Path

import numpy as np
import torch
from torch.utils.data import DataLoader, TensorDataset

GOC = Path(__file__).resolve().parent
TEP_DU_LIEU = GOC / "du_lieu_phobert.json"
THU_MUC_RA = GOC / "ket_qua"
# Hai lua chon. PhoBERT (VinAI) hien la "gated repo": phai co tai khoan Hugging
# Face, bam dong y dieu khoan tren trang mo hinh roi `hf auth login`. ViSoBERT
# (UIT - DHQG TP.HCM) cong khai, tien huan luyen tren VAN BAN MANG XA HOI tieng
# Viet (teencode, go khong dau, viet tat) - dung kieu tin nhan khach go vao chatbot.
MO_HINH = {
    "visobert": {"ten": "uitnlp/visobert", "nhan": "ViSoBERT", "tach_tu": False},
    "phobert": {"ten": "vinai/phobert-base-v2", "nhan": "PhoBERT-base-v2", "tach_tu": True},
}
MAXLEN = 48


def co_dinh_seed(s: int) -> None:
    random.seed(s)
    np.random.seed(s)
    torch.manual_seed(s)
    torch.cuda.manual_seed_all(s)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--epoch", type=int, default=6)
    ap.add_argument("--bs", type=int, default=16, help="batch size (16 vua card 4 GB)")
    ap.add_argument("--lr", type=float, default=3e-5)
    ap.add_argument("--cpu-buoc", type=int, default=10, help="so buoc chay thu tren CPU de so toc do")
    ap.add_argument("--mo-hinh", choices=list(MO_HINH), default="visobert")
    args = ap.parse_args()
    cfg = MO_HINH[args.mo_hinh]
    TEN_MO_HINH = cfg["ten"]

    from sklearn.metrics import accuracy_score, f1_score
    from transformers import AutoModelForSequenceClassification, AutoTokenizer, get_linear_schedule_with_warmup

    # ------------------------------------------------------------ 1. GPU
    print("=" * 78)
    print("1. KIEM TRA GPU")
    assert torch.cuda.is_available(), "Khong thay GPU CUDA - kiem tra driver NVIDIA / ban PyTorch cu12x"
    gpu = torch.cuda.get_device_name(0)
    print(f"   PyTorch {torch.__version__} | CUDA {torch.version.cuda} | cuDNN {torch.backends.cudnn.version()}")
    print(f"   GPU: {gpu} ({torch.cuda.get_device_properties(0).total_memory / 1e9:.1f} GB)")

    # ------------------------------------------------------------ 2. du lieu
    D = json.loads(TEP_DU_LIEU.read_text(encoding="utf-8"))
    NHAN = D["nhan"]
    nhan2id = {n: i for i, n in enumerate(NHAN)}
    SEED, NGUONG = D["seed"], D["nguong_tin_cay"]
    print("\n2. DU LIEU")
    print(f"   {len(D['cau'])} cau | {len(NHAN)} y dinh | train {len(D['idx_train'])} | test {len(D['idx_test'])}"
          f" | viet tay {len(D['kiem_thu_tay'])} | ngoai pham vi {len(D['ngoai_pham_vi'])}")

    # PhoBERT hoc tren van ban DA TACH TU ("dat_ban", "mon_an") -> dau vao phai giong vay.
    # ViSoBERT dung SentencePiece tren van ban tho -> khong tach tu.
    t0 = time.perf_counter()
    if cfg["tach_tu"]:
        from underthesea import word_tokenize
        tach = lambda c: word_tokenize(c, format="text")  # noqa: E731
    else:
        tach = lambda c: c  # noqa: E731
    print(f"   Mo hinh: {TEN_MO_HINH}")
    cau_tach = [tach(c) for c in D["cau"]]
    tay_tach = [tach(x["cau"]) for x in D["kiem_thu_tay"]]
    y_tay = [x["nhan"] for x in D["kiem_thu_tay"]]
    ngoai_tach = [tach(c) for c in D["ngoai_pham_vi"]]
    print(f"   Chuan bi dau vao xong trong {time.perf_counter() - t0:.1f}s. Vi du: {cau_tach[0]}")

    tok = AutoTokenizer.from_pretrained(TEN_MO_HINH)

    def ma_hoa(ds):
        return tok(list(ds), padding="max_length", truncation=True, max_length=MAXLEN, return_tensors="pt")

    enc_train = ma_hoa([cau_tach[i] for i in D["idx_train"]])
    y_train = torch.tensor([nhan2id[D["nhan_cau"][i]] for i in D["idx_train"]])
    ds_train = TensorDataset(enc_train["input_ids"], enc_train["attention_mask"], y_train)

    def huan_luyen(thiet_bi: str, so_epoch: int, toi_da_buoc: int | None = None):
        co_dinh_seed(SEED)
        mh = AutoModelForSequenceClassification.from_pretrained(TEN_MO_HINH, num_labels=len(NHAN)).to(thiet_bi)
        opt = torch.optim.AdamW(mh.parameters(), lr=args.lr, weight_decay=0.01)
        loader = DataLoader(ds_train, batch_size=args.bs, shuffle=True,
                            generator=torch.Generator().manual_seed(SEED))
        tong = so_epoch * len(loader)
        lich = get_linear_schedule_with_warmup(opt, int(0.1 * tong), tong)
        amp = thiet_bi == "cuda"
        scaler = torch.amp.GradScaler("cuda", enabled=amp)
        mh.train()
        buoc = 0
        if amp:
            torch.cuda.synchronize()
        t = time.perf_counter()
        for ep in range(so_epoch):
            tong_loss = 0.0
            for ids, mask, y in loader:
                ids, mask, y = ids.to(thiet_bi), mask.to(thiet_bi), y.to(thiet_bi)
                with torch.autocast(device_type="cuda", dtype=torch.float16, enabled=amp):
                    loss = mh(input_ids=ids, attention_mask=mask, labels=y).loss
                opt.zero_grad(set_to_none=True)
                scaler.scale(loss).backward()
                scaler.step(opt)
                scaler.update()
                lich.step()
                tong_loss += loss.item()
                buoc += 1
                if toi_da_buoc and buoc >= toi_da_buoc:
                    return mh, time.perf_counter() - t, buoc
            print(f"   epoch {ep + 1}/{so_epoch}  loss = {tong_loss / len(loader):.4f}"
                  f"  ({time.perf_counter() - t:.0f}s)")
        if amp:
            torch.cuda.synchronize()
        return mh, time.perf_counter() - t, buoc

    @torch.no_grad()
    def xac_suat(mh, ds, thiet_bi, bs=64):
        mh.eval()
        ra = []
        for i in range(0, len(ds), bs):
            enc = {k: v.to(thiet_bi) for k, v in ma_hoa(ds[i:i + bs]).items()}
            with torch.autocast(device_type="cuda", dtype=torch.float16, enabled=(thiet_bi == "cuda")):
                logits = mh(**enc).logits
            ra.append(torch.softmax(logits.float(), -1).cpu().numpy())
        return np.concatenate(ra)

    # ------------------------------------------------------------ 3. GPU
    print(f"\n3. FINE-TUNE TREN GPU ({args.epoch} epoch, batch {args.bs}, AMP fp16)")
    torch.cuda.reset_peak_memory_stats()
    mo_hinh, giay_gpu, buoc_gpu = huan_luyen("cuda", args.epoch)
    bo_nho_gpu = torch.cuda.max_memory_allocated() / 1e9
    ms_buoc_gpu = giay_gpu / buoc_gpu * 1000
    print(f"   => {buoc_gpu} buoc, {giay_gpu:.1f}s ({ms_buoc_gpu:.0f} ms/buoc), bo nho GPU dinh {bo_nho_gpu:.2f} GB")

    # ------------------------------------------------------------ 4. danh gia
    print("\n4. DANH GIA (3 thuoc do giong phan_loai.py)")
    X_test = [cau_tach[i] for i in D["idx_test"]]
    y_test = [D["nhan_cau"][i] for i in D["idx_test"]]
    p_test = xac_suat(mo_hinh, X_test, "cuda")
    p_tay = xac_suat(mo_hinh, tay_tach, "cuda")
    p_ngoai = xac_suat(mo_hinh, ngoai_tach, "cuda")
    nhan_tu = lambda p: [NHAN[i] for i in p.argmax(1)]  # noqa: E731
    d_test, d_tay, d_ngoai = nhan_tu(p_test), nhan_tu(p_tay), nhan_tu(p_ngoai)

    def f1_tu_choi(nguong):
        y_gop = y_tay + ["khong_hieu"] * len(ngoai_tach)
        d_gop = ([d if t >= nguong else "khong_hieu" for d, t in zip(d_tay, p_tay.max(1))]
                 + [d if t >= nguong else "khong_hieu" for d, t in zip(d_ngoai, p_ngoai.max(1))])
        return f1_score(y_gop, d_gop, average="macro", zero_division=0) * 100

    KQ = {
        "do_chinh_xac": accuracy_score(y_test, d_test) * 100,
        "f1_macro": f1_score(y_test, d_test, average="macro", zero_division=0) * 100,
        "do_chinh_xac_tay": accuracy_score(y_tay, d_tay) * 100,
        "f1_macro_tay": f1_score(y_tay, d_tay, average="macro", zero_division=0) * 100,
        "f1_tu_choi": f1_tu_choi(NGUONG),
    }
    # Softmax cua Transformer thuong "tu tin qua muc" -> quet nguong rieng cho mo hinh nay.
    quet = [(round(float(n), 2), f1_tu_choi(n)) for n in np.arange(0.30, 0.96, 0.05)]
    n_tot, f_tot = max(quet, key=lambda x: x[1])
    KQ["nguong_tot"], KQ["f1_tu_choi_nguong_tot"] = n_tot, f_tot
    KQ["tin_cay_tb_ngoai_pham_vi"] = float(p_ngoai.max(1).mean())
    KQ["tin_cay_tb_viet_tay"] = float(p_tay.max(1).mean())
    for k, v in KQ.items():
        print(f"   {k:<28}{v:.3f}")
    print("   Quet nguong:", "  ".join(f"{n:.2f}:{f:.1f}" for n, f in quet))
    sai = [(c, t, d) for c, t, d in zip(D["kiem_thu_tay"], y_tay, d_tay) if t != d]
    for c, t, d in sai[:8]:
        print(f"   sai: \"{c['cau']}\"  that={t}  doan={d}")

    # ------------------------------------------------------------ 5. toc do
    def ms_moi_cau(thiet_bi):
        mo_hinh.to(thiet_bi)
        for c in tay_tach[:3]:
            xac_suat(mo_hinh, [c], thiet_bi)
        if thiet_bi == "cuda":
            torch.cuda.synchronize()
        t = time.perf_counter()
        for c in tay_tach:
            xac_suat(mo_hinh, [c], thiet_bi)
        if thiet_bi == "cuda":
            torch.cuda.synchronize()
        return (time.perf_counter() - t) * 1000 / len(tay_tach)

    print("\n5. TOC DO DU DOAN (tung cau mot, nhu luc chay that)")
    KQ["ms_moi_cau_gpu"] = ms_moi_cau("cuda")
    KQ["ms_moi_cau_cpu"] = ms_moi_cau("cpu")
    print(f"   GPU {KQ['ms_moi_cau_gpu']:.1f} ms/cau | CPU {KQ['ms_moi_cau_cpu']:.1f} ms/cau")

    print(f"\n6. CUNG VIEC HUAN LUYEN TREN CPU ({args.cpu_buoc} buoc de do toc do)")
    _, giay_cpu, buoc_cpu = huan_luyen("cpu", 1, toi_da_buoc=args.cpu_buoc)
    ms_buoc_cpu = giay_cpu / buoc_cpu * 1000
    uoc_cpu = ms_buoc_cpu * buoc_gpu / 1000
    tang_toc = ms_buoc_cpu / ms_buoc_gpu
    print(f"   CPU {ms_buoc_cpu:.0f} ms/buoc -> uoc tinh huan luyen du: {uoc_cpu / 60:.1f} phut")
    print(f"   GPU {ms_buoc_gpu:.0f} ms/buoc -> thuc te: {giay_gpu / 60:.1f} phut  =>  GPU nhanh hon ~{tang_toc:.1f} lan")

    # ------------------------------------------------------------ 7. ONNX
    print("\n7. XUAT ONNX (trien khai tren CPU, khong can GPU)")
    THU_MUC_RA.mkdir(parents=True, exist_ok=True)
    tep_onnx = THU_MUC_RA / f"{args.mo_hinh}_y_dinh.onnx"
    mo_hinh.eval().to("cpu").float()
    mau = ma_hoa([tach("xin chào nhà hàng")])
    torch.onnx.export(
        mo_hinh, (mau["input_ids"], mau["attention_mask"]), str(tep_onnx),
        input_names=["input_ids", "attention_mask"], output_names=["logits"],
        dynamic_axes={"input_ids": {0: "lo"}, "attention_mask": {0: "lo"}, "logits": {0: "lo"}},
        opset_version=17, dynamo=False)
    import onnxruntime as ort
    phien = ort.InferenceSession(str(tep_onnx), providers=["CPUExecutionProvider"])

    def onnx_doan(ds):
        e = ma_hoa(ds)
        return phien.run(None, {"input_ids": e["input_ids"].numpy(),
                                "attention_mask": e["attention_mask"].numpy()})[0].argmax(1)

    khop = float((onnx_doan(tay_tach) == p_tay.argmax(1)).mean() * 100)
    t = time.perf_counter()
    for c in tay_tach:
        onnx_doan([c])
    KQ["ms_moi_cau_onnx_cpu"] = (time.perf_counter() - t) * 1000 / len(tay_tach)
    print(f"   ONNX khop PyTorch {khop:.1f}% | {KQ['ms_moi_cau_onnx_cpu']:.1f} ms/cau tren CPU | "
          f"{tep_onnx.stat().st_size / 1e6:.0f} MB")

    # ------------------------------------------------------------ 8. luu
    ket_qua = {
        "mo_hinh": f"{cfg['nhan']} (fine-tune GPU)",
        "ten_hf": TEN_MO_HINH,
        **{k: round(float(v), 3) for k, v in KQ.items()},
        "giay_huan_luyen_gpu": round(giay_gpu, 2),
        "giay_huan_luyen_cpu_uoc_tinh": round(uoc_cpu, 1),
        "tang_toc_gpu": round(tang_toc, 1),
        "bo_nho_gpu_dinh_gb": round(bo_nho_gpu, 2),
        "onnx_khop_pytorch": round(khop, 1),
        "so_epoch": args.epoch, "batch": args.bs, "lr": args.lr,
        "gpu": gpu, "cuda": torch.version.cuda, "pytorch": torch.__version__,
        "so_tham_so": int(sum(p.numel() for p in mo_hinh.parameters())),
        "luc": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    (THU_MUC_RA / f"ket_qua_{args.mo_hinh}.json").write_text(json.dumps(ket_qua, ensure_ascii=False, indent=1), encoding="utf-8")
    (THU_MUC_RA / "nhan.json").write_text(json.dumps(NHAN, ensure_ascii=False), encoding="utf-8")
    tok.save_pretrained(str(THU_MUC_RA / f"tokenizer_{args.mo_hinh}"))

    # ------------------------------------------------------------ 9. bang
    print("\n" + "=" * 78)
    print("BANG SO SANH (cung bo du lieu, cung cach chia theo nhom mau cau)")
    print(f"{'Mo hinh':<36}{'Test%':>8}{'Tay%':>8}{'F1 tu choi%':>13}{'Train(s)':>10}{'ms/cau':>9}")
    print(f"{ket_qua['mo_hinh']:<36}{KQ['do_chinh_xac']:>8.2f}{KQ['do_chinh_xac_tay']:>8.2f}"
          f"{KQ['f1_tu_choi']:>13.2f}{giay_gpu:>10.1f}{KQ['ms_moi_cau_onnx_cpu']:>9.2f}")
    for d in D["doi_chung"]:
        ten = d["mo_hinh"] + (" *" if d["duoc_chon"] else "")
        print(f"{ten:<36}{d['do_chinh_xac']:>8.2f}{d['do_chinh_xac_tay']:>8.2f}{d['f1_tu_choi']:>13.2f}"
              f"{d['giay_huan_luyen']:>10.2f}{d['ms_moi_cau']:>9.2f}")
    print(f"(*) mo hinh dang chay that. ms/cau cua {cfg['nhan']} la ONNX tren CPU.")
    print(f"\nDa luu ket qua vao {THU_MUC_RA}")
    print(f"Dua len trang quan tri: python -m ml_service.chatbot.nap_ket_qua_phobert {args.mo_hinh}")


if __name__ == "__main__":
    os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
    main()
