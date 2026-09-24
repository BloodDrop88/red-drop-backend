const { pool } = require('../config/db');
const { fail } = require('../utils/apiResponse');

// Site-level role check (admin vs user). See CLAUDE.md Section 4.
function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      return fail(res, 403, `Requires role: ${role}`);
    }
    return next();
  };
}

// Donor capability = presence of a donor_profiles row, not a role field.
async function requireDonorProfile(req, res, next) {
  try {
    const { rows } = await pool.query('select id from donor_profiles where user_id = $1', [
      req.user.id,
    ]);
    if (rows.length === 0) {
      return fail(res, 403, 'Requires an existing donor profile');
    }
    req.donorProfileId = rows[0].id;
    return next();
  } catch (err) {
    return next(err);
  }
}

// Org staff/admin capability = presence of an organization_memberships row.
function requireOrgMembership(orgIdParam = 'id', roles = ['org_admin', 'staff']) {
  return async (req, res, next) => {
    try {
      const organizationId = req.params[orgIdParam];
      const { rows } = await pool.query(
        `select role from organization_memberships
         where organization_id = $1 and user_id = $2`,
        [organizationId, req.user.id],
      );
      if (rows.length === 0 || !roles.includes(rows[0].role)) {
        return fail(res, 403, 'Requires organization membership');
      }
      req.orgMembershipRole = rows[0].role;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { requireRole, requireDonorProfile, requireOrgMembership };
