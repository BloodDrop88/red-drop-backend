-- Fix: cancelling a request that was still in review (pending -> cancelled) broke the rule that every request except a
-- pending or rejected one has a deadline, so Cancel answered 500. A request cancelled before it was verified never
-- got a deadline, which is correct; reached_stage = 'pending' marks it (closeRequest sets it from the old status).
ALTER TABLE core.blood_requests DROP CONSTRAINT blood_requests_check;
ALTER TABLE core.blood_requests ADD CONSTRAINT blood_requests_check CHECK (
    status IN ('pending', 'rejected')
    OR expires_at IS NOT NULL
    OR (status = 'cancelled' AND reached_stage = 'pending')
);
