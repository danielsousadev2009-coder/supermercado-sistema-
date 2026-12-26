// PostgREST devolve no máximo 1.000 linhas por consulta: sem paginar,
// listas grandes truncavam em silêncio (varredura 26/12/2026, bug 2 —
// vínculos fornecedor/produto, fornecedores e itens das notas DF-e).
// Quem chama deve ordenar com desempate estável (ex.: .order('id')).

export async function fetchAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{
    data: T[] | null
    error: { message: string } | null
  }>,
  pageSize = 1000,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const all: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1)
    if (error) return { data: all, error }
    all.push(...(data || []))
    if (!data || data.length < pageSize) return { data: all, error: null }
  }
}
