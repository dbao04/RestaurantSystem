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

module.exports = pool;

