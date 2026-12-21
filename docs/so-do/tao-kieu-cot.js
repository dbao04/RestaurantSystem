/**
 * Sinh kieu-cot.json: kieu du lieu va NULL / NOT NULL cua tung cot, lay tu
 * lenh CREATE TABLE trong ban sao CSDL `database/gs_restaurant.sql`.
 *
 * erd.js doc tep nay de ghi kieu du lieu canh ten cot theo kieu Visual
 * Paradigm. Chay lai sau khi doi cau truc bang:
 *   node docs/so-do/tao-kieu-cot.js
 */
const fs = require('fs');
const path = require('path');

const nguon = path.join(__dirname, '..', '..', 'database', 'gs_restaurant.sql');
const ra = path.join(__dirname, 'kieu-cot.json');

// Chi giu bang co ve trong erd.js de tep ket qua gon.
const canDung = new Set(
  [...fs.readFileSync(path.join(__dirname, 'erd.js'), 'utf8')
    .matchAll(/hopBang\([^,]+,[^,]+,\s*'([a-z_]+)'/g)].map((m) => m[1])
);

const sql = fs.readFileSync(nguon, 'utf8').replace(/\r\n/g, '\n');
const kq = {};
for (const m of sql.matchAll(/CREATE TABLE `([^`]+)` \(([\s\S]*?)\n\)/g)) {
  const bang = m[1];
  if (!canDung.has(bang)) continue;
  const cot = {};
  const pk = /PRIMARY KEY \(([^)]*)\)/.exec(m[2]);
  const khoaChinh = pk ? [...pk[1].matchAll(/`([^`]+)`/g)].map((x) => x[1]) : [];
  const fk = [...m[2].matchAll(/FOREIGN KEY \(`([^`]+)`\) REFERENCES `([^`]+)` \(`([^`]+)`\)/g)]
    .map((x) => ({ cot: x[1], bang: x[2], toi: x[3] }));
  for (const dong of m[2].split('\n')) {
    const c = /^\s*`([^`]+)`\s+([a-z]+(?:\([^)]*\))?(?:\s+unsigned)?)(.*)$/i.exec(dong);
    if (!c) continue;
    cot[c[1]] = {
      kieu: c[2].replace(/\s+unsigned/i, ' unsigned').toLowerCase(),
      null: !/NOT NULL/i.test(c[3]),
      ...(khoaChinh.includes(c[1]) ? { pk: true } : {}),
      ...(fk.find((f) => f.cot === c[1]) ? { fk: fk.find((f) => f.cot === c[1]).bang } : {}),
    };
  }
  kq[bang] = cot;
}
const thieu = [...canDung].filter((b) => !kq[b]);
fs.writeFileSync(ra, JSON.stringify(kq, null, 1) + '\n');
console.log('Da ghi', Object.keys(kq).length, 'bang vao', path.basename(ra));
if (thieu.length) console.log('Khong thay CREATE TABLE cho:', thieu.join(', '));
