const mysql = require('mysql2/promise');
require('dotenv').config({ override: true });

// Gio Viet Nam cho ca tien trinh Node (cac script chay rieng cung qua day).
process.env.TZ = process.env.TZ || 'Asia/Ho_Chi_Minh';
// Mui gio cho phien MySQL: NOW()/CURDATE() tren host UTC (Railway) se lech 7 tieng.
const DB_TIME_ZONE = process.env.DB_TIME_ZONE || '+07:00';

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: 'utf8',
  typeCast: function (field, next) {
    // Tự động convert Buffer -> string cho tất cả các trường TEXT/VARCHAR
    if (field.type === 'VAR_STRING' || field.type === 'STRING' || field.type === 'BLOB') {
      const val = field.buffer();
      return val !== null ? val.toString('utf8') : null;
    }
    return next();
  }
});

pool.pool.on('connection', (conn) => {
  conn.query(`SET time_zone = '${DB_TIME_ZONE.replace(/'/g, '')}'`, (err) => {
    if (err) console.error('[DB] Khong dat duoc time_zone:', err.message);
  });
});

/*
  CHE DO SQL GIONG MARIADB. Ma nguon viet va chay tren MariaDB 10.4 (sql_mode khong
  co ONLY_FULL_GROUP_BY / STRICT). MySQL 8+ (Railway) mac dinh bat ca hai -> cac
  truy van GROUP BY lay cot khong gom nhom va lenh INSERT thieu cot se LOI tren host
  du chay tot tren may. Dat lai che do cho moi ket noi de hai noi chay nhu nhau.
*/
const SQL_MODE = "SET SESSION sql_mode = 'IGNORE_SPACE,NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION'";
pool.on('connection', (c) => { c.query(SQL_MODE, () => {}); });
pool.SQL_MODE = SQL_MODE;

module.exports = pool;

