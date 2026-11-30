import { pool } from '../db/pool.js';
import HttpError from '../utils/httpError.js';

const OPEN_TODAY = `
  SELECT a.attendance_id FROM attendance a
  WHERE a.member_id = $1 AND a.date = CURRENT_DATE AND a.check_out IS NULL
  ORDER BY a.attendance_id DESC LIMIT 1`;

async function resolveMember({ memberId, cardUid }) {
  if (cardUid) {
    const { rows } = await pool.query(
      `SELECT member_id, full_name, is_active FROM members WHERE rfid_card_uid = $1`,
      [cardUid]
    );
    if (rows.length === 0) throw new HttpError(404, 'Unknown RFID card');
    return rows[0];
  }
  const { rows } = await pool.query(
    `SELECT member_id, full_name, is_active FROM members WHERE member_id = $1`,
    [memberId]
  );
  if (rows.length === 0) throw new HttpError(404, 'Member not found');
  return rows[0];
}

export async function scanMember({ memberId, cardUid }) {
  const member = await resolveMember({ memberId, cardUid });
  if (!member.is_active) throw new HttpError(409, 'Membership is deactivated');

  const open = await pool.query(OPEN_TODAY, [member.member_id]);
  if (open.rows.length > 0) {
    const { rows } = await pool.query(
      `UPDATE attendance SET check_out = CURRENT_TIMESTAMP::time
       WHERE attendance_id = $1 RETURNING attendance_id, member_id, date::text AS date,
             check_in, check_out, source`,
      [open.rows[0].attendance_id]
    );
    return { action: 'check_out', member_name: member.full_name, attendance: rows[0] };
  }

  const { rows } = await pool.query(
    `INSERT INTO attendance (member_id, date, check_in, source)
     VALUES ($1, CURRENT_DATE, CURRENT_TIMESTAMP::time, $2)
     RETURNING attendance_id, member_id, date::text AS date, check_in, check_out, source`,
    [member.member_id, cardUid ? 'rfid' : 'manual']
  );
  return { action: 'check_in', member_name: member.full_name, attendance: rows[0] };
}

export async function listAttendance({ date, memberId, page = 1, limit = 50 }) {
  const conditions = ['1=1'];
  const params = [];

  if (date) {
    params.push(date);
    conditions.push(`a.date = $${params.length}`);
  }
  if (memberId) {
    params.push(memberId);
    conditions.push(`a.member_id = $${params.length}`);
  }
  const where = conditions.join(' AND ');

  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT a.attendance_id, a.member_id, a.date::text AS date, a.check_in, a.check_out, a.source,
              trim(m.full_name) AS member_name
       FROM attendance a JOIN members m ON m.member_id = a.member_id
       WHERE ${where}
       ORDER BY a.date DESC, a.attendance_id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    ),
    pool.query(`SELECT COUNT(*)::int AS total FROM attendance a WHERE ${where}`, params),
  ]);

  return { attendance: dataRes.rows, total: countRes.rows[0].total, page, limit };
}
