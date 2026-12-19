import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  BarChart3, Bell, ChevronDown, CircleCheck, CloudUpload, Download,
  Edit3, Filter, Home, Package, Printer, Scale, Search, Settings,
  ShoppingCart, Trash2, TrendingUp, Warehouse, Plus, ScanLine,
  X, Users, CreditCard, Monitor, ChevronRight, Building2, Receipt, Wallet,
} from 'lucide-react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import { readSheet } from 'read-excel-file/browser'
import writeXlsxFile from 'write-excel-file/browser'
import Papa from 'papaparse'
import './App.css'

type Page = 'Dashboard' | 'Produtos' | 'Fornecedores' | 'Compras' | 'Estoque' | 'Vendas' | 'Financeiro' | 'Relatórios' | 'Equipamentos' | 'Configurações' | 'Integração Fiscal' | 'Ajuda'

declare global {
  interface Window {
    supermarketBridgeToken?: string
  }
}

function bridgeFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  if (window.supermarketBridgeToken) {
    headers.set('X-Supermarket-Bridge-Token', window.supermarketBridgeToken)
  }
  return fetch(`http://127.0.0.1:8847${path}`, { ...init, headers })
}

const navItems: { label: Page; icon: typeof Home }[] = [
  { label: 'Dashboard', icon: Home },
  { label: 'Produtos', icon: Package },
  { label: 'Fornecedores', icon: Building2 },
  { label: 'Compras', icon: Receipt },
  { label: 'Estoque', icon: Warehouse },
  { label: 'Vendas', icon: CreditCard },
  { label: 'Financeiro', icon: Wallet },
  { label: 'Relatórios', icon: BarChart3 },
  { label: 'Equipamentos', icon: Printer },
  { label: 'Configurações', icon: Settings },
  { label: 'Integração Fiscal', icon: CreditCard },
  { label: 'Ajuda', icon: Users },
]


type Product = {
  id: string
  name: string
  description: string | null
  barcode: string | null
  image_url: string | null
  unit: string
  cost_price: number
  sale_price: number
  stock: number
  minimum_stock: number
  is_weighed: boolean
  status: 'active' | 'inactive'
  category_id: string | null
  brand_id: string | null
  categories?: { name: string } | null
  brands?: { name: string } | null
  product_fiscal?: { ncm:string|null;cest:string|null;cfop:string|null;origin:string|null;tax_status:string|null;tax_rate:number|null } | null
}

function ProductThumbnail({ imageUrl, isWeighed = false }: { imageUrl: string | null; isWeighed?: boolean }) {
  const [imageFailed, setImageFailed] = useState(false)
  return (
    <span className="product-thumbnail" aria-hidden="true">
      {imageUrl && !imageFailed
        ? <img src={imageUrl} alt="" loading="lazy" onError={() => setImageFailed(true)} />
        : isWeighed ? '⚖️' : <Package size={18} />}
    </span>
  )
}

function Logo() {
  return (
    <div className="logo">
      <div className="logo-mark"><ShoppingCart size={20} strokeWidth={2.4} /></div>
      <div><strong>SuperMarket</strong><span>Sistema de Gestão</span></div>
    </div>
  )
}

function Sidebar({ page, setPage, user }: { page: Page; setPage: (page: Page) => void; user: User }) {
  async function signOut() {
    if (!supabase) return
    await supabase.auth.signOut()
  }
  return (
    <aside className="sidebar">
      <Logo />
      <nav>
        {navItems.map(({ label, icon: Icon }) => (
          <button key={label} className={page === label ? 'active' : ''} onClick={() => setPage(label)}>
            <Icon size={15} /> <span>{label}</span>
          </button>
        ))}
      </nav>
      <button className="profile" type="button" onClick={() => void signOut()} title="Sair do sistema">
        <div className="avatar">{(user.email || 'U').slice(0, 2).toUpperCase()}</div>
        <div><strong>{user.email}</strong><span>Administrador</span></div>
        <ChevronDown size={14} />
      </button>
    </aside>
  )
}

