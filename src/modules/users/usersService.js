const { pool } = require('../../config/db');

const USER_COLUMNS =
  'id, email, phone, full_name, gender, date_of_birth, role, is_active, created_at, updated_at';

async function getById(userId) {
  const { rows } = await pool.query(`select ${USER_COLUMNS} from users where id = $1`, [userId]);
  return rows[0] || null;
}

// API body uses camelCase; DB columns are snake_case — map explicitly rather
// than trusting arbitrary client keys into a dynamic SET clause.
const FIELD_MAP = {
  fullName: 'full_name',
  phone: 'phone',
  gender: 'gender',
  dateOfBirth: 'date_of_birth',
};

async function updateById(userId, updates) {
  const entries = Object.entries(updates).filter(([key]) => FIELD_MAP[key] !== undefined);
  if (entries.length === 0) return getById(userId);

  const setClause = entries.map(([key], i) => `${FIELD_MAP[key]} = $${i + 2}`).join(', ');
  const values = entries.map(([, value]) => value);

  const { rows } = await pool.query(
    `update users set ${setClause}, updated_at = now()
     where id = $1
     returning ${USER_COLUMNS}`,
    [userId, ...values],
  );
  return rows[0];
}

module.exports = { getById, updateById };
