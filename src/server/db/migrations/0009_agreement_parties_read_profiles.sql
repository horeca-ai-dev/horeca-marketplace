-- D8-B4 (issue #129) — the two parties of a contract may read each other's company profile.
--
-- Why: org_profiles_read (0005) shows an organization its own row, the platform everything, and APPROVED suppliers
-- to anyone logged in. A supplier therefore could not read the profile of a buyer that asked it for a contract — its
-- inbox (D9-A3) would list requests without the buyer's name — and a buyer would lose the name of a supplier that
-- was suspended after the contract was made. `organization.name` (Better Auth) is no substitute: it is set once at
-- creation and does not follow a change of the legal name.
--
-- The policy only ADDS visibility (policies are OR-ed), only for the actor's own organization, and only towards an
-- organization it has a contract row with — in any status, so a rejected or ended contract keeps its names.
-- The subquery reads supplier_agreements through its own read policy (own buyer_org_id / supplier_org_id), whose
-- condition does not read org_profiles, so the policies do not recurse.
--
-- Read only: the UPDATE policy and the guard trigger of org_profiles are untouched. Code that must show approved
-- suppliers only says so in its query (status = 'approved'), as search-products.ts does.
CREATE POLICY org_profiles_read_agreement_party ON org_profiles FOR SELECT TO horeca_app USING (
  (app.is_supplier() AND type = 'buyer'
   AND EXISTS (SELECT 1 FROM supplier_agreements a
               WHERE a.supplier_org_id = app.org_id() AND a.buyer_org_id = org_profiles.organization_id))
  OR (app.is_buyer() AND type = 'supplier'
      AND EXISTS (SELECT 1 FROM supplier_agreements a
                  WHERE a.buyer_org_id = app.org_id() AND a.supplier_org_id = org_profiles.organization_id)));