function Dashboard() {
  const [activeCount, setActiveCount] = useState<number | null>(null)
  const [lowCount, setLowCount] = useState<number | null>(null)
  const [salesTotal, setSalesTotal] = useState<number | null>(null)
  const [ticket, setTicket] = useState<number | null>(null)
  const [recentSales, setRecentSales] = useState<Array<{ number: string; total: number }>>([])
  useEffect(() => {
    if (!supabase) return
    void supabase.from('products').select('id', { count: 'exact', head: true }).eq('status', 'active').then(({ count }) => setActiveCount(count))
    void supabase.from('products').select('stock,minimum_stock').eq('status', 'active').then(({ data }) => {
      setLowCount((data || []).filter(row => Number(row.stock) <= Number(row.minimum_stock)).length)
    })
    void supabase.from('sales').select('total').eq('status', 'completed').then(({ data }) => {
      const rows = data || []
      const total = rows.reduce((sum, row) => sum + Number(row.total), 0)
      setSalesTotal(total)
      setTicket(rows.length ? total / rows.length : 0)
    })
    void supabase.from('sales').select('number,total').eq('status', 'completed').order('created_at', { ascending: false }).limit(5).then(({ data }) => setRecentSales((data || []) as Array<{number:string;total:number}>))
  }, [])
  const cards = [
    { title: 'Vendas Totais', value: salesTotal === null ? 'Carregando...' : salesTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), change: 'Vendas concluídas', icon: TrendingUp, tone: 'green' },
    { title: 'Produtos Ativos', value: activeCount === null ? 'Carregando...' : String(activeCount), change: 'Catálogo', icon: Package, tone: 'blue' },
    { title: 'Estoque Baixo', value: lowCount === null ? 'Carregando...' : String(lowCount), change: 'Estoque crítico', icon: Package, tone: 'orange' },
    { title: 'Ticket Médio', value: ticket === null ? 'Carregando...' : ticket.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), change: 'Por venda', icon: Users, tone: 'purple' },
  ]
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><BarChart3 size={21} /></span><div><h1>Dashboard</h1><p>Visão geral da sua loja</p></div></div><button className="period">▣&nbsp; Últimos 30 dias <ChevronDown size={13} /></button></div>
      <div className="metric-grid">{cards.map(({ title, value, change, icon: Icon, tone }) => <div className="metric-card" key={title}><div><span>{title}</span><strong>{value}</strong><small className={tone === 'orange' ? 'down' : 'up'}>{change.startsWith('-') ? '↓' : '↑'} {change}</small></div><div className={`metric-icon ${tone}`}><Icon size={22} /></div></div>)}</div>
      <div className="dashboard-grid">
        <section className="panel chart-panel"><div className="panel-head"><h2>Vendas dos Últimos 7 Dias</h2><span>{salesTotal === null ? 'Carregando' : salesTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span></div><div className="chart empty-chart">{recentSales.length ? <><CreditCard size={38}/><strong>{recentSales.length} venda(s) recente(s)</strong><small>Valores atualizados pelo PDV.</small></> : <><BarChart3 size={38}/><strong>Nenhuma venda registrada</strong><small>O gráfico será preenchido pelo módulo de PDV.</small></>}</div></section>
        <section className="panel best-panel"><div className="panel-head"><h2>Vendas Recentes</h2><span>Ver vendas</span></div>{recentSales.length ? <div className="best-list">{recentSales.map((sale, index) => <div key={sale.number}><b>{index + 1}</b><span className="product-thumb">🧾</span><strong>{sale.number}</strong><em>{Number(sale.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</em></div>)}</div> : <div className="table-empty">Nenhuma venda encontrada.</div>}</section>
        <section className="panel status-panel"><h2>Status da Loja</h2><div className="status-main"><span><CircleCheck size={42} /></span><strong>Sistema operacional</strong><small>Supabase conectado.<br/>Equipamentos aguardando teste.</small></div><div className="status-update"><span><Settings size={17}/></span><div><strong>Configuração</strong><small>Usuário autenticado</small></div></div></section>
      </div>
    </>
  )
}

function ProductModal({ product, close, onSaved }: { product: Product | null; close: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: product?.name || '',
    description: product?.description || '',
    barcode: product?.barcode || '',
    category: product?.categories?.name || '',
    brand: product?.brands?.name || '',
    unit: product?.unit || 'UN',
    cost_price: String(product?.cost_price ?? 0),
    sale_price: String(product?.sale_price ?? 0),
    stock: String(product?.stock ?? 0),
    minimum_stock: String(product?.minimum_stock ?? 0),
    is_weighed: product?.is_weighed || false,
    status: product?.status || 'active',
    ncm: onlyDigits(product?.product_fiscal?.ncm || ''),
    cest: onlyDigits(product?.product_fiscal?.cest || ''),
    cfop: onlyDigits(product?.product_fiscal?.cfop || ''),
    origin: product?.product_fiscal?.origin || '',
    tax_status: product?.product_fiscal?.tax_status || '',
    tax_rate: product?.product_fiscal?.tax_rate == null ? '' : String(product.product_fiscal.tax_rate),
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [savedProductId, setSavedProductId] = useState<string | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setError('')
    try {
      if (form.ncm && !/^\d{8}$/.test(form.ncm)) throw new Error('NCM deve conter 8 dígitos.')
      if (form.cest && !/^\d{7}$/.test(form.cest)) throw new Error('CEST deve conter 7 dígitos.')
      if (form.cfop && !/^\d{4}$/.test(form.cfop)) throw new Error('CFOP deve conter 4 dígitos.')
      if (form.origin && !/^[0-8]$/.test(form.origin)) throw new Error('Selecione um código de origem válido.')
      if (form.tax_status && !/^\d{2,3}$/.test(form.tax_status)) {
        throw new Error('CST/CSOSN deve conter 2 ou 3 dígitos.')
      }
      const { data: membership, error: membershipError } = await supabase.from('store_members').select('store_id,role').limit(1).maybeSingle()
      if (membershipError) throw new Error(membershipError.message)
      if (!membership) throw new Error('Estabelecimento não encontrado.')
      if (!['owner', 'manager'].includes(membership.role)) {
        throw new Error('Somente proprietários e gerentes podem cadastrar ou alterar produtos.')
      }

      const storeId = membership.store_id
      const taxRate = form.tax_rate.trim() ? Number(form.tax_rate.replace(',', '.')) : null
      if (taxRate !== null && (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100)) {
        throw new Error('A alíquota aproximada deve estar entre 0 e 100%.')
      }
      let categoryId = product?.category_id || null
      let brandId = product?.brand_id || null
      if (form.category.trim()) {
        const { data: category, error: categoryError } = await supabase.from('categories')
          .upsert({ store_id: storeId, name: form.category.trim() }, { onConflict: 'store_id,name' })
          .select('id').single()
        if (categoryError) throw new Error(categoryError.message)
        categoryId = category.id
      }
      if (form.brand.trim()) {
        const { data: brand, error: brandError } = await supabase.from('brands')
          .upsert({ store_id: storeId, name: form.brand.trim() }, { onConflict: 'store_id,name' })
          .select('id').single()
        if (brandError) throw new Error(brandError.message)
        brandId = brand.id
      }
      const payload = {
        store_id: storeId,
        name: form.name.trim(),
        description: form.description.trim() || null,
        barcode: form.barcode.trim() || null,
        category_id: categoryId,
        brand_id: brandId,
        unit: form.is_weighed ? 'KG' : form.unit,
        cost_price: Number(form.cost_price),
        sale_price: Number(form.sale_price),
        minimum_stock: Number(form.minimum_stock),
        is_weighed: form.is_weighed,
        status: form.status,
      }
      const existingProductId = product?.id || savedProductId
      const result = existingProductId
        ? await supabase.from('products').update(payload).eq('id', existingProductId).select('id').single()
        : await supabase.from('products').insert(payload).select('id').single()
      if (result.error) throw new Error(result.error.message)

      const productId = result.data.id
      setSavedProductId(productId)
      const { error: fiscalError } = await supabase.from('product_fiscal').upsert({
        product_id: productId,
        ncm: form.ncm.trim() || null,
        cest: form.cest.trim() || null,
        cfop: form.cfop.trim() || null,
        origin: form.origin.trim() || null,
        tax_status: form.tax_status.trim() || null,
        tax_rate: taxRate,
      }, { onConflict: 'product_id' })
      if (fiscalError) {
        onSaved()
        setError(`Produto salvo, mas os dados fiscais não foram salvos: ${fiscalError.message}`)
        return
      }

      const stockValue = Number(form.stock)
      if (!product && stockValue !== 0) {
        const { error: adjustmentError } = await supabase.rpc('adjust_product_stock', {
          p_product_id: productId,
          p_quantity: stockValue,
          p_reason: 'Estoque inicial',
        })
        if (adjustmentError) {
          onSaved()
          setError(`Produto salvo, mas o estoque inicial não foi ajustado: ${adjustmentError.message}`)
          return
        }
      } else if (product) {
        const difference = stockValue - Number(product.stock)
        if (difference !== 0) {
          const { error: adjustmentError } = await supabase.rpc('adjust_product_stock', {
            p_product_id: productId,
            p_quantity: difference,
            p_reason: 'Ajuste pelo cadastro',
          })
          if (adjustmentError) {
            onSaved()
            setError(`Produto salvo, mas o estoque não foi ajustado: ${adjustmentError.message}`)
            return
          }
        }
      }
      onSaved()
      close()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Não foi possível salvar o produto.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal product-modal" onClick={event => event.stopPropagation()}>
        <button className="modal-close" onClick={close}><X size={18}/></button>
        <h2>{product ? 'Editar produto' : 'Novo produto'}</h2>
        <form onSubmit={save} className="product-form">
          <div className="form-grid">
            <label className="wide">Nome<input value={form.name} onChange={e => setForm({...form, name:e.target.value})} required /></label>
            <label>Código de barras<input value={form.barcode} onChange={e => setForm({...form, barcode:e.target.value})} /></label>
            <label>Categoria<input value={form.category} onChange={e => setForm({...form, category:e.target.value})} /></label>
            <label>Marca<input value={form.brand} onChange={e => setForm({...form, brand:e.target.value})} /></label>
            <label>Unidade<select value={form.is_weighed ? 'KG' : form.unit} disabled={form.is_weighed} onChange={e => setForm({...form, unit:e.target.value})}><option value="UN">Unidade</option><option value="KG">Quilograma</option><option value="LT">Litro</option><option value="CX">Caixa</option></select></label>
            <label>Preço de custo<input type="number" min="0" step="0.01" value={form.cost_price} onChange={e => setForm({...form, cost_price:e.target.value})} /></label>
            <label>Preço de venda<input type="number" min="0" step="0.01" value={form.sale_price} onChange={e => setForm({...form, sale_price:e.target.value})} /></label>
            <label>{product ? 'Estoque atual' : 'Estoque inicial'}<input type="number" min="0" step="0.001" value={form.stock} onChange={e => setForm({...form, stock:e.target.value})} /></label>
            <label>Estoque mínimo<input type="number" min="0" step="0.001" value={form.minimum_stock} onChange={e => setForm({...form, minimum_stock:e.target.value})} /></label>
            <label>Status<select value={form.status} onChange={e => setForm({...form, status:e.target.value as 'active'|'inactive'})}><option value="active">Ativo</option><option value="inactive">Inativo</option></select></label>
            <label className="check-label wide"><input type="checkbox" checked={form.is_weighed} onChange={e => setForm({...form, is_weighed:e.target.checked})}/> Produto vendido por peso</label>
            <label className="wide">Descrição<textarea value={form.description} onChange={e => setForm({...form, description:e.target.value})}/></label>
            <fieldset className="product-fiscal-fields wide">
              <legend>Dados fiscais do produto</legend>
              <p>Preencha uma vez no cadastro; o PDV reutiliza esses dados nas vendas. Confirme os códigos com a contabilidade. Produtos sem perfil fiscal completo não poderão ser emitidos.</p>
              <div className="form-grid">
                <label>NCM<input value={form.ncm} maxLength={8} onChange={e => setForm({...form,ncm:onlyDigits(e.target.value)})} placeholder="8 dígitos" /></label>
                <label>CEST<input value={form.cest} maxLength={7} onChange={e => setForm({...form,cest:onlyDigits(e.target.value)})} placeholder="7 dígitos, se aplicável" /></label>
                <label>CFOP<input value={form.cfop} maxLength={4} onChange={e => setForm({...form,cfop:onlyDigits(e.target.value)})} placeholder="4 dígitos" /></label>
                <label>Origem da mercadoria
                  <select value={form.origin} onChange={e => setForm({...form,origin:e.target.value})}>
                    <option value="">Selecione</option>
                    <option value="0">0 — Nacional</option>
                    <option value="1">1 — Importação direta</option>
                    <option value="2">2 — Importada, adquirida no mercado interno</option>
                    <option value="3">3 — Nacional com conteúdo importado acima de 40% até 70%</option>
                    <option value="4">4 — Nacional conforme Processo Produtivo Básico</option>
                    <option value="5">5 — Nacional com conteúdo importado até 40%</option>
                    <option value="6">6 — Importação direta sem similar nacional (lista CAMEX)</option>
                    <option value="7">7 — Importada no mercado interno sem similar nacional (lista CAMEX)</option>
                    <option value="8">8 — Nacional com conteúdo importado acima de 70%</option>
                  </select>
                </label>
                <label>CST/CSOSN do ICMS<input value={form.tax_status} maxLength={3} onChange={e => setForm({...form,tax_status:onlyDigits(e.target.value)})} placeholder="2 ou 3 dígitos" /></label>
                <label>Alíquota aproximada (%)<input type="number" min="0" max="100" step="0.01" value={form.tax_rate} onChange={e => setForm({...form,tax_rate:e.target.value})} /></label>
              </div>
              <small>A alíquota aproximada é informativa; não substitui o cálculo tributário exigido para a NF-e.</small>
            </fieldset>
          </div>
          {error && <div className="auth-message">{error}</div>}
          <button className="auth-submit" disabled={saving}>{saving ? 'Salvando...' : 'Salvar produto'}</button>
        </form>
      </div>
    </div>
  )
}

function Products({ openImport }: { openImport: () => void }) {
  const [query, setQuery] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<Product | null | undefined>(undefined)

  async function load() {
    if (!supabase) return
    setLoading(true)
    setError('')
    const { data, error: requestError } = await supabase
      .from('products')
      .select('*,categories(name),brands(name),product_fiscal(ncm,cest,cfop,origin,tax_status,tax_rate)')
      .order('name')
    if (requestError) setError(requestError.message)
    setProducts((data || []) as Product[])
    setLoading(false)
  }

  useEffect(() => { void load() }, [])
  const filtered = useMemo(() => products.filter(p =>
    p.name.toLowerCase().includes(query.toLowerCase()) ||
    (p.barcode || '').includes(query) ||
    (p.categories?.name || '').toLowerCase().includes(query.toLowerCase())
  ), [query, products])

  async function removeProduct(product: Product) {
    if (!supabase || !window.confirm(`Excluir "${product.name}"?`)) return
    const { error: requestError } = await supabase.from('products').delete().eq('id', product.id)
    if (requestError) setError(requestError.message)
    else void load()
  }

  return (
    <div className="products-grid">
      <section className="panel product-table-panel">
        <div className="product-title"><div><h1>Produtos</h1><p>Gerenciamento de produtos da loja</p></div><button className="new-product" onClick={() => setEditing(null)}><Plus size={16}/> Novo Produto <ChevronDown size={13}/></button></div>
        <div className="table-tools"><label><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar por nome, código ou categoria..."/></label><button className="filter"><Filter size={14}/> Filtros</button></div>
        {error && <div className="auth-message table-error">{error}</div>}
        {loading ? <div className="table-empty">Carregando produtos...</div> : (
          <table><thead><tr><th>Código</th><th>Produto</th><th>Categoria</th><th>Unidade</th><th>Preço Venda</th><th>Estoque</th><th>Status</th><th>Ações</th></tr></thead><tbody>{filtered.map(p => <tr key={p.id}><td>{p.barcode || '-'}</td><td><span className="product-name-cell"><ProductThumbnail imageUrl={p.image_url}/><span>{p.name}</span></span></td><td>{p.categories?.name || '-'}</td><td>{p.unit}</td><td>{p.sale_price.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td><td>{Number(p.stock).toLocaleString('pt-BR')}</td><td><span className={`status ${p.status === 'inactive' ? 'low' : 'active'}`}>{p.status === 'inactive' ? 'Inativo' : 'Ativo'}</span></td><td><button className="table-action" onClick={() => setEditing(p)}><Edit3 size={15}/></button><button className="table-action danger" onClick={() => void removeProduct(p)}><Trash2 size={15}/></button></td></tr>)}</tbody></table>
        )}
        {!loading && filtered.length === 0 && <div className="table-empty">Nenhum produto encontrado.</div>}
        <div className="table-footer"><span>{filtered.length} produto(s)</span></div>
      </section>
      <section className="panel import-panel"><div className="import-title"><h1>Importar Produtos</h1><p>Importe produtos em massa via Excel ou CSV</p></div><button className="dropzone" onClick={openImport}><CloudUpload size={52} strokeWidth={1.4}/><strong>Arraste sua planilha aqui</strong><span>ou clique para selecionar</span><small>XLSX ou CSV • Máx. 10MB</small></button><button className="template" onClick={() => downloadTemplate()}><Download size={14}/> Baixar Modelo</button><div className="import-footer"><button onClick={openImport}>Importar <ChevronRight size={15}/></button></div></section>
      {editing !== undefined && <ProductModal product={editing} close={() => setEditing(undefined)} onSaved={() => void load()} />}
    </div>
  )
}

type Supplier = {
  id: string
  store_id: string
  name: string
  document: string | null
  email: string | null
  phone: string | null
  notes: string | null
  is_active: boolean
}

function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [storeId, setStoreId] = useState('')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Supplier | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState({ name: '', document: '', email: '', phone: '', notes: '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    if (!supabase) return
    const { data: membership, error: membershipError } = await supabase
      .from('store_members').select('store_id').limit(1).maybeSingle()
    if (membershipError || !membership) {
      setError(membershipError?.message || 'Estabelecimento não encontrado.')
      setLoading(false)
      return
    }
    setStoreId(membership.store_id)
    const { data, error: requestError } = await supabase.from('suppliers')
      .select('id,store_id,name,document,email,phone,notes,is_active')
      .order('name')
    if (requestError) setError(requestError.message)
    else setError('')
    setSuppliers((data || []) as Supplier[])
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  function startCreate() {
    setEditing(null)
    setForm({ name: '', document: '', email: '', phone: '', notes: '' })
    setFormOpen(true)
  }

  function startEdit(supplier: Supplier) {
    setEditing(supplier)
    setForm({
      name: supplier.name,
      document: supplier.document || '',
      email: supplier.email || '',
      phone: supplier.phone || '',
      notes: supplier.notes || '',
    })
    setFormOpen(true)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!supabase || !storeId) return
    const document = onlyDigits(form.document)
    if (document && !((document.length === 11 && validCpf(document)) || (document.length === 14 && validCnpj(document)))) {
      setError('Informe um CPF ou CNPJ válido, ou deixe o documento vazio.')
      return
    }
    setSaving(true)
    setError('')
    const values = {
      name: form.name.trim(),
      document: document || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      notes: form.notes.trim() || null,
    }
    const result = editing
      ? await supabase.from('suppliers').update({ ...values, updated_at: new Date().toISOString() }).eq('id', editing.id)
      : await supabase.from('suppliers').insert({ ...values, store_id: storeId })
    if (result.error) {
      setError(result.error.message)
      setSaving(false)
      return
    }
    setFormOpen(false)
    setSaving(false)
    await load()
  }

  async function toggleActive(supplier: Supplier) {
    if (!supabase) return
    const { error: requestError } = await supabase.from('suppliers')
      .update({ is_active: !supplier.is_active, updated_at: new Date().toISOString() }).eq('id', supplier.id)
    if (requestError) setError(requestError.message)
    else await load()
  }

  const filtered = suppliers.filter(supplier =>
    supplier.name.toLowerCase().includes(search.toLowerCase()) ||
    (supplier.document || '').includes(onlyDigits(search)),
  )

  return <>
    <div className="title-row">
      <div><span className="title-icon"><Building2 size={21}/></span><div><h1>Fornecedores</h1><p>Cadastro e contato dos fornecedores</p></div></div>
      <button className="new-product" onClick={startCreate}><Plus size={16}/> Novo fornecedor</button>
    </div>
    <section className="panel business-panel">
      <div className="table-tools"><label><Search size={15}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar por nome ou CPF/CNPJ"/></label></div>
      {error && <div className="auth-message table-error">{error}</div>}
      {loading ? <div className="table-empty">Carregando fornecedores...</div> : (
        <div className="business-table-scroll"><table><thead><tr><th>Fornecedor</th><th>CPF/CNPJ</th><th>Telefone</th><th>E-mail</th><th>Status</th><th>Ações</th></tr></thead><tbody>
          {filtered.map(supplier => <tr key={supplier.id}>
            <td>{supplier.name}</td><td>{supplier.document || '-'}</td><td>{supplier.phone || '-'}</td><td>{supplier.email || '-'}</td>
            <td><span className={`status ${supplier.is_active ? 'active' : 'low'}`}>{supplier.is_active ? 'Ativo' : 'Inativo'}</span></td>
            <td><button className="table-action" onClick={() => startEdit(supplier)} aria-label={`Editar ${supplier.name}`}><Edit3 size={15}/></button>
              <button className="table-action" onClick={() => void toggleActive(supplier)}>{supplier.is_active ? 'Desativar' : 'Ativar'}</button></td>
          </tr>)}
        </tbody></table></div>
      )}
      {!loading && filtered.length === 0 && <div className="table-empty">Nenhum fornecedor encontrado.</div>}
    </section>
    {formOpen && <div className="modal-backdrop" onClick={() => setFormOpen(false)}>
      <div className="modal product-modal" onClick={event => event.stopPropagation()}>
        <button className="modal-close" onClick={() => setFormOpen(false)}><X size={18}/></button>
        <h2>{editing ? 'Editar fornecedor' : 'Novo fornecedor'}</h2>
        <form onSubmit={event => void save(event)}>
          <div className="form-grid">
            <label className="wide">Nome / razão social<input value={form.name} onChange={event => setForm({...form, name: event.target.value})} required maxLength={160}/></label>
            <label>CPF/CNPJ<input value={form.document} onChange={event => setForm({...form, document: event.target.value})} maxLength={20}/></label>
            <label>Telefone<input value={form.phone} onChange={event => setForm({...form, phone: event.target.value})} maxLength={40}/></label>
            <label className="wide">E-mail<input type="email" value={form.email} onChange={event => setForm({...form, email: event.target.value})} maxLength={160}/></label>
            <label className="wide">Observações<textarea value={form.notes} onChange={event => setForm({...form, notes: event.target.value})} maxLength={1000}/></label>
          </div>
          {error && <div className="auth-message">{error}</div>}
          <button className="auth-submit" disabled={saving}>{saving ? 'Salvando...' : 'Salvar fornecedor'}</button>
        </form>
      </div>
    </div>}
  </>
}

type PurchaseProduct = Pick<Product, 'id' | 'name' | 'unit' | 'cost_price' | 'stock'>
type PurchaseLineInput = { productId: string; quantity: string; unitCost: string }
type InstallmentInput = { dueDate: string; amount: string }
type PurchaseRow = {
  id: string
  invoice_number: string | null
  total: number
  paid_amount: number
  received_at: string
  suppliers: { name: string } | null
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function formatBrl(value: number) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function PurchasesPage() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [products, setProducts] = useState<PurchaseProduct[]>([])
  const [purchases, setPurchases] = useState<PurchaseRow[]>([])
  const [supplierId, setSupplierId] = useState('')
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<PurchaseLineInput[]>([])
  const [paidAmount, setPaidAmount] = useState('0')
  const [paidMethod, setPaidMethod] = useState('')
  const [installments, setInstallments] = useState<InstallmentInput[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const total = roundMoney(lines.reduce((sum, line) =>
    sum + roundMoney(Number(line.quantity || 0) * Number(line.unitCost || 0)), 0))
  const paid = roundMoney(Number(paidAmount || 0))
  const installmentTotal = roundMoney(installments.reduce((sum, installment) => sum + Number(installment.amount || 0), 0))
  const balance = roundMoney(total - paid)

  async function load() {
    if (!supabase) return
    const [supplierResult, productResult, purchaseResult] = await Promise.all([
      supabase.from('suppliers').select('id,store_id,name,document,email,phone,notes,is_active').eq('is_active', true).order('name'),
      supabase.from('products').select('id,name,unit,cost_price,stock').eq('status', 'active').order('name'),
      supabase.from('purchases').select('id,invoice_number,total,paid_amount,received_at,suppliers(name)').order('received_at', { ascending: false }).limit(20),
    ])
    const loadError = supplierResult.error || productResult.error || purchaseResult.error
    if (loadError) setError(loadError.message)
    else setError('')
    setSuppliers((supplierResult.data || []) as Supplier[])
    setProducts((productResult.data || []) as PurchaseProduct[])
    setPurchases((purchaseResult.data || []) as unknown as PurchaseRow[])
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  function addLine() {
    const available = products.find(product => !lines.some(line => line.productId === product.id))
    if (!available) return
    setLines([...lines, {
      productId: available.id,
      quantity: '1',
      unitCost: Number(available.cost_price).toFixed(2),
    }])
  }

  function updateLine(index: number, patch: Partial<PurchaseLineInput>) {
    setLines(current => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line))
  }

  async function receive(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    if (!supplierId) {
      setError('Selecione um fornecedor ativo.')
      return
    }
    if (!lines.length || lines.some(line => !line.productId || Number(line.quantity) <= 0 || Number(line.unitCost) < 0)) {
      setError('Adicione produtos com quantidade e custo válidos.')
      return
    }
    if (paid < 0 || paid > total || (paid > 0 && !paidMethod)) {
      setError('Confira o valor e a forma de pagamento à vista.')
      return
    }
    if (roundMoney(installmentTotal) !== balance) {
      setError('A soma dos vencimentos precisa ser igual ao saldo pendente da compra.')
      return
    }
    if (installments.some(item => !item.dueDate || Number(item.amount) <= 0)) {
      setError('Informe valor e vencimento válidos para cada parcela.')
      return
    }
    setSaving(true)
    setError('')
    setMessage('')
    const { error: requestError } = await supabase.rpc('receive_purchase', {
      p_supplier_id: supplierId,
      p_items: lines.map(line => ({
        product_id: line.productId,
        quantity: Number(line.quantity),
        unit_cost: Number(line.unitCost),
      })),
      p_installments: installments.map(item => ({
        due_date: item.dueDate,
        amount: Number(item.amount),
      })),
      p_paid_amount: paid,
      p_paid_method: paid > 0 ? paidMethod : null,
      p_invoice_number: invoiceNumber.trim() || null,
      p_notes: notes.trim() || null,
    })
    if (requestError) {
      setError(requestError.message)
      setSaving(false)
      return
    }
    setLines([])
    setInstallments([])
    setPaidAmount('0')
    setPaidMethod('')
    setInvoiceNumber('')
    setNotes('')
    setSaving(false)
    setError('')
    setMessage('Compra recebida com sucesso; estoque e custo médio foram atualizados.')
    await load()
  }

  return <>
    <div className="title-row"><div><span className="title-icon"><Receipt size={21}/></span><div><h1>Compras</h1><p>Recebimento integral, estoque e custo médio ponderado</p></div></div></div>
    <section className="panel purchase-form-panel">
      <h2>Registrar recebimento de mercadorias</h2>
      <p className="business-note">Ao confirmar, a compra é registrada integralmente, o estoque é atualizado e o custo médio é recalculado na mesma transação.</p>
      {error && <div className="auth-message">{error}</div>}
      {message && <div className="auth-message import-result">{message}</div>}
      <form onSubmit={event => void receive(event)}>
        <div className="form-grid business-form-grid">
          <label>Fornecedor<select value={supplierId} onChange={event => setSupplierId(event.target.value)} required><option value="">Selecione</option>{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
          <label>Número da nota do fornecedor<input value={invoiceNumber} onChange={event => setInvoiceNumber(event.target.value)} maxLength={80}/></label>
        </div>
        <div className="purchase-lines">
          <div className="purchase-lines-heading"><strong>Produtos</strong><button type="button" className="new-product" onClick={addLine} disabled={lines.length >= products.length}><Plus size={14}/> Adicionar produto</button></div>
          {lines.map((line, index) => {
            const product = products.find(item => item.id === line.productId)
            return <div className="purchase-line" key={`${line.productId}-${index}`}>
              <label>Produto<select value={line.productId} onChange={event => {
                const selected = products.find(item => item.id === event.target.value)
                updateLine(index, { productId: event.target.value, unitCost: Number(selected?.cost_price || 0).toFixed(2) })
              }}>{products.filter(item => item.id === line.productId || !lines.some(other => other.productId === item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label>Quantidade ({product?.unit || 'UN'})<input type="number" min="0.001" step="0.001" value={line.quantity} onChange={event => updateLine(index, { quantity: event.target.value })} required/></label>
              <label>Custo unitário<input type="number" min="0" step="0.01" value={line.unitCost} onChange={event => updateLine(index, { unitCost: event.target.value })} required/></label>
              <strong>{formatBrl(roundMoney(Number(line.quantity || 0) * Number(line.unitCost || 0)))}</strong>
              <button type="button" className="table-action danger" aria-label="Remover produto" onClick={() => setLines(lines.filter((_, lineIndex) => lineIndex !== index))}><Trash2 size={16}/></button>
            </div>
          })}
          {lines.length === 0 && <div className="table-empty">Adicione os itens que foram recebidos.</div>}
        </div>
        <div className="form-grid business-form-grid">
          <label>Valor pago agora<input type="number" min="0" step="0.01" value={paidAmount} onChange={event => setPaidAmount(event.target.value)}/></label>
          <label>Forma de pagamento<select value={paidMethod} onChange={event => setPaidMethod(event.target.value)}><option value="">Não pago agora</option><option value="cash">Dinheiro</option><option value="pix">Pix</option><option value="debit">Débito</option><option value="credit">Crédito</option><option value="transfer">Transferência</option><option value="other">Outro</option></select></label>
          <label className="wide">Observações<input value={notes} onChange={event => setNotes(event.target.value)} maxLength={1000}/></label>
        </div>
        <div className="purchase-lines">
          <div className="purchase-lines-heading"><strong>Vencimentos do saldo ({formatBrl(balance)})</strong><button type="button" className="secondary-button" onClick={() => setInstallments([...installments, { dueDate: '', amount: '' }])} disabled={balance <= 0}><Plus size={14}/> Adicionar vencimento</button></div>
          {installments.map((installment, index) => <div className="installment-line" key={index}>
            <label>Vencimento<input type="date" value={installment.dueDate} onChange={event => setInstallments(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, dueDate: event.target.value } : item))} required/></label>
            <label>Valor<input type="number" min="0.01" step="0.01" value={installment.amount} onChange={event => setInstallments(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, amount: event.target.value } : item))} required/></label>
            <button type="button" className="table-action danger" aria-label="Remover vencimento" onClick={() => setInstallments(installments.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={16}/></button>
          </div>)}
          <small className={installmentTotal === balance ? 'amount-match' : 'amount-mismatch'}>Parcelado: {formatBrl(installmentTotal)} {installmentTotal === balance ? '✓' : `• diferença ${formatBrl(roundMoney(balance - installmentTotal))}`}</small>
        </div>
        <div className="purchase-submit-row"><strong>Total: {formatBrl(total)}</strong><button className="auth-submit" disabled={saving || !lines.length}>{saving ? 'Registrando...' : 'Confirmar recebimento integral'}</button></div>
      </form>
    </section>
    <section className="panel business-panel purchase-history">
      <div className="panel-head"><h2>Compras recentes</h2></div>
      {loading ? <div className="table-empty">Carregando compras...</div> : <div className="business-table-scroll"><table><thead><tr><th>Data</th><th>Fornecedor</th><th>Nota</th><th>Total</th><th>Pago</th><th>Em aberto</th></tr></thead><tbody>
        {purchases.map(purchase => <tr key={purchase.id}><td>{new Date(purchase.received_at).toLocaleString('pt-BR')}</td><td>{purchase.suppliers?.name || '-'}</td><td>{purchase.invoice_number || '-'}</td><td>{formatBrl(Number(purchase.total))}</td><td>{formatBrl(Number(purchase.paid_amount))}</td><td>{formatBrl(Number(purchase.total) - Number(purchase.paid_amount))}</td></tr>)}
      </tbody></table></div>}
      {!loading && purchases.length === 0 && <div className="table-empty">Nenhuma compra registrada.</div>}
    </section>
  </>
}

type PayableRow = {
  id: string
  due_date: string
  amount: number
  paid_amount: number
  status: 'pending' | 'paid'
  purchases: { invoice_number: string | null; suppliers: { name: string } | null } | null
}

type ReceivableRow = {
  id: string
  due_date: string
  amount: number
  paid_amount: number
  status: 'pending' | 'paid'
  installment_number: number
  customers: { name: string; phone: string | null } | null
  sales: { number: string } | null
}

function FinancePage() {
  const [payables, setPayables] = useState<PayableRow[]>([])
  const [receivables, setReceivables] = useState<ReceivableRow[]>([])
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [methods, setMethods] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function load() {
    if (!supabase) return
    const [payablesResult, receivablesResult] = await Promise.all([
      supabase.from('accounts_payable')
        .select('id,due_date,amount,paid_amount,status,purchases(invoice_number,suppliers(name))')
        .order('due_date'),
      supabase.from('accounts_receivable')
        .select('id,due_date,amount,paid_amount,status,installment_number,customers(name,phone),sales(number)')
        .order('due_date'),
    ])
    const requestError = payablesResult.error || receivablesResult.error
    if (requestError) setError(requestError.message)
    else setError('')
    setPayables((payablesResult.data || []) as unknown as PayableRow[])
    setReceivables((receivablesResult.data || []) as unknown as ReceivableRow[])
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  async function pay(event: FormEvent, payable: PayableRow) {
    event.preventDefault()
    if (!supabase) return
    const amount = Number(amounts[payable.id] ?? Number(payable.amount) - Number(payable.paid_amount))
    const method = methods[payable.id] || ''
    setSavingId(payable.id)
    setError('')
    setMessage('')
    const { error: requestError } = await supabase.rpc('pay_account_payable', {
      p_payable_id: payable.id,
      p_amount: amount,
      p_method: method,
      p_reference: null,
    })
    if (requestError) {
      setError(requestError.message)
      setSavingId('')
      return
    }
    setMessage('Pagamento registrado.')
    setSavingId('')
    setAmounts(current => {
      const next = { ...current }
      delete next[payable.id]
      return next
    })
    setMethods(current => {
      const next = { ...current }
      delete next[payable.id]
      return next
    })
    await load()
  }

  async function collect(event: FormEvent, receivable: ReceivableRow) {
    event.preventDefault()
    if (!supabase) return
    const amount = Number(amounts[receivable.id] ?? Number(receivable.amount) - Number(receivable.paid_amount))
    const method = methods[receivable.id] || ''
    setSavingId(receivable.id)
    setError('')
    setMessage('')
    const { error: requestError } = await supabase.rpc('pay_account_receivable', {
      p_receivable_id: receivable.id,
      p_amount: amount,
      p_method: method,
      p_reference: null,
    })
    if (requestError) {
      setError(requestError.message)
      setSavingId('')
      return
    }
    setMessage('Recebimento registrado.')
    setSavingId('')
    setAmounts(current => {
      const next = { ...current }
      delete next[receivable.id]
      return next
    })
    setMethods(current => {
      const next = { ...current }
      delete next[receivable.id]
      return next
    })
    await load()
  }

  const pendingTotal = payables.reduce((sum, payable) =>
    sum + (Number(payable.amount) - Number(payable.paid_amount)), 0)
  const receivableTotal = receivables.reduce((sum, receivable) =>
    sum + (Number(receivable.amount) - Number(receivable.paid_amount)), 0)

  return <>
    <div className="title-row"><div><span className="title-icon"><Wallet size={21}/></span><div><h1>Financeiro</h1><p>Contas a pagar das compras recebidas</p></div></div></div>
    <section className="metric-grid finance-metric">
      <div className="metric-card"><div><span>Saldo em aberto</span><strong>{formatBrl(pendingTotal)}</strong><small>Contas de fornecedores</small></div><div className="metric-icon orange"><Wallet size={20}/></div></div>
      <div className="metric-card"><div><span>Títulos pendentes</span><strong>{payables.filter(item => item.status === 'pending').length}</strong><small>Parcelas a pagar</small></div><div className="metric-icon blue"><Receipt size={20}/></div></div>
      <div className="metric-card"><div><span>A receber de clientes</span><strong>{formatBrl(receivableTotal)}</strong><small>{receivables.filter(item => item.status === 'pending').length} parcela(s) pendente(s)</small></div><div className="metric-icon green"><Users size={20}/></div></div>
    </section>
    {error && <div className="auth-message">{error}</div>}
    {message && <div className="auth-message import-result">{message}</div>}
    <section className="panel business-panel">
      <div className="panel-head"><h2>Contas a pagar</h2></div>
      {loading ? <div className="table-empty">Carregando contas...</div> : <div className="business-table-scroll"><table><thead><tr><th>Vencimento</th><th>Fornecedor</th><th>Nota</th><th>Valor</th><th>Pago</th><th>Saldo</th><th>Pagamento</th></tr></thead><tbody>
        {payables.map(payable => {
          const balance = Number(payable.amount) - Number(payable.paid_amount)
          return <tr key={payable.id}>
            <td>{new Date(`${payable.due_date}T00:00:00`).toLocaleDateString('pt-BR')}</td>
            <td>{payable.purchases?.suppliers?.name || '-'}</td><td>{payable.purchases?.invoice_number || '-'}</td>
            <td>{formatBrl(Number(payable.amount))}</td><td>{formatBrl(Number(payable.paid_amount))}</td><td>{formatBrl(balance)}</td>
            <td>{payable.status === 'paid' ? <span className="status active">Pago</span> : <form className="payable-form" onSubmit={event => void pay(event, payable)}>
              <input aria-label="Valor do pagamento" type="number" min="0.01" max={balance} step="0.01" value={amounts[payable.id] ?? balance.toFixed(2)} onChange={event => setAmounts({ ...amounts, [payable.id]: event.target.value })}/>
              <select aria-label="Forma de pagamento" value={methods[payable.id] || ''} onChange={event => setMethods({ ...methods, [payable.id]: event.target.value })} required><option value="">Forma</option><option value="cash">Dinheiro</option><option value="pix">Pix</option><option value="debit">Débito</option><option value="credit">Crédito</option><option value="transfer">Transferência</option><option value="other">Outro</option></select>
              <button className="new-product" disabled={savingId === payable.id}>{savingId === payable.id ? 'Salvando' : 'Registrar'}</button>
            </form>}</td>
          </tr>
        })}
      </tbody></table></div>}
      {!loading && payables.length === 0 && <div className="table-empty">Nenhuma conta a pagar.</div>}
    </section>
    <section className="panel business-panel receivables-panel">
      <div className="panel-head"><h2>Contas a receber — vendas fiado</h2></div>
      {loading ? <div className="table-empty">Carregando contas...</div> : <div className="business-table-scroll"><table><thead><tr><th>Vencimento</th><th>Cliente</th><th>Venda</th><th>Parcela</th><th>Valor</th><th>Pago</th><th>Saldo</th><th>Recebimento</th></tr></thead><tbody>
        {receivables.map(receivable => {
          const balance = Number(receivable.amount) - Number(receivable.paid_amount)
          return <tr key={receivable.id}>
            <td>{new Date(`${receivable.due_date}T00:00:00`).toLocaleDateString('pt-BR')}</td>
            <td>{receivable.customers?.name || '-'}</td><td>{receivable.sales?.number || '-'}</td>
            <td>{receivable.installment_number}</td><td>{formatBrl(Number(receivable.amount))}</td>
            <td>{formatBrl(Number(receivable.paid_amount))}</td><td>{formatBrl(balance)}</td>
            <td>{receivable.status === 'paid' ? <span className="status active">Pago</span> : <form className="payable-form" onSubmit={event => void collect(event, receivable)}>
              <input aria-label="Valor recebido" type="number" min="0.01" max={balance} step="0.01" value={amounts[receivable.id] ?? balance.toFixed(2)} onChange={event => setAmounts({ ...amounts, [receivable.id]: event.target.value })}/>
              <select aria-label="Forma de recebimento" value={methods[receivable.id] || ''} onChange={event => setMethods({ ...methods, [receivable.id]: event.target.value })} required><option value="">Forma</option><option value="cash">Dinheiro</option><option value="pix">Pix</option><option value="debit">Débito</option><option value="credit">Crédito</option><option value="transfer">Transferência</option><option value="other">Outro</option></select>
              <button className="new-product" disabled={savingId === receivable.id}>{savingId === receivable.id ? 'Salvando' : 'Registrar'}</button>
            </form>}</td>
          </tr>
        })}
      </tbody></table></div>}
      {!loading && receivables.length === 0 && <div className="table-empty">Nenhuma conta a receber.</div>}
    </section>
  </>
}

function Equipment() {
  const [bridgeStatus, setBridgeStatus] = useState<'online'|'offline'|'checking'>('checking')
  const [printerStatus, setPrinterStatus] = useState<'not_confirmed'|'testing'|'confirmed'|'error'>('not_confirmed')
  const [printerMessage, setPrinterMessage] = useState('')
  const [printers, setPrinters] = useState<Array<{name:string;port:string;default:boolean;driver:string}>>([])
  const [selectedPrinter, setSelectedPrinter] = useState(localStorage.getItem('selected_printer') || '')
  useEffect(() => {
    void bridgeFetch('/health').then(response => response.ok ? response.json() : Promise.reject()).then(() => {
      setBridgeStatus('online')
      return bridgeFetch('/printers')
    }).then(response => response?.ok ? response.json() : null).then(data => {
      if (data?.printers) setPrinters(data.printers)
    }).catch(() => setBridgeStatus('offline'))
  }, [])
  async function testPrinter() {
    setPrinterStatus('testing')
    setPrinterMessage('')
    try {
      const response = await bridgeFetch('/printer/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ printerName: selectedPrinter || undefined }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Teste não concluído')
      localStorage.setItem('selected_printer', data.printer)
      setSelectedPrinter(data.printer)
      setPrinterStatus('confirmed')
      setPrinterMessage(`Impressora confirmada: ${data.printer}`)
    } catch (error) {
      setPrinterStatus('error')
      setPrinterMessage(error instanceof Error ? error.message : 'Não foi possível testar')
    }
  }
  const equipment = [
    { name: 'Local Bridge', detail: bridgeStatus === 'online' ? 'Online' : bridgeStatus === 'offline' ? 'Offline' : 'Verificando', status: 'Local: 127.0.0.1:8847', icon: Monitor, action: 'Verificar' },
    { name: 'Leitor de Código', detail: 'Não confirmado', status: 'Detecção USB', icon: ScanLine, action: 'Testar' },
    { name: 'Impressora Térmica', detail: 'Não confirmado', status: 'Detecção USB', icon: Printer, action: 'Testar' },
    { name: 'Balança Comercial', detail: 'Não confirmado', status: 'Detecção de porta serial', icon: Scale, action: 'Testar' },
  ]
  return <><div className="title-row"><div><span className="title-icon"><Printer size={21}/></span><div><h1>Equipamentos</h1><p>Status dos dispositivos da loja</p></div></div></div><div className="equipment-list">{equipment.map(({name,detail,status,icon:Icon,action})=> <section className="panel equipment-card" key={name}><span className="equipment-icon"><Icon size={25}/></span><div><strong>{name}</strong><small>{status}</small></div><span className="equipment-status"><CircleCheck size={16}/> {detail}</span><button>{action}</button></section>)}</div><section className="panel printer-test-panel"><h2>Teste de impressão Epson USB</h2><label>Impressora detectada pelo Windows<select value={selectedPrinter} onChange={event => setSelectedPrinter(event.target.value)}><option value="">Selecionar automaticamente</option>{printers.map(printer => <option key={printer.name} value={printer.name}>{printer.name}{printer.default ? ' (Padrão)' : ''}</option>)}</select></label><button onClick={()=>void testPrinter()} disabled={printerStatus === 'testing'}>{printerStatus === 'testing' ? 'Imprimindo teste...' : 'Imprimir teste Epson'}</button>{printerMessage && <p className={printerStatus === 'confirmed' ? 'printer-ok' : 'printer-error'}>{printerMessage}</p>}</section></>
}

type CartItem = Product & { quantity: number }
type Customer = { id: string; name: string; phone: string | null }
type CreditInstallmentInput = { dueDate: string; amount: string }

function PDV() {
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const firstQuantityRef = useRef<HTMLInputElement>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [cart, setCart] = useState<CartItem[]>([])
  const [payment, setPayment] = useState<'cash'|'debit'|'credit'|'pix'|'store_credit'>('cash')
  const [customerId, setCustomerId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [creditInstallments, setCreditInstallments] = useState<CreditInstallmentInput[]>([])
  const [discount, setDiscount] = useState('0')
  const [received, setReceived] = useState('')
  const [message, setMessage] = useState('')
  const [processing, setProcessing] = useState(false)
  const [lastSaleId, setLastSaleId] = useState('')
  const [lastSaleItems, setLastSaleItems] = useState<Array<{quantity:number;name:string;total:string;barcode:string|null;unit:string;unitPrice:number}>>([])
  const [lastSaleTotal, setLastSaleTotal] = useState('')
  const [lastSaleSubtotal, setLastSaleSubtotal] = useState('')
  const [lastSaleDiscount, setLastSaleDiscount] = useState(0)
  const [lastSalePayment, setLastSalePayment] = useState('')
  const [storeName, setStoreName] = useState('SuperMarket')
  const [operatorName, setOperatorName] = useState('Operador')

  useEffect(() => {
    if (!supabase) return
    void Promise.all([
      supabase.from('products').select('*,categories(name),brands(name),product_fiscal(ncm,cest,cfop,origin,tax_status,tax_rate)').eq('status', 'active').order('name'),
      supabase.from('customers').select('id,name,phone').order('name'),
    ]).then(([productResult, customerResult]) => {
      setProducts((productResult.data || []) as Product[])
      setCustomers((customerResult.data || []) as Customer[])
      if (productResult.error) setMessage(productResult.error.message)
      else if (customerResult.error) setMessage(customerResult.error.message)
    })
    void supabase.auth.getUser().then(({ data }) => {
      setOperatorName(String(data.user?.user_metadata?.full_name || data.user?.email || 'Operador'))
    })
    void supabase.rpc('current_store_id').then(async ({ data: storeId }) => {
      if (!storeId) return
      const { data } = await supabase!.from('stores').select('trade_name,legal_name').eq('id', storeId).maybeSingle()
      if (data) setStoreName(String(data.trade_name || data.legal_name || 'SuperMarket'))
    })
  }, [])

  const filtered = useMemo(() => products.filter(product =>
    product.name.toLowerCase().includes(query.toLowerCase()) ||
    (product.barcode || '').includes(query)
  ), [products, query])
  const subtotal = roundMoney(cart.reduce((sum, item) =>
    sum + roundMoney(Number(item.sale_price) * item.quantity), 0))
  const total = Math.max(roundMoney(subtotal - Number(discount || 0)), 0)
  const change = payment === 'cash' ? Math.max(Number(received || 0) - total, 0) : 0
  const creditInstallmentsTotal = roundMoney(creditInstallments.reduce((sum, installment) =>
    sum + Number(installment.amount || 0), 0))

  function addProduct(product: Product) {
    if (product.is_weighed) {
      const raw = window.prompt(
        `Informe o peso de "${product.name}" em quilogramas.`,
        '',
      )
      if (raw === null || raw.trim() === '') return
      const weight = Number(raw.replace(',', '.'))
      if (!Number.isFinite(weight) || weight <= 0) {
        window.alert('Informe um peso válido maior que zero.')
        return
      }
      setCart(current => {
        const existing = current.find(item => item.id === product.id)
        if (existing) return current.map(item =>
          item.id === product.id ? { ...item, quantity: weight } : item
        )
        return [...current, { ...product, quantity: weight }]
      })
      return
    }
    setCart(current => {
      const existing = current.find(item => item.id === product.id)
      if (existing) return current.map(item => item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item)
      return [...current, { ...product, quantity: 1 }]
    })
  }

  function setQuantity(productId: string, quantity: number) {
    setCart(current => current.map(item => item.id === productId ? { ...item, quantity: Math.max(quantity, 0) } : item).filter(item => item.quantity > 0))
  }

  function choosePayment(method: typeof payment) {
    setPayment(method)
    if (method === 'store_credit' && creditInstallments.length === 0) {
      setCreditInstallments([{ dueDate: '', amount: total.toFixed(2) }])
    }
  }

  function addCreditInstallment() {
    setCreditInstallments(current => [
      ...current,
      { dueDate: '', amount: current.length === 0 ? total.toFixed(2) : '' },
    ])
  }

  function handleSearchChange(value: string) {
    setQuery(value)
    const scannedProduct = products.find(product => product.barcode === value.trim())
    if (scannedProduct) {
      addProduct(scannedProduct)
      setQuery('')
      setMessage('')
    }
  }

  async function finalize() {
    if (!supabase || cart.length === 0) return
    if (payment === 'store_credit') {
      if (!customerId && !customerName.trim()) {
        setMessage('Informe o nome do cliente para registrar a venda fiado.')
        return
      }
      if (!creditInstallments.length || creditInstallments.some(item => !item.dueDate || Number(item.amount) <= 0)) {
        setMessage('Informe valor e vencimento para cada parcela.')
        return
      }
      if (creditInstallmentsTotal !== total) {
        setMessage('A soma dos vencimentos precisa ser igual ao total da venda.')
        return
      }
    }
    const paymentAmount = payment === 'cash' ? Number(received || 0) : total
    if (paymentAmount < total) {
      setMessage('Valor recebido insuficiente.')
      return
    }
    setProcessing(true)
    setMessage('')
    try {
      const { data, error } = payment === 'store_credit'
        ? await supabase.rpc('finalize_credit_sale', {
          p_items: cart.map(item => ({ product_id: item.id, quantity: item.quantity })),
          p_discount: Number(discount || 0),
          p_expected_total: total,
          p_customer_id: customerId || null,
          p_customer_name: customerId ? null : customerName.trim(),
          p_customer_phone: customerId ? null : customerPhone.trim() || null,
          p_installments: creditInstallments.map(item => ({
            due_date: item.dueDate,
            amount: Number(item.amount),
          })),
        })
        : await supabase.rpc('finalize_sale', {
          p_items: cart.map(item => ({ product_id: item.id, quantity: item.quantity })),
          p_payments: [{ method: payment, amount: total }],
          p_discount: Number(discount || 0),
        })
      if (error) setMessage(error.message)
      else {
        setLastSaleId(String(data))
        setMessage(payment === 'store_credit'
          ? 'Venda fiado finalizada. Nenhum documento fiscal foi transmitido.'
          : `Venda finalizada por ${total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. Nenhuma NF-e 55 foi transmitida; a emissão ainda está bloqueada.`)
      setLastSaleItems(cart.map(item => ({
        quantity: item.quantity,
        name: item.name,
        total: (item.sale_price * item.quantity).toLocaleString('pt-BR', { style:'currency', currency:'BRL' }),
        barcode: item.barcode,
        unit: item.unit,
        unitPrice: Number(item.sale_price),
      })))
      setLastSaleTotal(total.toLocaleString('pt-BR', { style:'currency', currency:'BRL' }))
      setLastSaleSubtotal(subtotal.toLocaleString('pt-BR', { style:'currency', currency:'BRL' }))
      setLastSaleDiscount(Number(discount || 0))
      setLastSalePayment(({ cash: 'DINHEIRO', debit: 'DÉBITO', credit: 'CRÉDITO', pix: 'PIX', store_credit: 'FIADO' })[payment])
      setCart([])
      setReceived('')
      setDiscount('0')
      if (payment === 'store_credit') {
        setPayment('cash')
        setCustomerId('')
        setCustomerName('')
        setCustomerPhone('')
        setCreditInstallments([])
        void supabase.from('customers').select('id,name,phone').order('name')
          .then(({ data: updatedCustomers }) => setCustomers((updatedCustomers || []) as Customer[]))
      }
      void supabase.from('products').select('*,categories(name),brands(name),product_fiscal(ncm,cest,cfop,origin,tax_status,tax_rate)').eq('status', 'active').order('name').then(({ data: updated }) => setProducts((updated || []) as Product[]))
      }
    } catch (finalizeError) {
      setMessage(finalizeError instanceof Error ? finalizeError.message : 'Não foi possível finalizar a venda.')
    } finally {
      setProcessing(false)
    }
  }

  async function printReceipt() {
    if (!lastSaleId) return
    const saleNumber = lastSaleId.slice(0, 8).toUpperCase()
    const lineWidth = 32
    const separator = '-'.repeat(lineWidth)
    const wrapLine = (value: string) => {
      const words = value.trim().split(/\s+/)
      const lines: string[] = []
      let line = ''
      for (const word of words) {
        if (line && line.length + word.length + 1 > lineWidth) {
          lines.push(line)
          line = ''
        }
        line = line ? `${line} ${word}` : word
        while (line.length > lineWidth) {
          lines.push(line.slice(0, lineWidth))
          line = line.slice(lineWidth)
        }
      }
      if (line || lines.length === 0) lines.push(line)
      return lines
    }
    const amountLine = (label: string, value: string) => {
      const prefix = `${label}:`
      if (prefix.length + value.length >= lineWidth) return wrapLine(`${prefix} ${value}`)
      return [`${prefix}${' '.repeat(lineWidth - prefix.length - value.length)}${value}`]
    }
    const receiptText = [
      ...wrapLine(storeName.toUpperCase()),
      ...wrapLine('COMPROVANTE DE VENDA').map(line =>
        line.padStart(Math.floor((lineWidth + line.length) / 2)).padEnd(lineWidth)
      ),
      `Venda: ${saleNumber}`,
      new Date().toLocaleString('pt-BR'),
      separator,
      ...lastSaleItems.flatMap((item, index) => [
        ...wrapLine(`${index + 1}. ${item.name}`),
        ...(item.barcode ? wrapLine(`Cód.: ${item.barcode}`) : []),
        ...wrapLine(`${item.quantity.toLocaleString('pt-BR')} ${item.unit} x ${item.unitPrice.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}`),
        ...wrapLine(`Valor: ${item.total}`),
      ]),
      separator,
      ...amountLine('SUBTOTAL', lastSaleSubtotal),
      ...(lastSaleDiscount > 0 ? amountLine('DESCONTO', lastSaleDiscount.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })) : []),
      ...amountLine('TOTAL', lastSaleTotal),
      ...wrapLine(`PAGAMENTO: ${lastSalePayment}`),
      ...wrapLine(`OPERADOR: ${operatorName}`),
      ...wrapLine('DOCUMENTO FISCAL: NÃO TRANSMITIDO'),
      '',
      '',
    ].join('\r\n')
    try {
      const response = await bridgeFetch('/printer/receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          printerName: localStorage.getItem('selected_printer') || undefined,
          sale: {
            receiptText,
          },
        }),
      })
      if (response.ok) {
        setMessage('Comprovante enviado à impressora Epson.')
        return
      }
    } catch {
      // Fallback opens the browser print dialog.
    }
    const win = window.open('', '_blank', 'width=420,height=600')
    if (!win) {
      setMessage('Impressão bloqueada pelo navegador. Permita a janela de impressão e tente novamente.')
      return
    }
    win.document.write('<html><head><title>Comprovante de venda</title><style>@page{size:58mm auto;margin:0}html,body{width:58mm;margin:0;padding:0}body{font-family:monospace}pre{box-sizing:border-box;width:58mm;padding:2mm;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px;line-height:1.25}</style></head><body></body></html>')
    const receipt = win.document.createElement('pre')
    receipt.textContent = receiptText
    win.document.body.appendChild(receipt)
    win.document.close()
    win.focus()
    win.print()
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey) return
      const key = event.key.toLowerCase()
      if (key === 'f2') {
        event.preventDefault()
        firstQuantityRef.current?.focus()
        firstQuantityRef.current?.select()
      } else if (key === 'f3') {
        event.preventDefault()
        if (lastSaleId) void printReceipt()
        else setMessage('Não há comprovante da última venda.')
      } else if (key === 'f4') {
        event.preventDefault()
        void finalize()
      } else if (key === 'f5') {
        event.preventDefault()
        setCart([])
        setMessage('Itens da venda cancelados.')
      } else if (key === 'f6') {
        event.preventDefault()
        setCart([])
        setQuery('')
        setReceived('')
        setDiscount('0')
        setMessage('Venda limpa. Pronto para uma nova venda.')
      } else if (key === 'f7') {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      } else if (key === 'f8') {
        event.preventDefault()
        setPayment('cash')
      } else if (key === 'f9') {
        event.preventDefault()
        setPayment('pix')
      } else if (key === 'f10') {
        event.preventDefault()
        setPayment('debit')
      } else if (event.key === 'Enter' && document.activeElement === searchRef.current) {
        const exact = filtered.find(product =>
          (product.barcode || '') === query.trim() ||
          product.name.toLowerCase() === query.trim().toLowerCase()
        )
        if (exact) {
          event.preventDefault()
          addProduct(exact)
          setQuery('')
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [cart, discount, filtered, lastSaleId, payment, query, received])

  return (
    <><div className="title-row"><div><span className="title-icon"><CreditCard size={21}/></span><div><h1>PDV - Caixa 1</h1><p>Registro de vendas</p></div></div><span className="online"><i/> Caixa aberto</span></div>
    <div className="pdv-grid">
      <section className="panel pdv-products"><div className="pdv-search"><Search size={16}/><input ref={searchRef} autoFocus value={query} onChange={e => handleSearchChange(e.target.value)} onKeyDown={event => {
        if (event.key === 'Enter') {
          const exact = filtered.find(product =>
            (product.barcode || '') === query.trim() ||
            product.name.toLowerCase() === query.trim().toLowerCase()
          )
          if (exact) {
            event.preventDefault()
            addProduct(exact)
            setQuery('')
          }
        }
      }} placeholder="Busque ou leia o código de barras..." /></div><div className="pdv-product-list">{filtered.map(product => <button key={product.id} onClick={() => addProduct(product)}><ProductThumbnail imageUrl={product.image_url} isWeighed={product.is_weighed}/><span><strong>{product.name}</strong><small>{product.barcode || 'Sem código'} • Estoque {Number(product.stock).toLocaleString('pt-BR')}</small></span><b>{Number(product.sale_price).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}{product.is_weighed ? '/kg' : ''}</b></button>)}</div></section>
      <section className="panel pdv-cart"><h2>Itens da venda</h2><div className="cart-list">{cart.length === 0 ? <div className="table-empty">Carrinho vazio</div> : cart.map((item, index) => <div className="cart-row" key={item.id}><div><strong>{item.name}</strong><small>{Number(item.sale_price).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</small></div><input ref={index === 0 ? firstQuantityRef : undefined} type="number" min={item.is_weighed ? '0.001' : '1'} step={item.is_weighed ? '0.001' : '1'} value={item.quantity} onChange={e => setQuantity(item.id, Number(e.target.value))}/><b>{(item.sale_price * item.quantity).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</b><button onClick={() => setCart(current => current.filter(product => product.id !== item.id))}><Trash2 size={14}/></button></div>)}</div>
      <div className="cart-totals"><label>Desconto<input type="number" min="0" step="0.01" value={discount} onChange={e => setDiscount(e.target.value)}/></label><div><span>Subtotal</span><b>{subtotal.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</b></div><div className="total-row"><span>Total</span><strong>{total.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</strong></div></div>
      <div className="payment-options">{(['cash','debit','credit','pix','store_credit'] as const).map(method => <button key={method} className={payment === method ? 'active' : ''} onClick={() => choosePayment(method)}>{method === 'cash' ? 'Dinheiro' : method === 'debit' ? 'Débito' : method === 'credit' ? 'Crédito' : method === 'pix' ? 'Pix' : 'Fiado'}</button>)}</div>
      {payment === 'store_credit' && <div className="credit-sale-fields">
        <label>Cliente<select value={customerId} onChange={event => setCustomerId(event.target.value)}><option value="">Novo cliente (somente nome necessário)</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` • ${customer.phone}` : ''}</option>)}</select></label>
        {!customerId && <div className="credit-customer-fields">
          <label>Nome do cliente<input value={customerName} onChange={event => setCustomerName(event.target.value)} maxLength={160} required/></label>
          <label>Telefone (opcional)<input type="tel" value={customerPhone} onChange={event => setCustomerPhone(event.target.value)} maxLength={40}/></label>
        </div>}
        <div className="credit-installments-heading"><strong>Vencimentos do fiado</strong><button type="button" className="secondary-button" onClick={addCreditInstallment}><Plus size={14}/> Adicionar parcela</button></div>
        {creditInstallments.map((installment, index) => <div className="credit-installment" key={index}>
          <label>Vencimento<input type="date" value={installment.dueDate} onChange={event => setCreditInstallments(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, dueDate: event.target.value } : item))} required/></label>
          <label>Valor<input type="number" min="0.01" step="0.01" value={installment.amount} onChange={event => setCreditInstallments(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, amount: event.target.value } : item))} required/></label>
          <button type="button" className="table-action danger" aria-label="Remover parcela" onClick={() => setCreditInstallments(current => current.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={15}/></button>
        </div>)}
        <small className={creditInstallmentsTotal === total ? 'amount-match' : 'amount-mismatch'}>Parcelado: {formatBrl(creditInstallmentsTotal)} • Total: {formatBrl(total)}</small>
      </div>}
      {payment === 'cash' && <label className="cash-input">Valor recebido<input type="number" min="0" step="0.01" value={received} onChange={e => setReceived(e.target.value)}/><span>Troco: {change.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</span></label>}
      {message && <div className="auth-message">{message}</div>}<button className="checkout-button" disabled={processing || cart.length === 0} onClick={()=>void finalize()}>{processing ? 'Finalizando...' : 'Finalizar venda'}</button>{lastSaleId && <button className="receipt-button" onClick={printReceipt}><Printer size={14}/> Comprovante</button>}</section>
    </div>
    <div className="pdv-function-bar" aria-label="Atalhos do PDV">
      <button title="F2 — Seleciona a quantidade do primeiro item" onClick={()=>{firstQuantityRef.current?.focus();firstQuantityRef.current?.select()}}><b>F2</b><span>Alterar quantidade</span></button>
      <button title="F3 — Reimprime o último comprovante" onClick={()=>{if(lastSaleId) void printReceipt();else setMessage('Não há comprovante.')}}><b>F3</b><span>Reimprimir</span></button>
      <button className="finalize-key" title="F4 — Finaliza a venda atual" onClick={()=>void finalize()}><b>F4</b><span>Finalizar venda</span></button>
      <button title="F5 — Cancela todos os itens" onClick={()=>setCart([])}><b>F5</b><span>Cancelar itens</span></button>
      <button title="F6 — Limpa venda, valor recebido e desconto" onClick={()=>{setCart([]);setReceived('');setDiscount('0');setMessage('Venda limpa.')}}><b>F6</b><span>Limpar venda</span></button>
      <button title="F7 — Vai para a busca de produtos" onClick={()=>searchRef.current?.focus()}><b>F7</b><span>Pesquisar produto</span></button>
      <button title="F8 — Seleciona pagamento em dinheiro" onClick={()=>setPayment('cash')}><b>F8</b><span>Dinheiro</span></button>
      <button title="F9 — Seleciona pagamento por Pix" onClick={()=>setPayment('pix')}><b>F9</b><span>Pix</span></button>
      <button title="F10 — Seleciona pagamento no cartão de débito" onClick={()=>setPayment('debit')}><b>F10</b><span>Débito</span></button>
    </div></>
  )
}

function FiscalPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [fiscalTab, setFiscalTab] = useState<'nfe'|'nfce'>('nfe')
  const [providerStatus, setProviderStatus] = useState<'blocked'|'configured'|'homologation_ready'|'homologation_tested'>('blocked')
  const [nfeConnectionStatus, setNfeConnectionStatus] = useState<'not_tested'|'status_service_responded'>('not_tested')
  const [bridgeFiscalStatus, setBridgeFiscalStatus] = useState<Record<string, unknown> | null>(null)
  const [hasCertificate, setHasCertificate] = useState(false)
  const [certificatePath, setCertificatePath] = useState('')
  const [hasCsc, setHasCsc] = useState(false)
  const [documents, setDocuments] = useState<Array<{id:string;document_type:'nfce'|'nfe';number:number;series:number;status:string;environment:string;created_at:string;access_key:string|null;protocol:string|null}>>([])
  const [incomingDocuments, setIncomingDocuments] = useState<Array<{
    id:string
    nsu:string
    document_schema:string
    access_key:string|null
    issuer_name:string|null
    total:number|null
    issued_at:string|null
    situation:string|null
    event_description:string|null
  }>>([])
  const [dfeSyncState, setDfeSyncState] = useState<{
    last_nsu:string
    max_nsu:string
    has_more:boolean
    last_synced_at:string|null
  } | null>(null)
  const [company, setCompany] = useState<{
    trade_name:string
    legal_name:string
    cnpj:string
    state_registration:string|null
    tax_regime:string|null
    cep:string|null
    street:string|null
    number:string|null
    complement:string|null
    neighborhood:string|null
    city:string|null
    state_code:string|null
  } | null>(null)
  const [form, setForm] = useState({
    environment: 'homologacao',
    nfceEnabled: false,
    nfeSeries: '1',
    nfeNextNumber: '1',
    nfeCrt: '',
    nfceSeries: '1',
    nfceNextNumber: '1',
    cscId: '',
    csc: '',
    certificatePassword: '',
    uf: 'MA',
    municipalityCode: '',
    municipalityName: 'Açailândia',
    municipalRegistration: '',
  })
  const [certificateFile, setCertificateFile] = useState<File | null>(null)

  async function uploadCertificateIfSelected(storeId: string) {
    if (!supabase || !certificateFile) return
    if (!/\.(pfx|p12)$/i.test(certificateFile.name)) {
      throw new Error('O certificado deve estar no formato A1 PFX ou P12.')
    }
    if (certificateFile.size > 2 * 1024 * 1024) {
      throw new Error('O certificado excede 2 MB.')
    }
    const path = `${storeId}/${certificateFile.name}`
    const { error: uploadError } = await supabase.storage
      .from('fiscal-certificates')
      .upload(path, certificateFile, { upsert: true, contentType: certificateFile.type || 'application/x-pkcs12' })
    if (uploadError) throw new Error(uploadError.message)
    const { error: metadataError } = await supabase.rpc('save_fiscal_certificate_metadata', {
      p_path: path,
      p_filename: certificateFile.name,
      p_expires_at: null,
    })
    if (metadataError) throw new Error(metadataError.message)
    setCertificatePath(path)
    setHasCertificate(true)
  }

  async function cancelFiscalDocument(document: typeof documents[number]) {
    if (!supabase) {
      setMessage('Supabase não está configurado.')
      return
    }
    if (!document.access_key || !document.protocol) {
      setMessage('Documento não possui chave ou protocolo de autorização.')
      return
    }
    const justification = window.prompt('Justificativa do cancelamento (mínimo 15 caracteres):')
    if (!justification || justification.trim().length < 15) {
      setMessage('Justificativa inválida.')
      return
    }
    try {
      const response = await bridgeFetch('/fiscal/nfce/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chaveAcesso: document.access_key,
          protocolo: document.protocol,
          justificativa: justification.trim(),
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        setMessage(result.error || 'Cancelamento rejeitado.')
        return
      }
      const { error: documentUpdateError } = await supabase.from('fiscal_documents')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          sefaz_status: 'cancelled',
          sefaz_message: result.errorMessage || 'Cancelamento autorizado',
        })
        .eq('id', document.id)
      setMessage(documentUpdateError
        ? `A SEFAZ respondeu ao cancelamento, mas o status não foi salvo: ${documentUpdateError.message}. Confira o documento antes de tentar novamente.`
        : 'Cancelamento fiscal autorizado e registrado.')
    } catch {
      setMessage('Local Bridge indisponível para cancelar o documento.')
    }
  }

  async function testFiscalConnection() {
    setMessage('')
    try {
      if (!supabase) {
        setMessage('Supabase não está configurado.')
        return
      }
      if (!form.nfceEnabled) {
        setMessage('Ative a NFC-e e salve a configuração antes de testar.')
        return
      }
      if (!company || !form.certificatePassword || !form.cscId.trim() || !form.csc.trim()) {
        setMessage('Para testar, informe os dados da empresa, senha do certificado, CSC e identificador do CSC.')
        return
      }
      let certificateBase64 = ''
      if (certificateFile) {
        if (!/\.(pfx|p12)$/i.test(certificateFile.name)) {
          setMessage('O certificado deve estar no formato A1 PFX ou P12.')
          return
        }
        certificateBase64 = arrayBufferToBase64(await certificateFile.arrayBuffer())
      } else if (certificatePath) {
        const { data: certificateBlob, error: downloadError } = await supabase.storage
          .from('fiscal-certificates')
          .download(certificatePath)
        if (downloadError) throw new Error(downloadError.message)
        if (!certificateBlob) throw new Error('Certificado não encontrado no armazenamento.')
        certificateBase64 = arrayBufferToBase64(await certificateBlob.arrayBuffer())
      } else {
        setMessage('Selecione o certificado A1 PFX/P12.')
        return
      }
      const response = await bridgeFetch('/fiscal/nfce/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          testOnly: true,
          cnpj: company.cnpj,
          certificadoBase64: certificateBase64,
          certificadoSenha: form.certificatePassword,
          cscId: form.cscId,
          cscToken: form.csc,
          inscricaoEstadual: company.state_registration || '',
          razaoSocial: company.legal_name || company.trade_name,
          uf: form.uf,
          municipio: form.municipalityName,
          codigoMunicipio: form.municipalityCode,
          cep: company.cep || '',
          logradouro: company.street || '',
          numero: company.number || '',
          bairro: company.neighborhood || '',
          complemento: company.complement || '',
          crt: company.tax_regime === 'real' || company.tax_regime === 'presumido' ? '3' : '1',
          serie: form.nfceSeries,
          numeroNf: form.nfceNextNumber,
        }),
      })
      const result = await response.json()
      setProviderStatus(response.ok ? 'homologation_ready' : 'blocked')
      setMessage(response.ok
        ? 'Conexão fiscal testada. Ainda é necessário validar uma emissão em homologação.'
        : result.error || 'Conexão fiscal não autorizada.')
    } catch (error) {
      setProviderStatus('blocked')
      setMessage(error instanceof Error ? error.message : 'Local Bridge fiscal indisponível.')
    }
  }

  async function testNfeConnection() {
    setMessage('')
    setNfeConnectionStatus('not_tested')
    try {
      if (!supabase || !company) {
        setMessage('Configure os dados da empresa antes de testar a NF-e.')
        return
      }
      const missingFields = getNfeConnectionMissingFields()
      if (missingFields.length) {
        setMessage(`Complete estes dados antes de testar: ${missingFields.join(', ')}.`)
        return
      }
      let certificateBase64 = ''
      if (certificateFile) {
        certificateBase64 = arrayBufferToBase64(await certificateFile.arrayBuffer())
      } else if (certificatePath) {
        const { data: certificateBlob, error: downloadError } = await supabase.storage
          .from('fiscal-certificates')
          .download(certificatePath)
        if (downloadError) throw new Error(downloadError.message)
        if (!certificateBlob) throw new Error('Certificado não encontrado no armazenamento.')
        certificateBase64 = arrayBufferToBase64(await certificateBlob.arrayBuffer())
      } else {
        setMessage('Selecione o certificado A1 PFX/P12.')
        return
      }
      const response = await bridgeFetch('/fiscal/nfe/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          environment: 'homologacao',
          cnpj: company.cnpj,
          inscricaoEstadual: company.state_registration || '',
          razaoSocial: company.legal_name || company.trade_name,
          uf: form.uf,
          municipio: form.municipalityName,
          codigoMunicipio: form.municipalityCode,
          cep: company.cep || '',
          logradouro: company.street || '',
          numero: company.number || '',
          bairro: company.neighborhood || '',
          complemento: company.complement || '',
          crt: form.nfeCrt,
          serie: form.nfeSeries,
          numeroNf: Number(form.nfeNextNumber),
          certificadoBase64: certificateBase64,
          certificadoSenha: form.certificatePassword,
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        setMessage(result.error || 'Não foi possível conectar à SEFAZ.')
        return
      }
      setNfeConnectionStatus('status_service_responded')
      setMessage(`O endpoint de status configurado respondeu: ${result.message || 'consulta concluída.'} Isso não confirma autorização de NF-e nem habilita emissão.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Local Bridge fiscal indisponível.')
    }
  }

  async function syncIncomingNfe() {
    if (!supabase || !company) {
      setMessage('Configure os dados da empresa antes de sincronizar documentos.')
      return
    }
    if (form.uf !== 'MA') {
      setMessage('A sincronização DF-e está configurada somente para o Maranhão (MA).')
      return
    }
    if (!form.certificatePassword) {
      setMessage('Informe a senha do certificado A1 para sincronizar. Por segurança, ela não é recuperada do Vault.')
      return
    }

    const { data: membership, error: membershipError } = await supabase
      .from('store_members')
      .select('store_id,role')
      .limit(1)
      .maybeSingle()
    if (membershipError) {
      setMessage(membershipError.message)
      return
    }
    if (!membership || membership.role !== 'owner') {
      setMessage('Somente o proprietário pode sincronizar documentos fiscais.')
      return
    }

    let certificateBase64 = ''
    let completedPages = 0
    let importedCount = 0
    try {
      if (certificateFile) {
        if (!/\.(pfx|p12)$/i.test(certificateFile.name) || certificateFile.size > 2 * 1024 * 1024) {
          throw new Error('Selecione um certificado A1 PFX/P12 de até 2 MB.')
        }
        certificateBase64 = arrayBufferToBase64(await certificateFile.arrayBuffer())
      } else if (certificatePath) {
        const { data: certificateBlob, error: downloadError } = await supabase.storage
          .from('fiscal-certificates')
          .download(certificatePath)
        if (downloadError) throw new Error(downloadError.message)
        if (!certificateBlob) throw new Error('Certificado não encontrado no armazenamento.')
        if (certificateBlob.size > 2 * 1024 * 1024) throw new Error('O certificado excede 2 MB.')
        certificateBase64 = arrayBufferToBase64(await certificateBlob.arrayBuffer())
      } else {
        throw new Error('Selecione ou salve o certificado A1 antes de sincronizar.')
      }

      const { data: syncState, error: syncStateError } = await supabase
        .from('fiscal_dfe_sync_state')
        .select('last_nsu,max_nsu,has_more,last_synced_at')
        .eq('store_id', membership.store_id)
        .eq('environment', 'homologacao')
        .maybeSingle()
      if (syncStateError) {
        throw new Error('Aplique a migration 016 para habilitar a sincronização DF-e.')
      }
      if (syncState?.last_synced_at && !syncState.has_more) {
        const lastSyncTime = Date.parse(syncState.last_synced_at)
        if (Number.isFinite(lastSyncTime) && Date.now() - lastSyncTime < 60 * 60 * 1000) {
          throw new Error('A SEFAZ limita consultas sem documentos; tente novamente após 1 hora.')
        }
      }

      setSaving(true)
      setMessage('Conectando à distribuição DF-e da SEFAZ em homologação...')
      let lastNsu = syncState?.last_nsu || '000000000000000'
      let pages = 0
      let hasMore = false
      do {
        const response = await bridgeFetch('/fiscal/nfe/distribute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            environment: 'homologacao',
            cnpj: company.cnpj,
            uf: form.uf,
            certificadoBase64: certificateBase64,
            certificadoSenha: form.certificatePassword,
            ultNSU: lastNsu,
          }),
        })
        const result = await response.json() as Record<string, unknown>
        if (!response.ok || result.success !== true) {
          throw new Error(typeof result.error === 'string' ? result.error : 'A SEFAZ não retornou documentos.')
        }
        if (
          !Array.isArray(result.itens) ||
          typeof result.ultNSU !== 'string' ||
          !/^\d{15}$/.test(result.ultNSU) ||
          typeof result.maxNSU !== 'string' ||
          !/^\d{15}$/.test(result.maxNSU) ||
          typeof result.temMais !== 'boolean'
        ) {
          throw new Error('Resposta da distribuição DF-e em formato inválido; o cursor não foi atualizado.')
        }

        const { data: inserted, error: saveError } = await supabase.rpc('store_incoming_nfe_distribution', {
          p_environment: 'homologacao',
          p_ult_nsu: result.ultNSU,
          p_max_nsu: result.maxNSU,
          p_tem_mais: result.temMais,
          p_items: result.itens,
        })
        if (saveError) throw new Error(saveError.message)

        importedCount += Number(inserted || 0)
        pages += 1
        completedPages = pages
        lastNsu = result.ultNSU
        hasMore = result.temMais
        setMessage(`Sincronizando página ${pages}; ${importedCount} documento(s) novo(s) salvo(s)...`)
      } while (hasMore && pages < 10)

      const [{ data: refreshedState, error: refreshedStateError }, { data: refreshedDocuments, error: documentsError }] = await Promise.all([
        supabase.from('fiscal_dfe_sync_state')
          .select('last_nsu,max_nsu,has_more,last_synced_at')
          .eq('store_id', membership.store_id)
          .eq('environment', 'homologacao')
          .maybeSingle(),
        supabase.from('incoming_fiscal_documents')
          .select('id,nsu,document_schema,access_key,issuer_name,total,issued_at,situation,event_description')
          .eq('environment', 'homologacao')
          .order('nsu', { ascending: false })
          .limit(20),
      ])
      if (refreshedStateError) throw new Error(refreshedStateError.message)
      if (documentsError) throw new Error(documentsError.message)
      setDfeSyncState(refreshedState)
      setIncomingDocuments((refreshedDocuments || []) as typeof incomingDocuments)
      setMessage(hasMore
        ? `Sincronização parcial: ${importedCount} documento(s) novo(s) em ${pages} páginas. Há mais documentos; sincronize novamente para continuar.`
        : importedCount
          ? `${importedCount} documento(s) fiscal(is) novo(s) sincronizado(s) em homologação.`
          : 'Sincronização concluída; não havia novas NF-e disponíveis em homologação.')
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Não foi possível sincronizar documentos da SEFAZ.'
      setMessage(completedPages
        ? `Sincronização interrompida após salvar ${importedCount} documento(s) em ${completedPages} página(s): ${errorMessage}`
        : errorMessage)
    } finally {
      setSaving(false)
      setForm(current => ({ ...current, certificatePassword: '' }))
    }
  }

  function getNfeConnectionMissingFields() {
    const missing: string[] = []
    if (!company) return ['dados cadastrais da empresa']
    if (!/^\d{14}$/.test((company.cnpj || '').replace(/\D/g, ''))) missing.push('CNPJ válido')
    if (!(company.legal_name || company.trade_name)?.trim()) missing.push('razão social')
    if (!company.street?.trim()) missing.push('logradouro')
    if (!company.number?.trim()) missing.push('número do endereço')
    if (!company.neighborhood?.trim()) missing.push('bairro')
    if (!/^\d{8}$/.test((company.cep || '').replace(/\D/g, ''))) missing.push('CEP com 8 dígitos')
    if (!form.municipalityName.trim()) missing.push('município')
    if (!/^\d{7}$/.test(form.municipalityCode.trim())) missing.push('código IBGE do município com 7 dígitos')
    if (form.uf !== 'MA') missing.push('UF MA')
    if (company.tax_regime === 'mei') missing.push('provedor compatível com CRT 4 do MEI')
    else if (!['1', '2', '3'].includes(form.nfeCrt)) missing.push('CRT confirmado pelo contador')
    if (!/^\d{1,3}$/.test(form.nfeSeries) || Number(form.nfeSeries) < 1) missing.push('série NF-e entre 1 e 999')
    if (!/^\d+$/.test(form.nfeNextNumber) || Number(form.nfeNextNumber) < 1) missing.push('próximo número NF-e')
    if (!certificateFile && !certificatePath) missing.push('certificado A1 PFX/P12')
    if (certificateFile && !/\.(pfx|p12)$/i.test(certificateFile.name)) missing.push('certificado no formato PFX/P12')
    if (certificateFile && certificateFile.size > 2 * 1024 * 1024) missing.push('certificado A1 de até 2 MB')
    if (!form.certificatePassword) missing.push('senha do certificado')
    return missing
  }

  useEffect(() => {
    if (!supabase) return
    async function load() {
      setLoading(true)
      const { data: storeId, error: storeError } = await supabase!.rpc('current_store_id')
      if (storeError || !storeId) {
        setLoading(false)
        return
      }
      const [{ data: store }, { data: fiscal }] = await Promise.all([
        supabase!.from('stores').select('trade_name,legal_name,cnpj,state_registration,tax_regime,cep:postal_code,street,number,complement,neighborhood,city,state_code').eq('id', storeId).maybeSingle(),
        supabase!.from('fiscal_configurations').select('*').eq('store_id', storeId).maybeSingle(),
      ])
      const { data: fiscalDocuments } = await supabase!
        .from('fiscal_documents')
        .select('id,document_type,number,series,status,environment,created_at,access_key,protocol')
        .order('created_at', { ascending: false })
        .limit(10)
      const [dfeStateResult, incomingDocumentsResult] = await Promise.all([
        supabase!.from('fiscal_dfe_sync_state')
          .select('last_nsu,max_nsu,has_more,last_synced_at')
          .eq('store_id', storeId)
          .eq('environment', 'homologacao')
          .maybeSingle(),
        supabase!.from('incoming_fiscal_documents')
          .select('id,nsu,document_schema,access_key,issuer_name,total,issued_at,situation,event_description')
          .eq('environment', 'homologacao')
          .order('nsu', { ascending: false })
          .limit(20),
      ])
      setCompany(store as typeof company)
      if (dfeStateResult.error || incomingDocumentsResult.error) {
        setMessage('Aplique a migration 016 para habilitar o armazenamento seguro da sincronização DF-e.')
      } else {
        setDfeSyncState(dfeStateResult.data)
        setIncomingDocuments((incomingDocumentsResult.data || []) as typeof incomingDocuments)
      }
      if (fiscal) {
        setHasCertificate(Boolean(fiscal.certificate_path))
        setCertificatePath(fiscal.certificate_path || '')
        setHasCsc(Boolean(fiscal.csc_secret_id))
        setProviderStatus(fiscal.provider_status || 'blocked')
        setForm({
          environment: fiscal.environment || 'homologacao',
          nfceEnabled: Boolean(fiscal.nfce_enabled),
          nfeSeries: String(fiscal.nfe_series || 1),
          nfeNextNumber: String(fiscal.nfe_next_number || 1),
          nfeCrt: fiscal.nfe_crt || (store?.tax_regime === 'real' || store?.tax_regime === 'presumido' ? '3' : ''),
          nfceSeries: String(fiscal.nfce_series || 1),
          nfceNextNumber: String(fiscal.nfce_next_number || 1),
          cscId: fiscal.csc_id || '',
          csc: '',
          certificatePassword: '',
          uf: fiscal.uf || 'MA',
          municipalityCode: fiscal.ibge_municipality_code || '',
          municipalityName: store?.city || 'Açailândia',
          municipalRegistration: fiscal.municipal_registration || '',
        })
      }
      setDocuments((fiscalDocuments || []) as Array<{id:string;document_type:'nfce'|'nfe';number:number;series:number;status:string;environment:string;created_at:string;access_key:string|null;protocol:string|null}>)
      void bridgeFetch('/fiscal/status')
        .then(response => response.ok ? response.json() : Promise.reject())
        .then((status: Record<string, unknown>) => {
          setBridgeFiscalStatus(status)
        })
        .catch(() => setBridgeFiscalStatus({ status: 'bridge_offline' }))
      setLoading(false)
    }
    void load()
  }, [])

  async function saveNfce(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setMessage('')
    const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
    if (storeError || !storeId) {
      setMessage('Estabelecimento não encontrado.')
      setSaving(false)
      return
    }
    if (fiscalTab === 'nfce' && form.nfceEnabled && (!form.cscId.trim() || (!form.csc.trim() && !hasCsc))) {
      setMessage('NFC-e exige CSC e identificador do CSC.')
      setSaving(false)
      return
    }
    if (fiscalTab === 'nfce' && form.nfceEnabled && (!form.uf.trim() || !/^\d{7}$/.test(form.municipalityCode.trim()))) {
      setMessage('NFC-e exige UF e código municipal IBGE com 7 dígitos.')
      setSaving(false)
      return
    }
    if (fiscalTab === 'nfce' && form.nfceEnabled && !hasCertificate && !certificateFile) {
      setMessage(`${fiscalTab === 'nfce' ? 'NFC-e' : 'NF-e'} exige certificado A1 PFX/P12.`)
      setSaving(false)
      return
    }
    if (certificateFile && !/\.(pfx|p12)$/i.test(certificateFile.name)) {
      setMessage('O certificado deve estar no formato A1 PFX ou P12.')
      setSaving(false)
      return
    }
    if (certificateFile && certificateFile.size > 2 * 1024 * 1024) {
      setMessage('O certificado excede 2 MB.')
      setSaving(false)
      return
    }
    const { error } = fiscalTab === 'nfce'
      ? await supabase.rpc('save_nfce_configuration', {
          p_environment: form.environment,
          p_enabled: form.nfceEnabled,
          p_uf: form.uf,
          p_ibge_municipality_code: form.municipalityCode,
          p_municipal_registration: form.municipalRegistration,
          p_nfce_series: Number(form.nfceSeries),
          p_nfce_next_number: Number(form.nfceNextNumber),
          p_csc_id: form.cscId || null,
          p_csc: form.csc || null,
          p_certificate_password: form.certificatePassword || null,
        })
      : await supabase.rpc('save_fiscal_configuration', {
          p_environment: form.environment,
          p_nfe_enabled: false,
          p_nfce_enabled: form.nfceEnabled,
          p_nfe_series: Number(form.nfeSeries),
          p_nfe_next_number: Number(form.nfeNextNumber),
          p_nfce_series: Number(form.nfceSeries),
          p_nfce_next_number: Number(form.nfceNextNumber),
          p_csc: form.csc || null,
          p_csc_id: form.cscId || null,
          p_certificate_password: form.certificatePassword || null,
        })
    if (error) {
      setMessage(error.message)
      setSaving(false)
      return
    }
    try {
      await uploadCertificateIfSelected(storeId)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível salvar o certificado.')
      setSaving(false)
      return
    }
    const selectedCertificate = certificateFile
    setCertificateFile(null)
    setForm(current => ({ ...current, csc: '', certificatePassword: '' }))
    if (selectedCertificate) setHasCertificate(true)
    setMessage('Configuração fiscal salva. Testando conexão automática...')

    if (fiscalTab === 'nfce' && form.nfceEnabled) {
      setMessage('Configuração salva. Testando conexão automática...')
      try {
        let certificateBase64 = ''
        if (selectedCertificate) {
          certificateBase64 = arrayBufferToBase64(await selectedCertificate.arrayBuffer())
        } else if (certificatePath) {
          const { data: certificateBlob, error: downloadError } = await supabase.storage
            .from('fiscal-certificates')
            .download(certificatePath)
          if (downloadError) throw new Error(downloadError.message)
          if (certificateBlob) certificateBase64 = arrayBufferToBase64(await certificateBlob.arrayBuffer())
        }
        const bridgeResponse = await bridgeFetch('/fiscal/nfce/authorize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            testOnly: true,
            cnpj: company?.cnpj,
            certificadoBase64: certificateBase64,
            certificadoSenha: form.certificatePassword,
            cscId: form.cscId,
            cscToken: form.csc,
            inscricaoEstadual: company?.state_registration || '',
            razaoSocial: company?.legal_name || company?.trade_name,
            uf: form.uf,
            municipalityCode: form.municipalityCode,
            municipio: form.municipalityName,
            codigoMunicipio: form.municipalityCode,
            cep: company?.cep || '',
            logradouro: company?.street || '',
            numero: company?.number || '',
            bairro: company?.neighborhood || '',
            complemento: company?.complement || '',
            crt: company?.tax_regime === 'real' || company?.tax_regime === 'presumido' ? '3' : '1',
            serie: form.nfceSeries,
            numeroNf: form.nfceNextNumber,
          }),
        })
        const bridgeResult = await bridgeResponse.json()
        const status = bridgeResponse.ok ? 'homologation_ready' : 'blocked'
        setProviderStatus(status)
        await supabase.rpc('set_fiscal_provider_status', {
          p_provider: 'open_source',
          p_status: status,
          p_status_message: bridgeResult.error || (status === 'homologation_ready'
            ? 'Conexão fiscal preparada'
            : 'Homologação pendente'),
        })
        setMessage(status === 'homologation_ready'
          ? 'Configuração pronta para homologação.'
          : `Configuração salva. ${bridgeResult.error || 'Homologação pendente.'}`)
      } catch {
        setProviderStatus('blocked')
        await supabase.rpc('set_fiscal_provider_status', {
          p_provider: 'open_source',
          p_status: 'blocked',
          p_status_message: 'Local Bridge fiscal indisponível',
        })
        setMessage('Configuração salva, mas o Local Bridge fiscal não está disponível.')
      }
    } else if (fiscalTab === 'nfce') {
      setProviderStatus('configured')
      await supabase.rpc('set_fiscal_provider_status', {
        p_provider: 'open_source',
        p_status: 'configured',
        p_status_message: 'Configuração NFC-e desativada',
      })
      setMessage('Configuração NFC-e salva em ambiente de homologação.')
    } else {
      setMessage('Configuração NF-e salva em ambiente de homologação.')
    }
    setSaving(false)
  }

  async function saveNfe(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setMessage('')
    const { data: membership } = await supabase.from('store_members').select('store_id').limit(1).maybeSingle()
    if (!membership) {
      setMessage('Estabelecimento não encontrado.')
      setSaving(false)
      return
    }
    const missingFields = getNfeConnectionMissingFields()
    if (missingFields.length) {
      setMessage(`Complete estes dados antes de salvar: ${missingFields.join(', ')}.`)
      setSaving(false)
      return
    }

    try {
      await uploadCertificateIfSelected(membership.store_id)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível salvar o certificado.')
      setSaving(false)
      return
    }

    const { error } = await supabase.rpc('save_nfe_connection_profile', {
      p_crt: form.nfeCrt,
      p_series: Number(form.nfeSeries),
      p_next_number: Number(form.nfeNextNumber),
      p_uf: form.uf,
      p_ibge_municipality_code: form.municipalityCode,
      p_certificate_password: form.certificatePassword,
    })
    if (error) {
      setMessage(`Certificado enviado, mas a configuração NF-e não foi salva: ${error.message}`)
      setSaving(false)
      return
    }

    if (certificateFile) setCertificateFile(null)
    setNfeConnectionStatus('not_tested')
    setMessage('Configuração NF-e salva em homologação. Agora teste o serviço de status da SEFAZ.')
    setSaving(false)
  }

  if (loading) return <><div className="title-row"><div><h1>Integração Fiscal</h1></div></div><section className="panel placeholder"><Settings size={38}/><p>Carregando configuração...</p></section></>
  const nfeMissingFields = getNfeConnectionMissingFields()
  const displayedDocuments = documents.filter(document => document.document_type === 'nfe')
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><CreditCard size={21}/></span><div><h1>Integração Fiscal</h1><p>Configuração individual da empresa</p></div></div></div>
      <div className="fiscal-tabs" role="tablist" aria-label="Tipo de documento fiscal">
        <button type="button" role="tab" id="nfe-tab" aria-controls="fiscal-settings-panel" aria-selected={fiscalTab === 'nfe'} className={fiscalTab === 'nfe' ? 'active' : ''} onClick={() => { setFiscalTab('nfe'); setMessage('') }}>NF-e 55 — sem CSC</button>
      </div>
      <form className="panel fiscal-panel" id="fiscal-settings-panel" role="tabpanel" aria-labelledby={`${fiscalTab}-tab`} onSubmit={fiscalTab === 'nfe' ? saveNfe : saveNfce}>
        <div className="fiscal-company">
          <span>Empresa</span>
          <strong>{company?.trade_name || company?.legal_name || '-'}</strong>
          <small>CNPJ {company?.cnpj || '-'} • IE {company?.state_registration || 'Não informado'} • {company?.tax_regime || '-'}</small>
        </div>
        <div className="fiscal-shared-fields">
          <div className="form-grid fiscal-grid">
          <label>Ambiente<select value={form.environment} onChange={e => setForm({...form,environment:e.target.value})}><option value="homologacao">Homologação</option><option value="producao" disabled>Produção (bloqueada)</option></select></label>
          <label>UF<input value={form.uf} maxLength={2} onChange={e => setForm({...form,uf:e.target.value.toUpperCase()})} placeholder="MA" /></label>
          <label>Código IBGE do município<input value={form.municipalityCode} onChange={e => setForm({...form,municipalityCode:onlyDigits(e.target.value)})} placeholder="7 dígitos" maxLength={7} /></label>
          <label>Nome do município<input value={form.municipalityName} onChange={e => setForm({...form,municipalityName:e.target.value})} placeholder="Ex.: Açailândia" /></label>
          <label>Certificado digital A1<input type="file" accept=".pfx,.p12" onChange={e => setCertificateFile(e.target.files?.[0] || null)} /></label>
          <label>Senha do certificado A1<input type="password" value={form.certificatePassword} onChange={e => setForm({...form,certificatePassword:e.target.value})} placeholder="Senha do arquivo PFX/P12" /></label>
          </div>
          <small className="fiscal-shared-hint">Este fluxo usa somente NF-e modelo 55; CSC não é utilizado. A emissão de NFC-e não está habilitada neste perfil.</small>
        </div>
        {fiscalTab === 'nfe' ? (
          <section className="nfe-connection">
            <h2>NF-e modelo 55 — conexão com a SEFAZ</h2>
            <p>O teste consulta o serviço de status em homologação. Não transmite nem autoriza uma nota. CSC não é necessário.</p>
            <div className="form-grid fiscal-grid">
              <label>CRT NF-e (confirme com o contador)
                <select value={form.nfeCrt} onChange={e => setForm({...form,nfeCrt:e.target.value})}>
                  <option value="">Selecione</option>
                  <option value="1">1 — Simples Nacional</option>
                  <option value="2">2 — Simples Nacional, excesso de sublimite</option>
                  <option value="3">3 — Regime normal</option>
                </select>
              </label>
              <label>Série NF-e<input type="number" min="1" max="999" value={form.nfeSeries} onChange={e => setForm({...form,nfeSeries:e.target.value})}/></label>
              <label>Próximo número NF-e<input type="number" min="1" value={form.nfeNextNumber} onChange={e => setForm({...form,nfeNextNumber:e.target.value})}/></label>
            </div>
            <div className="nfe-required-fields">
              <strong>{nfeMissingFields.length ? 'Pendências para conectar' : 'Dados básicos preenchidos'}</strong>
              {nfeMissingFields.length > 0 && <ul>{nfeMissingFields.map(field => <li key={field}>{field}</li>)}</ul>}
              <small>Razão social, CNPJ e endereço vêm do cadastro da empresa em Configurações. O certificado precisa ser A1 válido e corresponder ao CNPJ.</small>
            </div>
            <div className="nfe-connection-actions">
              <button type="button" disabled={saving || nfeMissingFields.length > 0} onClick={() => void testNfeConnection()}>Testar serviço de status (homologação)</button>
              <span>Status: {nfeConnectionStatus === 'status_service_responded' ? 'respondeu ao teste' : 'não testado'}</span>
            </div>
          </section>
        ) : (
          <section className="nfce-setup">
            <h2>NFC-e modelo 65</h2>
            <p>A NFC-e usa CSC e configuração própria. Estes campos não são usados pela NF-e.</p>
            <div className="form-grid fiscal-grid">
          <label>Identificador CSC<input value={form.cscId} onChange={e => setForm({...form,cscId:e.target.value})} placeholder="Ex.: 000001" /></label>
          <label>CSC<input type="password" value={form.csc} onChange={e => setForm({...form,csc:e.target.value})} placeholder="Deixe vazio para manter" /></label>
          <label>Série NFC-e<input type="number" min="1" value={form.nfceSeries} onChange={e => setForm({...form,nfceSeries:e.target.value})}/></label>
          <label>Próxima NFC-e<input type="number" min="1" value={form.nfceNextNumber} onChange={e => setForm({...form,nfceNextNumber:e.target.value})}/></label>
          <label className="check-label"><input type="checkbox" checked={form.nfceEnabled} onChange={e => setForm({...form,nfceEnabled:e.target.checked})}/> Emitir NFC-e</label>
            </div>
          </section>
        )}
        {message && <div className="auth-message">{message}</div>}
        <button className="auth-submit fiscal-save" disabled={saving}>{saving ? 'Salvando...' : `Salvar configuração ${fiscalTab === 'nfe' ? 'NF-e' : 'NFC-e'}`}</button>
        {fiscalTab === 'nfce' && <>
        <div className="fiscal-warning">Produção bloqueada até concluir e validar a homologação.</div>
        <div className="fiscal-provider">
          <div>
            <strong>Conexão SEFAZ — NFC-e</strong>
            <small>Status: {providerStatus === 'blocked' ? 'Bloqueada — credenciais pendentes' : providerStatus}</small>
            {bridgeFiscalStatus?.status === 'bridge_offline' && <small>Local Bridge não está disponível neste computador.</small>}
          </div>
          <button type="button" onClick={() => void testFiscalConnection()}>Testar conexão fiscal</button>
        </div>
        </>}
        <div className="fiscal-documents">
          <h2>Documentos fiscais recentes</h2>
          {displayedDocuments.length === 0 ? (
            <p>Nenhum documento fiscal gerado.</p>
          ) : (
            <table>
              <thead><tr><th>Documento</th><th>Série/Número</th><th>Ambiente</th><th>Status</th><th>Ação</th></tr></thead>
              <tbody>{displayedDocuments.map(document => (
                <tr key={document.id}>
                  <td>{document.document_type === 'nfe' ? 'NF-e' : 'NFC-e'}</td>
                  <td>{document.series}/{document.number}</td>
                  <td>{document.environment}</td>
                  <td>{document.status}</td>
                  <td>{document.document_type === 'nfce' && document.status === 'authorized' ? <button type="button" onClick={() => void cancelFiscalDocument(document)}>Cancelar</button> : '-'}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </form>
      {fiscalTab === 'nfe' && <>
        <section className="panel fiscal-documents incoming-nfe-sync" aria-labelledby="incoming-nfe-title">
          <h2 id="incoming-nfe-title">NF-e recebidas de fornecedores</h2>
          <p>Consulta a distribuição DF-e da SEFAZ em homologação. Os XMLs recebidos ficam salvos para conferência; não lançam compras nem alteram o estoque automaticamente.</p>
          <div className="nfe-connection-actions">
            <button type="button" disabled={saving} onClick={() => void syncIncomingNfe()}>
              {saving ? 'Sincronizando...' : 'Sincronizar NF-e recebidas'}
            </button>
            <span>
              {dfeSyncState
                ? `NSU ${dfeSyncState.last_nsu} de ${dfeSyncState.max_nsu}${dfeSyncState.has_more ? ' — há mais documentos' : ''}`
                : 'Ainda não sincronizado'}
            </span>
          </div>
          {dfeSyncState?.last_synced_at && <small>Última consulta: {new Date(dfeSyncState.last_synced_at).toLocaleString('pt-BR')}</small>}
          {incomingDocuments.length === 0 ? (
            <p>Nenhuma NF-e recebida armazenada.</p>
          ) : (
            <table>
              <thead><tr><th>Emitente</th><th>Documento</th><th>Data</th><th>Total</th><th>Situação</th></tr></thead>
              <tbody>{incomingDocuments.map(document => (
                <tr key={document.id}>
                  <td>{document.issuer_name || 'Emitente não identificado'}</td>
                  <td>{document.document_schema}{document.access_key ? ` • ${document.access_key}` : ''}</td>
                  <td>{document.issued_at ? new Date(document.issued_at).toLocaleDateString('pt-BR') : '-'}</td>
                  <td>{document.total === null ? '-' : Number(document.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</td>
                  <td>{document.event_description || document.situation || '-'}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </section>
        <section className="panel nfe-readiness" aria-labelledby="nfe-readiness-title">
          <h2 id="nfe-readiness-title">NF-e modelo 55 — prioridade de integração</h2>
          <p>NF-e 55 não usa CSC. Confirme com a contabilidade e a SEFAZ-MA se este modelo atende às vendas de balcão da loja. A emissão permanece bloqueada até a geração tributária e a autorização real serem validadas.</p>
          <strong>Bloqueios verificados</strong>
          <ul>
            <li>O gerador fiscal instalado fixa CST 07 para PIS/COFINS e informa totais de ICMS zerados; ele nao e seguro para emitir NF-e.</li>
            <li>O cadastro fiscal dos produtos ainda nao guarda toda a tributacao por item; esses dados devem ser definidos pelo responsavel fiscal da empresa.</li>
            <li>O cadastro atual de clientes guarda nome e telefone, sem dados fiscais e endereco do destinatario quando forem exigidos.</li>
            <li>Consultar o status da SEFAZ nao valida o XML fiscal nem comprova a autorizacao de uma NF-e completa.</li>
            <li>O provider direciona MA ao SVRS por fallback; essa rota ainda precisa de conferencia em fonte oficial atualizada.</li>
          </ul>
          <p className="nfe-next-step">A proxima etapa e validar com o contador os dados fiscais por produto e por operacao, completar o cadastro de destinatarios e substituir/ajustar o gerador antes de habilitar qualquer transmissao. Use homologacao; nao envie certificado ou senha pelo chat.</p>
        </section>
      </>}
    </>
  )
}

function StockPage() {
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  async function loadStock() {
    if (!supabase) return
    setLoading(true)
    const { data } = await supabase.from('products').select('*,categories(name)').order('name')
    setProducts((data || []) as Product[])
    setLoading(false)
  }
  useEffect(() => {
    void loadStock()
  }, [])
  async function adjustStock(product: Product) {
    if (!supabase) return
    const raw = window.prompt(
      `Novo estoque para "${product.name}". Digite o valor atual desejado.`,
      String(product.stock),
    )
    if (raw === null || raw.trim() === '') return
    const newStock = Number(raw)
    if (!Number.isFinite(newStock) || newStock < 0) {
      window.alert('Informe um estoque válido maior ou igual a zero.')
      return
    }
    const difference = newStock - Number(product.stock)
    if (difference === 0) return
    const { error } = await supabase.rpc('adjust_product_stock', {
      p_product_id: product.id,
      p_quantity: difference,
      p_reason: 'Ajuste manual de estoque',
    })
    if (error) window.alert(error.message)
    else await loadStock()
  }
  return <><div className="title-row"><div><span className="title-icon"><Warehouse size={21}/></span><div><h1>Estoque</h1><p>Posição atual dos produtos</p></div></div><button className="period" onClick={()=>void loadStock()}><Settings size={14}/> Atualizar</button></div><section className="panel report-panel"><table><thead><tr><th>Produto</th><th>Categoria</th><th>Estoque</th><th>Mínimo</th><th>Situação</th><th>Ação</th></tr></thead><tbody>{loading ? <tr><td colSpan={6}>Carregando...</td></tr> : products.map(product => <tr key={product.id}><td>{product.name}</td><td>{product.categories?.name || '-'}</td><td>{Number(product.stock).toLocaleString('pt-BR')}</td><td>{Number(product.minimum_stock).toLocaleString('pt-BR')}</td><td><span className={`status ${Number(product.stock) <= Number(product.minimum_stock) ? 'low' : 'active'}`}>{Number(product.stock) <= Number(product.minimum_stock) ? 'Baixo' : 'Normal'}</span></td><td><button className="table-action" onClick={()=>void adjustStock(product)} title="Ajustar estoque"><Edit3 size={15}/></button></td></tr>)}</tbody></table>{!loading && products.length === 0 && <div className="table-empty">Nenhum produto cadastrado.</div>}</section></>
}

function ReportsPage() {
  const [sales, setSales] = useState<Array<{id:string;number:string;total:number;created_at:string}>>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!supabase) return
    void supabase.from('sales').select('id,number,total,created_at').eq('status','completed').order('created_at',{ascending:false}).then(({ data }) => {
      setSales((data || []) as Array<{id:string;number:string;total:number;created_at:string}>)
      setLoading(false)
    })
  }, [])
  const total = sales.reduce((sum, sale) => sum + Number(sale.total), 0)
  function exportSales() {
    const header = 'numero,data,total\n'
    const lines = sales.map(sale => `${sale.number},${sale.created_at},${sale.total}`).join('\n')
    const blob = new Blob([header + lines], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'vendas.csv'
    link.click()
    URL.revokeObjectURL(url)
  }
  return <><div className="title-row"><div><span className="title-icon"><BarChart3 size={21}/></span><div><h1>Relatórios</h1><p>Vendas realizadas</p></div></div><button className="period" onClick={exportSales}><Download size={14}/> Exportar CSV</button></div><section className="panel report-panel"><div className="report-summary"><span>Total vendido</span><strong>{total.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</strong><small>{sales.length} venda(s)</small></div><table><thead><tr><th>Venda</th><th>Data</th><th>Total</th></tr></thead><tbody>{loading ? <tr><td colSpan={3}>Carregando...</td></tr> : sales.map(sale => <tr key={sale.id}><td>{sale.number}</td><td>{new Date(sale.created_at).toLocaleString('pt-BR')}</td><td>{Number(sale.total).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td></tr>)}</tbody></table>{!loading && sales.length === 0 && <div className="table-empty">Nenhuma venda encontrada.</div>}</section></>
}

function Placeholder({ page, setPage }: { page: Page; setPage: (page: Page) => void }) {
  if (page === 'Ajuda') {
    return (
      <>
        <div className="title-row"><div><span className="title-icon"><Users size={21}/></span><div><h1>Ajuda</h1><p>Suporte e atendimento</p></div></div></div>
        <section className="panel support-panel">
          <div className="support-icon"><Users size={38}/></div>
          <h2>Precisa de ajuda?</h2>
          <p>Entre em contato com o suporte pelo WhatsApp.</p>
          <a className="support-button" href="https://wa.me/5599992137551" target="_blank" rel="noreferrer">
            <Bell size={16}/> Entrar em contato: +55 99 99213-7551
          </a>
        </section>
      </>
    )
  }

  return (
    <>
      <div className="title-row"><div><span className="title-icon"><Settings size={21}/></span><div><h1>Configurações</h1><p>Configurações gerais da loja</p></div></div></div>
      <div className="settings-grid">
        <section className="panel settings-card">
          <span className="settings-icon"><Settings size={22}/></span>
          <div><h2>Dados da loja</h2><p>Nome, contato e endereço do estabelecimento.</p></div>
          <button disabled>Em breve</button>
        </section>
        <section className="panel settings-card">
          <span className="settings-icon"><Users size={22}/></span>
          <div><h2>Usuários e permissões</h2><p>Controle de administradores e operadores.</p></div>
          <button disabled>Em breve</button>
        </section>
        <section className="panel settings-card">
          <span className="settings-icon"><Printer size={22}/></span>
          <div><h2>Equipamentos</h2><p>Leitor, impressora e balança.</p></div>
          <button onClick={() => setPage('Equipamentos')}>Gerenciar</button>
        </section>
        <section className="panel settings-card">
          <span className="settings-icon"><CreditCard size={22}/></span>
          <div><h2>Pagamentos</h2><p>Dinheiro, cartão e Pix.</p></div>
          <button disabled>Em breve</button>
        </section>
        <section className="panel settings-card">
          <span className="settings-icon"><CreditCard size={22}/></span>
          <div><h2>Integração Fiscal</h2><p>CNPJ, certificado, CSC e ambiente fiscal.</p></div>
          <button onClick={() => setPage('Integração Fiscal')}>Configurar</button>
        </section>
      </div>
    </>
  )
}

async function downloadTemplate() {
  const columns = ['codigo_barras','nome','descricao','marca','categoria','unidade','preco_custo','preco_venda','estoque_inicial','estoque_minimo','produto_pesavel','ncm','cest','cfop','cst_csosn']
  const xlsx = await writeXlsxFile(
    [[...columns], ['7891000000001','Produto exemplo','','Marca','Categoria','UN','0','0','0','0','0','','','','']],
    { sheet: 'Produtos', columns: columns.map(() => ({ width: 18 })) },
  )
  await xlsx.toFile('modelo_produtos.xlsx')
}

function parseProductImportResult(value: unknown): {
  importedRows: number
  skippedRows: number
  errorRows: Array<{ row: number; reason: string }>
} | null {
  if (!value || typeof value !== 'object') return null
  const result = value as Record<string, unknown>
  if (
    typeof result.imported_rows !== 'number' ||
    !Number.isInteger(result.imported_rows) ||
    typeof result.skipped_rows !== 'number' ||
    !Number.isInteger(result.skipped_rows) ||
    typeof result.error_rows !== 'number' ||
    !Number.isInteger(result.error_rows) ||
    !Array.isArray(result.errors)
  ) return null
  const errorRows = result.errors.flatMap((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return []
    const error = entry as Record<string, unknown>
    return typeof error.row === 'number' && typeof error.reason === 'string'
      ? [{ row: error.row, reason: error.reason }]
      : []
  })
  if (errorRows.length !== result.error_rows) return null
  return {
    importedRows: result.imported_rows,
    skippedRows: result.skipped_rows,
    errorRows,
  }
}

function ImportModal({ close }: { close: () => void }) {
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [filename, setFilename] = useState('')
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState('')
  const [failedRows, setFailedRows] = useState<Array<{row:number;reason:string}>>([])

  async function readFile(file?: File) {
    if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      setError('Arquivo maior que 10 MB.')
      return
    }
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      setError('Formato permitido: XLSX ou CSV.')
      return
    }
    setError('')
    setFilename(file.name)
    try {
      if (/\.csv$/i.test(file.name)) {
        const text = await file.text()
        const parsed = Papa.parse<Record<string, unknown>>(text, {
          header: true,
          skipEmptyLines: true,
          transformHeader: header => header.trim(),
        })
        if (parsed.errors.length > 0) {
          setError(parsed.errors[0].message)
          setRows([])
          return
        }
        setRows(parsed.data)
      } else {
        const matrix = await readSheet(file, 0)
        if (matrix.length === 0) {
          setError('A planilha está vazia.')
          setRows([])
          return
        }
        const headers = matrix[0].map((value: unknown) => String(value ?? '').trim())
        const parsedRows: Record<string, unknown>[] = []
        for (const row of matrix.slice(1)) {
          const record: Record<string, unknown> = {}
          for (let index = 0; index < headers.length; index++) {
            const header = headers[index]
            if (header) record[header] = row[index] ?? ''
          }
          if (Object.values(record).some(value => String(value).trim() !== '')) parsedRows.push(record)
        }
        setRows(parsedRows)
      }
    } catch {
      setError('Não foi possível ler a planilha.')
    }
  }

  async function importRows() {
    if (!supabase || rows.length === 0) return
    setImporting(true)
    setError('')
    setResult('')
    setFailedRows([])
    try {
      const { data, error: importError } = await supabase.rpc('import_products', {
        p_filename: filename,
        p_rows: rows,
      })
      if (importError) {
        setError(importError.message)
        return
      }
      const result = parseProductImportResult(data)
      if (!result) {
        setError('O servidor retornou um resultado de importação inválido.')
        return
      }
      setFailedRows(result.errorRows)
      setResult(`${result.importedRows} importado(s), ${result.skippedRows} ignorado(s), ${result.errorRows.length} com erro.`)
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'Não foi possível importar os produtos.')
    } finally {
      setImporting(false)
    }
  }

  function exportErrors() {
    if (failedRows.length === 0) return
    const csv = 'linha,motivo\n' + failedRows.map(item => `${item.row},"${item.reason.replaceAll('"','""')}"`).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type:'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'erros_importacao.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  return <div className="modal-backdrop" onClick={close}><div className="modal import-modal" onClick={event=>event.stopPropagation()}><button className="modal-close" onClick={close}><X size={18}/></button><div className="modal-icon"><CloudUpload size={34}/></div><h2>Importar Produtos</h2><p>Selecione um arquivo XLSX ou CSV com até 10 MB.</p><label className="file-picker"><input type="file" accept=".xlsx,.xls,.csv" onChange={event=>void readFile(event.target.files?.[0])}/><strong>{filename || 'Escolher arquivo'}</strong></label>{rows.length > 0 && <div className="import-preview">{rows.length} registro(s) encontrado(s)</div>}<button className="template-download" onClick={downloadTemplate}><Download size={14}/> Baixar modelo oficial</button>{error && <div className="auth-message">{error}</div>}{result && <div className="auth-message import-result">{result}</div>}{failedRows.length > 0 && <button className="template-download" onClick={exportErrors}><Download size={14}/> Baixar erros</button>}<button className="auth-submit" disabled={importing || rows.length === 0} onClick={()=>void importRows()}>{importing ? 'Importando...' : 'Importar produtos'}</button></div></div>
}

function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) {
      setMessage('Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.')
      return
    }
    setLoading(true)
    setMessage('')
    const result = mode === 'login'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName.trim() } },
        })
    if (result.error) setMessage(result.error.message)
    else if (mode === 'signup') setMessage('Cadastro realizado. Confirme o e-mail, caso essa confirmação esteja habilitada.')
    setLoading(false)
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo"><Logo /></div>
        <h1>{mode === 'login' ? 'Entrar no sistema' : 'Criar conta'}</h1>
        <p>{mode === 'login' ? 'Acesse o painel da sua loja.' : 'Cadastre o administrador da loja.'}</p>
        {mode === 'signup' && <label>Nome completo<input value={fullName} onChange={event => setFullName(event.target.value)} required /></label>}
        <label>E-mail<input type="email" value={email} onChange={event => setEmail(event.target.value)} required /></label>
        <label>Senha<input type="password" value={password} onChange={event => setPassword(event.target.value)} minLength={6} required /></label>
        {message && <div className="auth-message">{message}</div>}
        <button className="auth-submit" disabled={loading}>{loading ? 'Aguarde...' : mode === 'login' ? 'Entrar' : 'Criar conta'}</button>
        <button type="button" className="auth-switch" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
          {mode === 'login' ? 'Criar uma conta' : 'Já tenho uma conta'}
        </button>
      </form>
    </div>
  )
}

