import { query } from '../config/db.js';

export async function findDonorProfile(userId) {
    const { rows } = await query('SELECT * FROM core.donor_profiles WHERE user_id = $1', [userId]);
    return rows[0] ?? null;
}

// PUT semantics: every field is replaced, and a field that was left out becomes null.
export async function upsertDonorProfile(userId, { bloodType, age, weightKg, lat, lng, locationLabel }) {
    const { rows } = await query(
        `INSERT INTO core.donor_profiles (user_id, blood_type, age, weight_kg, lat, lng, location_label)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id) DO UPDATE SET
             blood_type = EXCLUDED.blood_type,
             age = EXCLUDED.age,
             weight_kg = EXCLUDED.weight_kg,
             lat = EXCLUDED.lat,
             lng = EXCLUDED.lng,
             location_label = EXCLUDED.location_label,
             updated_at = now()
         RETURNING *`,
        [userId, bloodType, age ?? null, weightKg ?? null, lat ?? null, lng ?? null, locationLabel ?? null],
    );
    return rows[0];
}

export async function setAvailable(userId, available) {
    const { rows } = await query(
        'UPDATE core.donor_profiles SET available = $2, updated_at = now() WHERE user_id = $1 RETURNING *',
        [userId, available],
    );
    return rows[0] ?? null;
}