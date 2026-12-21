# Fase 7 — Relatório de Versão Candidata

Data: 21/12/2026

## Estado

**BLOQUEADO:** não há aprovação segura para uma versão candidata de implantação.

Esta fase não gerou outro instalador. Não foi instalado/testado no Windows,
não há evidência de assinatura Authenticode e não há autorização fiscal.
O projeto atual foi declarado autorizado pelo usuário, mas a validação
administrativa/catálogo remoto ainda não foi executada nesta sessão.

## Pré-condições não atendidas

1. Projeto Supabase correto confirmado pela empresa. [Declarado autorizado pelo usuário; confirmação administrativa remota ainda não executada nesta sessão.]
2. Catálogo/histórico remoto conferido.
3. PGRST205 resolvido e validado.
4. RLS/grants/RPC remotas comprovadas.
5. PDV/caixa/pagamentos/idempotência validados ponta a ponta.
6. Estoque/financeiro conciliados.
7. A1 real testado no Windows.
8. Homologação fiscal real validada.
9. Credenciamento/dados fiscais externos confirmados.
10. Impressora/periféricos validados.
11. Instalador atualizado instalado/testado no Windows.

## Estado técnico local atual

- 56 testes locais aprovados.
- Build web aprovado.
- `npm audit --omit=dev`: zero vulnerabilidades.
- `git diff --check`: aprovado.
- Script read-only único preparado para o SQL Editor.
- Nenhuma migration/dado remoto aplicado nesta sessão.

## Artefatos existentes

- [Instalador 1.0.4]
  `apps/desktop/dist/SuperMarket-1.0.4-Setup.exe`
- SHA-256:
  `945f93eba7c3bc24a251f337f64596b59725f072be799588e79e1a4850d8dfd0`
- Compilação Linux/documentada, não validada no Windows.
- Assinatura Authenticode não comprovada.

## Não declarar

- Supabase pronto;
- PGRST205 resolvido remoto;
- PDV pronto;
- NF-e homologada/autorizada;
- produção liberada;
- instalação Windows validada;
- instalação candidata aprovada.

## Próximas ações

1. Responsável Supabase fornece leitura mínima/catálogo autorizado.
2. Banco isolado é criado/preparado com dados sintéticos.
3. Migrations pendentes são identificadas e testadas, sem aplicar no real.
4. Fases 2–6 são validadas com evidência.
5. Após aprovação, candidato atualizado é compilado.
6. Candidato é instalado/testado em Windows real.
7. Hash/versão/commit são registrados.
8. Checklist externo é concluído.

## Status

**BLOQUEADO:** pendências críticas externas e técnicas.
