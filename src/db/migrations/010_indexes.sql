-- Hot path for matching queries.
create index idx_donor_profiles_blood_group_available
    on donor_profiles (blood_group, is_available);

-- Open-requests dashboard.
create index idx_blood_requests_status_urgency
    on blood_requests (status, urgency);

create index idx_request_matches_request_id
    on request_matches (request_id);

create index idx_request_matches_donor_user_id
    on request_matches (donor_user_id);

create index idx_notifications_user_status
    on notifications (user_id, status);

-- CLAUDE.md Section 5 suggests a partial index on donor_profiles where
-- is_available = true "if the donor pool grows large" — deliberately not
-- added yet since that condition doesn't hold for an FYP-scale dataset.
