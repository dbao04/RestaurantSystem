/**
 * Nhap database/gs_restaurant.sql len MySQL cua host (Railway, ...).
 *
 *   node scripts/nhapDuLieuLenHost.js "mysql://root:MATKHAU@HOST:PORT/railway"
 *   node scripts/nhapDuLieuLenHost.js --thu        (chi dem cau lenh, khong ket noi)
 *
 * Vi sao khong dung lenh mysql cua XAMPP: do la client MariaDB 10.4, khong co
 * plugin caching_sha2_password nen khong dang nhap duoc MySQL 8/9 cua Railway.
 * Script nay dung mysql2 (da co trong du an) nen ket noi duoc.
 *
 * CANH BAO: file SQL co "DROP DATABASE IF EXISTS gs_restaurant" -> ghi de toan
 * bo du lieu gs_restaurant tren host. Chi chay khi muon dua du lieu tu may len.
 *
 * Tach cau lenh: mysqldump viet moi cau lenh ket thuc bang ';' o CUOI dong, va
 * xuong dong ben trong chuoi du lieu luon duoc ma hoa thanh \n - nen gom tung
 * dong toi khi gap dong ket thuc bang ';' la du (file khong co DELIMITER).
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const mysql = require('mysql2/promise');

const FILE_SQL = path.join(__dirname, '..', 'database', 'gs_restaurant.sql');

async function* docCauLenh(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  let dem = [];
  for await (const dong of rl) {
    if (!dem.length && (dong.startsWith('--') || !dong.trim())) continue;
    dem.push(dong);
    if (dong.trimEnd().endsWith(';')) { yield dem.join('\n'); dem = []; }
  }
  if (dem.length && dem.join('').trim()) yield dem.join('\n');
}

(async () => {
  const thamSo = process.argv[2];
  if (!fs.existsSync(FILE_SQL)) { console.error('Khong thay file:', FILE_SQL); process.exit(1); }
  const mb = (fs.statSync(FILE_SQL).size / 1048576).toFixed(1);

  if (thamSo === '--thu') {
    let n = 0, ins = 0;
    for await (const c of docCauLenh(FILE_SQL)) { n++; if (/^INSERT/i.test(c)) ins++; }
    console.log(`File ${mb} MB: ${n} cau lenh (${ins} INSERT). Chua ket noi gi.`);
    return;
  }
  if (!/^mysql:\/\//.test(thamSo || '')) {
    console.error('Dung: node scripts/nhapDuLieuLenHost.js "mysql://root:MATKHAU@HOST:PORT/railway"');
    console.error('Lay chuoi nay o Railway: o MySQL -> Variables -> MYSQL_PUBLIC_URL');
    process.exit(1);
  }

  const u = new URL(thamSo);
  const conn = await mysql.createConnection({
    host: u.hostname, port: Number(u.port) || 3306,
    user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    charset: 'utf8mb4', connectTimeout: 30000,
  });
  console.log(`Da ket noi ${u.hostname}:${u.port}. Dang nhap ${mb} MB du lieu...`);
  await conn.query("SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'");

  const batDau = Date.now();
  let n = 0;
  for await (const c of docCauLenh(FILE_SQL)) {
    try {
      await conn.query(c);
    } catch (e) {
      console.error(`\nLoi o cau lenh thu ${n + 1}: ${e.message}\n  ${c.slice(0, 200)}...`);
      await conn.end();
      process.exit(1);
    }
    n++;
    if (n % 50 === 0) process.stdout.write(`\r  da chay ${n} cau lenh (${Math.round((Date.now() - batDau) / 1000)} giay)`);
  }
  const [[bang]] = await conn.query(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'gs_restaurant'");
  await conn.end();
  console.log(`\nXong: ${n} cau lenh trong ${Math.round((Date.now() - batDau) / 1000)} giay. Database gs_restaurant co ${bang.n} bang.`);
})().catch((e) => { console.error('\nLoi:', e.message); process.exit(1); });
