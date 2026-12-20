\set ON_ERROR_STOP off
\echo '=== AUDITORIA AGREGADA DE SENHAS A1 ==='
\i supabase/verification/audit_legacy_a1_vault.sql
\i supabase/verification/verify_nfe_local_certificate_only.sql
