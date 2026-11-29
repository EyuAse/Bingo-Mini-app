-- ============================================================================
-- Affiliate Rule Simplification Migration (Staging Only, Non-Destructive)
-- Switches to unified 15% Lifetime Deposit Commission on every approved deposit,
-- deactivates unused rules (registration, first_deposit, target, monthly, loyalty),
-- and disables self-registration invite links.
-- ============================================================================

UPDATE affiliate_commission_rules
SET display_name = 'Lifetime Deposit Commission',
    description = '15% lifetime commission on every approved deposit made by referred players',
    calc_mode = 'percent',
    rate_or_amount = 15.00,
    min_qualifying_deposit = 0.00,
    min_monthly_players = 0,
    auto_approve = TRUE,
    is_active = TRUE,
    version = version + 1,
    updated_at = NOW()
WHERE commission_type = 'regular_deposit';

UPDATE affiliate_commission_rules
SET is_active = FALSE,
    updated_at = NOW()
WHERE commission_type IN ('registration', 'first_deposit', 'target', 'monthly', 'loyalty');

UPDATE affiliate_registration_links
SET is_active = FALSE
WHERE is_active = TRUE;