function onlyDigits(value: string) {
  return value.replace(/\D/g, '')
}

function validCnpj(value: string) {
  const cnpj = onlyDigits(value)
  if (cnpj.length !== 14 || /^(\d)\1+$/.test(cnpj)) return false
  const weights1 = [5,4,3,2,9,8,7,6,5,4,3,2]
  const weights2 = [6,5,4,3,2,9,8,7,6,5,4,3,2]
  let sum = 0
  for (let index = 0; index < 12; index++) sum += Number(cnpj[index]) * weights1[index]
  let digit = 11 - (sum % 11)
  if (digit >= 10) digit = 0
  if (digit !== Number(cnpj[12])) return false
  sum = 0
  for (let index = 0; index < 13; index++) sum += Number(cnpj[index]) * weights2[index]
  digit = 11 - (sum % 11)
  if (digit >= 10) digit = 0
  return digit === Number(cnpj[13])
}

function validCpf(value: string) {
  const cpf = onlyDigits(value)
  if (!cpf) return true
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false
  let sum = 0
  for (let index = 0; index < 9; index++) sum += Number(cpf[index]) * (10 - index)
  let digit = (sum * 10) % 11
  if (digit >= 10) digit = 0
  if (digit !== Number(cpf[9])) return false
  sum = 0
  for (let index = 0; index < 10; index++) sum += Number(cpf[index]) * (11 - index)
  digit = (sum * 10) % 11
  if (digit >= 10) digit = 0
  return digit === Number(cpf[10])
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

function StoreSetup({ user, onCreated, existingCompany }: { user: User; onCreated: () => void; existingCompany: Record<string, unknown> | null }) {
  const [form, setForm] = useState({
    legalName: String(existingCompany?.legal_name || ''),
    tradeName: String(existingCompany?.trade_name || existingCompany?.name || ''),
    cnpj: String(existingCompany?.cnpj || ''),
    responsibleName: String(existingCompany?.responsible_name || user.user_metadata?.full_name || ''),
    responsibleCpf: String(existingCompany?.responsible_cpf || ''),
    stateRegistration: String(existingCompany?.state_registration || ''),
    taxRegime: String(existingCompany?.tax_regime || 'simples'),
    email: String(existingCompany?.email || user.email || ''),
    phone: String(existingCompany?.phone || ''),
    postalCode: String(existingCompany?.postal_code || ''),
    street: String(existingCompany?.street || ''),
    number: String(existingCompany?.number || ''),
    complement: String(existingCompany?.complement || ''),
    neighborhood: String(existingCompany?.neighborhood || ''),
    city: String(existingCompany?.city || ''),
    stateCode: String(existingCompany?.state_code || ''),
  })
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  async function createStore(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    if (!validCnpj(form.cnpj)) {
      setMessage('CNPJ inválido.')
      return
    }
    if (form.responsibleCpf && !validCpf(form.responsibleCpf)) {
      setMessage('CPF do responsável inválido.')
      return
    }
    setLoading(true)
    setMessage('')
    const { error } = await supabase.rpc(existingCompany ? 'update_company' : 'create_company', {
      p_legal_name: form.legalName,
      p_trade_name: form.tradeName,
      p_cnpj: form.cnpj,
      p_responsible_name: form.responsibleName,
      p_responsible_cpf: form.responsibleCpf,
      p_state_registration: form.stateRegistration,
      p_tax_regime: form.taxRegime,
      p_email: form.email,
      p_phone: form.phone,
      p_postal_code: form.postalCode,
      p_street: form.street,
      p_number: form.number,
      p_complement: form.complement,
      p_neighborhood: form.neighborhood,
      p_city: form.city,
      p_state_code: form.stateCode,
    })
    if (error) setMessage(error.message)
    else onCreated()
    setLoading(false)
  }

  return (
    <div className="auth-page">
      <form className="auth-card store-card" onSubmit={createStore}>
        <div className="auth-logo"><Logo /></div>
        <h1>{existingCompany ? 'Complete os dados da empresa' : 'Cadastre sua empresa'}</h1>
        <p>Conta: {user.email}</p>
        <div className="company-form-grid">
          <label>Razão social<input value={form.legalName} onChange={e => setForm({...form,legalName:e.target.value})} required /></label>
          <label>Nome fantasia<input value={form.tradeName} onChange={e => setForm({...form,tradeName:e.target.value})} required /></label>
          <label>CNPJ<input value={form.cnpj} onChange={e => setForm({...form,cnpj:e.target.value})} placeholder="00.000.000/0000-00" required /></label>
          <label>Inscrição Estadual<input value={form.stateRegistration} onChange={e => setForm({...form,stateRegistration:e.target.value})} /></label>
          <label>Responsável legal<input value={form.responsibleName} onChange={e => setForm({...form,responsibleName:e.target.value})} /></label>
          <label>CPF do responsável<input value={form.responsibleCpf} onChange={e => setForm({...form,responsibleCpf:e.target.value})} placeholder="000.000.000-00" /></label>
          <label>Regime tributário<select value={form.taxRegime} onChange={e => setForm({...form,taxRegime:e.target.value})}><option value="mei">MEI</option><option value="simples">Simples Nacional</option><option value="presumido">Lucro Presumido</option><option value="real">Lucro Real</option></select></label>
          <label>E-mail fiscal<input type="email" value={form.email} onChange={e => setForm({...form,email:e.target.value})} /></label>
          <label>Telefone<input value={form.phone} onChange={e => setForm({...form,phone:e.target.value})} /></label>
          <label>CEP<input value={form.postalCode} onChange={e => setForm({...form,postalCode:e.target.value})} /></label>
          <label>Logradouro<input value={form.street} onChange={e => setForm({...form,street:e.target.value})} /></label>
          <label>Número<input value={form.number} onChange={e => setForm({...form,number:e.target.value})} /></label>
          <label>Complemento<input value={form.complement} onChange={e => setForm({...form,complement:e.target.value})} /></label>
          <label>Bairro<input value={form.neighborhood} onChange={e => setForm({...form,neighborhood:e.target.value})} /></label>
          <label>Cidade<input value={form.city} onChange={e => setForm({...form,city:e.target.value})} /></label>
          <label>UF<input value={form.stateCode} maxLength={2} onChange={e => setForm({...form,stateCode:e.target.value.toUpperCase()})} /></label>
        </div>
        {message && <div className="auth-message">{message}</div>}
        <button className="auth-submit" disabled={loading}>{loading ? 'Salvando...' : existingCompany ? 'Salvar dados da empresa' : 'Criar estabelecimento'}</button>
      </form>
    </div>
  )
}

function AuthenticatedApp({ user }: { user: User }) {
  const [page, setPage] = useState<Page>('Dashboard')
  const [importOpen, setImportOpen] = useState(false)
  let content
  if (page === 'Dashboard') content = <Dashboard/>
  else if (page === 'Produtos') content = <Products openImport={()=>setImportOpen(true)}/>
  else if (page === 'Fornecedores') content = <SuppliersPage/>
  else if (page === 'Compras') content = <PurchasesPage/>
  else if (page === 'Vendas') content = <PDV/>
  else if (page === 'Financeiro') content = <FinancePage/>
  else if (page === 'Estoque') content = <StockPage/>
  else if (page === 'Relatórios') content = <ReportsPage/>
  else if (page === 'Equipamentos') content = <Equipment/>
  else if (page === 'Integração Fiscal') content = <FiscalPage/>
  else content = <Placeholder page={page} setPage={setPage}/>
  return <div className="app"><Sidebar page={page} setPage={setPage} user={user}/><main><div className="content">{content}</div></main>{importOpen && <ImportModal close={()=>setImportOpen(false)}/>}</div>
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [hasStore, setHasStore] = useState(false)
  const [storeLoading, setStoreLoading] = useState(false)
  const [existingCompany, setExistingCompany] = useState<Record<string, unknown> | null>(null)

  async function refreshStore(user: User) {
    if (!supabase) return
    setStoreLoading(true)
    const { data, error } = await supabase
      .from('store_members')
      .select('store_id')
      .eq('user_id', user.id)
      .limit(1)
    const hasMembership = !error && Boolean(data && data.length > 0)
    setHasStore(hasMembership)
    if (hasMembership && data?.[0]?.store_id) {
      const { data: store } = await supabase
        .from('stores')
        .select('name,legal_name,trade_name,cnpj,responsible_name,responsible_cpf,state_registration,tax_regime,email,phone,postal_code,street,number,complement,neighborhood,city,state_code')
        .eq('id', data[0].store_id)
        .maybeSingle()
      setExistingCompany(store?.cnpj ? null : (store as Record<string, unknown> | null))
    } else {
      setExistingCompany(null)
    }
    setStoreLoading(false)
  }

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      if (data.session?.user) void refreshStore(data.session.user)
      setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      if (nextSession?.user) void refreshStore(nextSession.user)
      else setHasStore(false)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  if (!supabase) return <AuthScreen />
  if (loading || storeLoading) return <div className="auth-page"><div className="auth-loading">Carregando...</div></div>
  if (!session?.user) return <AuthScreen />
  if (!hasStore || existingCompany) return <StoreSetup user={session.user} existingCompany={existingCompany} onCreated={() => void refreshStore(session.user)} />
  return <AuthenticatedApp user={session.user} />
}
