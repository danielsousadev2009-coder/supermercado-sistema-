\echo '=== SOBRECARREGAS PUBLICAS COM ARGUMENTOS DE SENHA ==='
select n.nspname as schema_name,
       p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'zenira_private')
  and p.proname in (
    'save_fiscal_configuration',
    'save_nfce_configuration',
    'save_nfe_connection_profile'
  )
  and (
    pg_get_function_identity_arguments(p.oid) ilike '%certificate_password%'
    or pg_get_functiondef(p.oid) ilike '%certificate_password%'
    or pg_get_functiondef(p.oid) ilike '%vault.create_secret%'
    or pg_get_functiondef(p.oid) ilike '%vault.update_secret%'
  )
order by n.nspname, p.proname;

\echo '=== ASSINATURAS PUBLICAS SEGURAS ==='
select n.nspname as schema_name,
       p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'save_fiscal_configuration',
    'save_nfce_configuration',
    'save_nfe_connection_profile'
  )
order by p.proname, pg_get_function_identity_arguments(p.oid);
