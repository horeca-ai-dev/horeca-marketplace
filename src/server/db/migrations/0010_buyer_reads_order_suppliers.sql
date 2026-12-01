-- D10-B1b (issue #155) — a buyer may read the company profile of every supplier it has a sub-order with.
--
-- Why: the buyer's order pages show each sub-order's supplier by its current legal name (`org_profiles`). Without
-- this, org_profiles_read (0005) shows a buyer only APPROVED suppliers, and 0009 adds those it has a contract with —
-- so a card-paid order from a supplier that was suspended later (no contract needed for card payments) would lose
-- its supplier's name. Rejected: a supplier-name snapshot column on sub_orders (an ERD change after G1, ADR needed,
-- for one field the profile already holds).
--
-- The policy only ADDS visibility (policies are OR-ed), only for a BUYER actor, only towards suppliers of its own
-- sub-orders. The subquery reads sub_orders through its own read policy (own buyer_org_id), whose condition does not
-- read org_profiles, so the policies do not recurse. The supplier side needs nothing: a sub-order carries a copy of
-- the buyer (`buyer_snapshot`).
--
-- Read only: the UPDATE policy and the guard trigger of org_profiles are untouched. Code that must show approved
-- suppliers only says so in its query (status = 'approved'), as search-products.ts does.
CREATE POLICY org_profiles_read_order_supplier ON org_profiles FOR SELECT TO horeca_app USING (
  app.is_buyer() AND type = 'supplier'
  AND EXISTS (SELECT 1 FROM sub_orders s
              WHERE s.buyer_org_id = app.org_id() AND s.supplier_org_id = org_profiles.organization_id));
