# ML service (FastAPI) - chay thanh MOT SERVICE RIENG tren Railway.
#
# Railway: tao service moi tu cung repo GitHub, them bien
#   RAILWAY_DOCKERFILE_PATH=ml_service/Dockerfile
# (build context la thu muc goc repo, nen COPY duoi day dung duong dan tu goc).
# Huong dan day du: HUONG_DAN_DEPLOY.md, muc "ML service tren Railway".
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# opencv-python can thu vien do hoa (libGL) khong co trong image slim -> dung ban
# headless: cung API, khong can man hinh. Moi truong lap trinh van giu opencv-python.
COPY ml_service/requirements.txt /tmp/requirements.txt
RUN sed -i 's/^opencv-python==/opencv-python-headless==/' /tmp/requirements.txt \
 && pip install -r /tmp/requirements.txt

COPY ml_service /app/ml_service

# Mo hinh nhan dien khuon mat (ONNX ~38 MB) khong nam trong git -> tai luc build.
# Tai loi thi van build tiep: cac chuc nang du bao / goi y / chatbot khong can no.
RUN python -m ml_service.tai_mo_hinh || echo "[canh bao] khong tai duoc mo hinh khuon mat"

# Railway cap cong qua bien PORT.
# --host "::" (khong phai 0.0.0.0): mang noi bo *.railway.internal cua Railway co the
# chi co IPv6; nghe 0.0.0.0 thi web Node goi vao bi tu choi -> "dich vu nhan dien chua
# ket noi". "::" tren Linux nghe ca IPv6 lan IPv4.
CMD ["sh", "-c", "uvicorn ml_service.main:app --host :: --port ${PORT:-8000}"]
