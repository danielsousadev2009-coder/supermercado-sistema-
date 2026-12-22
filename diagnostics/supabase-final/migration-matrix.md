# Matriz das migrations locais

A CLI Supabase 3.7.0 autenticada confirmou que as 32 versões estão sem registro
no histórico remoto. Isso não prova que os efeitos físicos de cada migration
estejam ausentes; a comparação completa do catálogo ainda não foi possível.
Nas linhas marcadas **Não verificável**, o status se refere aos efeitos físicos
remotos, não ao histórico, que está ausente para todas as versões locais.

| Migration | Efeitos remotos | Evidência local | Ação necessária |
|---|---|---|---|
| 202612170001_initial.sql | Não verificável | Schema inicial de lojas, usuários, produtos, vendas e operações | Conferir catálogo e data de aplicação no ambiente autorizado |
| 202612170002_auth_bootstrap.sql | Não verificável | Bootstrap de membership/autenticação | Conferir roles, usuários e policies |
| 202612170003_product_operations.sql | Não verificável | Operações de produtos/estoque | Conferir RPCs, grants e triggers |
| 202612170004_sales.sql | Não verificável | Estrutura e RPCs de vendas | Conferir constraints de venda e estoque |
| 202612180005_companies_fiscal.sql | Não verificável | Cadastro fiscal e RPC com segredo histórico | Conferir dados de empresa e Vault |
| 202612180006_existing_company_completion.sql | Não verificável | Complemento do cadastro da empresa | Conferir colunas e constraints |
| 202612180007_nfce_homologation.sql | Não verificável | Homologação NFC-e e parâmetros CSC | Conferir bloqueios de produção e Vault CSC |
| 202612180008_fiscal_provider_status.sql | Não verificável | Status/provider fiscal | Conferir tabelas e RPCs |
| 202612180009_scope_products_to_current_store.sql | Não verificável | Isolamento de produtos por loja | Conferir RLS e membership |
| 202612180010_update_fiscal_vault_secrets.sql | Não verificável | Atualiza RPCs fiscais para Vault | Conferir segredos antigos e referências |
| 202612180011_fiscal_certificate_update_policy.sql | Não verificável | Política relacionada ao certificado | Conferir policy de atualização |
| 202612180016_incoming_nfe_distribution.sql | Não verificável | Distribuição DFe recebida | Conferir RLS, índices e grants |
| 202612180017_default_product_catalog.sql | Não verificável | Catálogo padrão de produtos | Conferir dados e side effects |
| 202612180018_security_hardening.sql | Não verificável | Endurecimento RLS/grants | Conferir políticas cruzadas entre lojas |
| 202612180019_import_history_hardening.sql | Não verificável | Histórico e hardening de importação | Conferir tabelas e constraints |
| 202612180020_purchases_and_payables.sql | Não verificável | Compras e contas a pagar | Conferir constraints e RPCs financeiras |
| 202612180021_store_credit_receivables.sql | Não verificável | Crédito fiado e contas a receber | Conferir índices, RPCs e RLS |
| 202612180022_nfe_connection_setup.sql | Não verificável | Configuração inicial da conexão NF-e | Conferir bloqueio de produção |
| 202612180023_nfe_connection_profile.sql | Não verificável | RPC legacy com parâmetro opcional de senha A1 | Auditoria/remediação 007 antes de uso |
| 202612180024_nfe_sales_tax_and_documents.sql | Não verificável | Perfis tributários e documentos fiscais | Conferir foreign keys e RLS |
| 202612190025_nfe_authorization_security.sql | Não verificável | Segurança de autorização fiscal | Conferir Edge/RPC e constraints |
| 202612190026_nfe_homologation_emission_gate.sql | Não verificável | Trigger que bloqueia produção em inserção de NF-e | Executar verificador após acesso ao catalogo |
| 202612190027_nfe_sales_profile_review.sql | Não verificável | Confirmação fiscal dos perfis de produtos | Conferir coluna tax_confirmed_by/at |
| 202612200001_nfe_sales_profile_history.sql | Não verificável | Histórico append-only dos perfis NF-e | Conferir tabela, policies e grants |
| 202612200002_cash_register_sessions.sql | Não verificável | Sessões e movimentos de caixa | Conferir PGRST205 no catalogo e cache |
| 202612200003_sales_idempotency.sql | Não verificável | Idempotência e recuperação de venda | Conferir PGRST205 no catalogo e cache |
| 202612200004_nfe_reservation_guard.sql | Não verificável | Arquivo local corrigido antes da publicação; usuário executou a versão anterior cujo conteúdo duplicava 003, então o guard remoto não está comprovado | Conferir a definição remota da RPC e aplicar o arquivo corrigido se o guard estiver ausente |
| 202612200005_nfe_protocol_format_guard.sql | Não verificável | Constraint NOT VALID de protocolo 15 dígitos | Validar registro histórico e aplicar smoke test |
| 202612200006_nfe_homologation_activation.sql | Não verificável | Ativação apenas de homologação e auditoria | Executar verificador completo; não libera produção |
| 202612200007_a1_local_only_rpc.sql | Não comparados; sem registro no histórico | Move funções antigas para schema privado e cria wrappers sem senha | Conferir definições/grants após backup |
| 202612200008_role_discount_limits.sql | Não comparados; sem registro no histórico | Limites de desconto por função/loja | Confirmar tabela, policies, grants e trigger |
| 202612210001_nfce_production_readiness.sql | Parcialmente divergentes; sem registro no histórico | Readiness NFC-e, reserva e gate de produção | Colunas NFC-e ausentes na API; reconciliar catálogo e testar em staging |
