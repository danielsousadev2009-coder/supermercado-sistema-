import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  BarChart3, Bell, ChevronDown, CircleCheck, CloudUpload, Download,
  Edit3, Filter, Home, Package, Printer, Scale, Search, Settings,
  ShoppingCart, Trash2, TrendingUp, Warehouse, Plus, ScanLine,
  X, Users, CreditCard, Monitor, ChevronRight,
} from 'lucide-react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import { readSheet } from 'read-excel-file/browser'
import writeXlsxFile from 'write-excel-file/browser'
import Papa from 'papaparse'
import './App.css'

type Page = 'Dashboard' | 'Produtos' | 'Estoque' | 'Vendas' | 'Relatórios' | 'Equipamentos' | 'Configurações' | 'Integração Fiscal' | 'Ajuda'

const navItems: { label: Page; icon: typeof Home }[] = [
  { label: 'Dashboard', icon: Home },
  { label: 'Produtos', icon: Package },
  { label: 'Estoque', icon: Warehouse },
  { label: 'Vendas', icon: CreditCard },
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
  product_fiscal?: { ncm:string|null;cest:string|null;cfop:string|null;origin:string|null;tax_status:string|null } | null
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
    ncm: product?.product_fiscal?.ncm || '',
    cest: product?.product_fiscal?.cest || '',
    cfop: product?.product_fiscal?.cfop || '',
    origin: product?.product_fiscal?.origin || '',
    tax_status: product?.product_fiscal?.tax_status || '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setError('')
    const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
    if (storeError || !storeId) {
      setError('Estabelecimento não encontrado.')
      setSaving(false)
      return
    }
    let categoryId = product?.category_id || null
    let brandId = product?.brand_id || null
    if (form.category.trim()) {
      const { data: category } = await supabase.from('categories').upsert({ store_id: storeId, name: form.category.trim() }, { onConflict: 'store_id,name' }).select('id').single()
      categoryId = category?.id || categoryId
    }
    if (form.brand.trim()) {
      const { data: brand } = await supabase.from('brands').upsert({ store_id: storeId, name: form.brand.trim() }, { onConflict: 'store_id,name' }).select('id').single()
      brandId = brand?.id || brandId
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
    const result = product
      ? await supabase.from('products').update(payload).eq('id', product.id).select('id').single()
      : await supabase.from('products').insert({ ...payload, stock: 0 }).select('id').single()
    if (result.error) setError(result.error.message)
    else {
      const savedProductId = result.data.id
      await supabase.from('product_fiscal').upsert({
        product_id: savedProductId,
        ncm: form.ncm.trim() || null,
        cest: form.cest.trim() || null,
        cfop: form.cfop.trim() || null,
        origin: form.origin.trim() || null,
        tax_status: form.tax_status.trim() || null,
      }, { onConflict: 'product_id' })
      const stockValue = Number(form.stock)
      if (!product && stockValue !== 0) {
        await supabase.rpc('adjust_product_stock', {
          p_product_id: savedProductId,
          p_quantity: stockValue,
          p_reason: 'Estoque inicial',
        })
      } else if (product) {
        const difference = stockValue - Number(product.stock)
        if (difference !== 0) {
          const { error: adjustmentError } = await supabase.rpc('adjust_product_stock', {
            p_product_id: savedProductId,
            p_quantity: difference,
            p_reason: 'Ajuste pelo cadastro',
          })
          if (adjustmentError) setError(adjustmentError.message)
        }
      }
      onSaved()
      close()
    }
    setSaving(false)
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
            <label>NCM<input value={form.ncm} onChange={e => setForm({...form,ncm:e.target.value})}/></label>
            <label>CEST<input value={form.cest} onChange={e => setForm({...form,cest:e.target.value})}/></label>
            <label>CFOP<input value={form.cfop} onChange={e => setForm({...form,cfop:e.target.value})}/></label>
            <label>Origem<input value={form.origin} onChange={e => setForm({...form,origin:e.target.value})}/></label>
            <label className="wide">Situação tributária<input value={form.tax_status} onChange={e => setForm({...form,tax_status:e.target.value})}/></label>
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
      .select('*,categories(name),brands(name),product_fiscal(ncm,cest,cfop,origin,tax_status)')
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
          <table><thead><tr><th>Código</th><th>Produto</th><th>Categoria</th><th>Unidade</th><th>Preço Venda</th><th>Estoque</th><th>Status</th><th>Ações</th></tr></thead><tbody>{filtered.map(p => <tr key={p.id}><td>{p.barcode || '-'}</td><td>{p.name}</td><td>{p.categories?.name || '-'}</td><td>{p.unit}</td><td>{p.sale_price.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td><td>{Number(p.stock).toLocaleString('pt-BR')}</td><td><span className={`status ${p.status === 'inactive' ? 'low' : 'active'}`}>{p.status === 'inactive' ? 'Inativo' : 'Ativo'}</span></td><td><button className="table-action" onClick={() => setEditing(p)}><Edit3 size={15}/></button><button className="table-action danger" onClick={() => void removeProduct(p)}><Trash2 size={15}/></button></td></tr>)}</tbody></table>
        )}
        {!loading && filtered.length === 0 && <div className="table-empty">Nenhum produto encontrado.</div>}
        <div className="table-footer"><span>{filtered.length} produto(s)</span></div>
      </section>
      <section className="panel import-panel"><div className="import-title"><h1>Importar Produtos</h1><p>Importe produtos em massa via Excel ou CSV</p></div><button className="dropzone" onClick={openImport}><CloudUpload size={52} strokeWidth={1.4}/><strong>Arraste sua planilha aqui</strong><span>ou clique para selecionar</span><small>XLSX ou CSV • Máx. 10MB</small></button><button className="template" onClick={() => downloadTemplate()}><Download size={14}/> Baixar Modelo</button><div className="import-footer"><button onClick={openImport}>Importar <ChevronRight size={15}/></button></div></section>
      {editing !== undefined && <ProductModal product={editing} close={() => setEditing(undefined)} onSaved={() => void load()} />}
    </div>
  )
}

function Equipment() {
  const [bridgeStatus, setBridgeStatus] = useState<'online'|'offline'|'checking'>('checking')
  const [printerStatus, setPrinterStatus] = useState<'not_confirmed'|'testing'|'confirmed'|'error'>('not_confirmed')
  const [printerMessage, setPrinterMessage] = useState('')
  const [printers, setPrinters] = useState<Array<{name:string;port:string;default:boolean;driver:string}>>([])
  const [selectedPrinter, setSelectedPrinter] = useState(localStorage.getItem('selected_printer') || '')
  useEffect(() => {
    void fetch('http://127.0.0.1:8847/health').then(response => response.ok ? response.json() : Promise.reject()).then(() => {
      setBridgeStatus('online')
      return fetch('http://127.0.0.1:8847/printers')
    }).then(response => response?.ok ? response.json() : null).then(data => {
      if (data?.printers) setPrinters(data.printers)
    }).catch(() => setBridgeStatus('offline'))
  }, [])
  async function testPrinter() {
    setPrinterStatus('testing')
    setPrinterMessage('')
    try {
      const response = await fetch('http://127.0.0.1:8847/printer/test', {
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

function PDV() {
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const firstQuantityRef = useRef<HTMLInputElement>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [cart, setCart] = useState<CartItem[]>([])
  const [payment, setPayment] = useState<'cash'|'debit'|'credit'|'pix'>('cash')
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
  const [lastSaleFiscalStatus, setLastSaleFiscalStatus] = useState('NÃO EMITIDA')
  const [storeName, setStoreName] = useState('SuperMarket')
  const [operatorName, setOperatorName] = useState('Operador')

  useEffect(() => {
    if (!supabase) return
    void supabase.from('products').select('*,categories(name),brands(name),product_fiscal(ncm,cest,cfop,origin,tax_status)').eq('status', 'active').order('name').then(({ data }) => setProducts((data || []) as Product[]))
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
  const subtotal = cart.reduce((sum, item) => sum + Number(item.sale_price) * item.quantity, 0)
  const total = Math.max(subtotal - Number(discount || 0), 0)
  const change = payment === 'cash' ? Math.max(Number(received || 0) - total, 0) : 0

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

  async function finalize() {
    if (!supabase || cart.length === 0) return
    const paymentAmount = payment === 'cash' ? Number(received || 0) : total
    if (paymentAmount < total) {
      setMessage('Valor recebido insuficiente.')
      return
    }
    setProcessing(true)
    setMessage('')
    const { data, error } = await supabase.rpc('finalize_sale', {
      p_items: cart.map(item => ({ product_id: item.id, quantity: item.quantity })),
      p_payments: [{ method: payment, amount: total }],
      p_discount: Number(discount || 0),
    })
    if (error) setMessage(error.message)
    else {
      setLastSaleId(String(data))
      setLastSaleFiscalStatus('PENDENTE')
      const { error: nfceError } = await supabase.rpc('create_pending_nfce', { p_sale_id: String(data) })
      if (nfceError) setMessage(`Venda finalizada, NFC-e pendente: ${nfceError.message}`)
      else setMessage(`Venda finalizada: ${total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`)
      try {
        const fiscalResponse = await fetch('http://127.0.0.1:8847/fiscal/nfce/emit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sale: {
              id: String(data),
              total,
              discount: Number(discount || 0),
              payments: [{ method: payment === 'cash' ? 'cash' : payment === 'pix' ? 'pix' : payment === 'credit' ? 'card_credit' : 'card_debit', amount: total }],
              items: cart.map(item => ({
                productId: item.id,
                name: item.name,
                quantity: item.quantity,
                unit: item.unit,
                unitPrice: Number(item.sale_price),
                total: Number((item.sale_price * item.quantity).toFixed(2)),
                ncm: item.product_fiscal?.ncm,
                cfop: item.product_fiscal?.cfop,
                cst: item.product_fiscal?.tax_status,
              })),
            },
          }),
        })
        if (fiscalResponse.ok) {
          const fiscalResult = await fiscalResponse.json()
          setLastSaleFiscalStatus(fiscalResult.success ? 'NFC-e AUTORIZADA' : 'NFC-e REJEITADA')
          await supabase
            .from('fiscal_documents')
            .update({
              status: fiscalResult.success ? 'authorized' : 'rejected',
              access_key: fiscalResult.chaveAcesso || null,
              protocol: fiscalResult.protocolo || null,
              qr_code: fiscalResult.qrCodeUrl || null,
              xml_authorized: fiscalResult.xmlAutorizado || null,
              xml_signature_status: fiscalResult.success ? 'signed' : 'pending',
              sefaz_status: fiscalResult.errorCode || (fiscalResult.success ? 'authorized' : 'rejected'),
              sefaz_message: fiscalResult.errorMessage || null,
              transmitted_at: new Date().toISOString(),
              authorized_at: fiscalResult.success ? new Date().toISOString() : null,
            })
            .eq('sale_id', String(data))
          setMessage(fiscalResult.success
            ? 'Venda finalizada e NFC-e autorizada.'
            : `Venda finalizada. NFC-e rejeitada: ${fiscalResult.errorMessage || fiscalResult.errorHint || 'verifique os dados'}`)
        } else {
          const fiscalError = await fiscalResponse.json()
          setLastSaleFiscalStatus('NFC-e NÃO TRANSMITIDA')
          setMessage(`Venda finalizada. NFC-e não transmitida: ${fiscalError.error || fiscalError.details || 'configuração pendente'}`)
        }
      } catch {
        setLastSaleFiscalStatus('NFC-e INDISPONÍVEL')
        setMessage('Venda finalizada. Conexão fiscal indisponível.')
      }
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
      setLastSalePayment(({ cash: 'DINHEIRO', debit: 'CARTÃO DÉBITO', credit: 'CARTÃO CRÉDITO', pix: 'PIX' })[payment])
      setCart([])
      setReceived('')
      setDiscount('0')
      void supabase.from('products').select('*,categories(name),brands(name),product_fiscal(ncm,cest,cfop,origin,tax_status)').eq('status', 'active').order('name').then(({ data: updated }) => setProducts((updated || []) as Product[]))
    }
    setProcessing(false)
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
      ...wrapLine(`NFC-e: ${lastSaleFiscalStatus}`),
      '',
      '',
    ].join('\r\n')
    try {
      const response = await fetch('http://127.0.0.1:8847/printer/receipt', {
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
      <section className="panel pdv-products"><div className="pdv-search"><Search size={16}/><input ref={searchRef} autoFocus value={query} onChange={e => setQuery(e.target.value)} onKeyDown={event => {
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
      }} placeholder="Buscar produto ou código de barras..." /></div><div className="pdv-product-list">{filtered.map(product => <button key={product.id} onClick={() => addProduct(product)}><span className="pdv-thumb">{product.is_weighed ? '⚖️' : '📦'}</span><span><strong>{product.name}</strong><small>{product.barcode || 'Sem código'} • Estoque {Number(product.stock).toLocaleString('pt-BR')}</small></span><b>{Number(product.sale_price).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}{product.is_weighed ? '/kg' : ''}</b></button>)}</div></section>
      <section className="panel pdv-cart"><h2>Itens da venda</h2><div className="cart-list">{cart.length === 0 ? <div className="table-empty">Carrinho vazio</div> : cart.map((item, index) => <div className="cart-row" key={item.id}><div><strong>{item.name}</strong><small>{Number(item.sale_price).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</small></div><input ref={index === 0 ? firstQuantityRef : undefined} type="number" min={item.is_weighed ? '0.001' : '1'} step={item.is_weighed ? '0.001' : '1'} value={item.quantity} onChange={e => setQuantity(item.id, Number(e.target.value))}/><b>{(item.sale_price * item.quantity).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</b><button onClick={() => setCart(current => current.filter(product => product.id !== item.id))}><Trash2 size={14}/></button></div>)}</div>
      <div className="cart-totals"><label>Desconto<input type="number" min="0" step="0.01" value={discount} onChange={e => setDiscount(e.target.value)}/></label><div><span>Subtotal</span><b>{subtotal.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</b></div><div className="total-row"><span>Total</span><strong>{total.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</strong></div></div>
      <div className="payment-options">{(['cash','debit','credit','pix'] as const).map(method => <button key={method} className={payment === method ? 'active' : ''} onClick={() => setPayment(method)}>{method === 'cash' ? 'Dinheiro' : method === 'debit' ? 'Débito' : method === 'credit' ? 'Crédito' : 'Pix'}</button>)}</div>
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
  const [fiscalTab, setFiscalTab] = useState<'nfce' | 'nfe'>('nfce')
  const [providerStatus, setProviderStatus] = useState<'blocked'|'configured'|'homologation_ready'|'homologation_tested'>('blocked')
  const [bridgeFiscalStatus, setBridgeFiscalStatus] = useState<Record<string, unknown> | null>(null)
  const [hasCertificate, setHasCertificate] = useState(false)
  const [certificatePath, setCertificatePath] = useState('')
  const [hasCsc, setHasCsc] = useState(false)
  const [documents, setDocuments] = useState<Array<{id:string;number:number;series:number;status:string;environment:string;document_type:'nfce'|'nfe';created_at:string;access_key:string|null;protocol:string|null}>>([])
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
    nfeEnabled: false,
    nfceEnabled: false,
    nfeSeries: '1',
    nfeNextNumber: '1',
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

  async function cancelFiscalDocument(document: typeof documents[number]) {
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
      const response = await fetch('http://127.0.0.1:8847/fiscal/nfce/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chaveAcesso: document.access_key,
          protocolo: document.protocol,
          justificativa: justification.trim(),
        }),
      })
      const result = await response.json()
      if (!response.ok) {
        setMessage(result.error || 'Cancelamento rejeitado.')
        return
      }
      await supabase?.from('fiscal_documents')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          sefaz_status: 'cancelled',
          sefaz_message: result.errorMessage || 'Cancelamento autorizado',
        })
        .eq('id', document.id)
      setMessage('Cancelamento fiscal enviado e registrado.')
    } catch {
      setMessage('Local Bridge indisponível para cancelar o documento.')
    }
  }

  async function testFiscalConnection() {
    setMessage('')
    try {
      const response = await fetch('http://127.0.0.1:8847/fiscal/nfce/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testOnly: true }),
      })
      const result = await response.json()
      setProviderStatus('blocked')
      setMessage(result.error || 'Conexão fiscal não autorizada.')
    } catch {
      setProviderStatus('blocked')
      setMessage('Local Bridge fiscal indisponível.')
    }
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
        supabase!.from('stores').select('trade_name,legal_name,cnpj,state_registration,tax_regime,cep,street,number,complement,neighborhood,city,state_code').eq('id', storeId).maybeSingle(),
        supabase!.from('fiscal_configurations').select('*').eq('store_id', storeId).maybeSingle(),
      ])
      const { data: fiscalDocuments } = await supabase!
        .from('fiscal_documents')
        .select('id,number,series,status,environment,document_type,created_at,access_key,protocol')
        .order('created_at', { ascending: false })
        .limit(10)
      setCompany(store as typeof company)
      if (fiscal) {
        setHasCertificate(Boolean(fiscal.certificate_path))
        setCertificatePath(fiscal.certificate_path || '')
        setHasCsc(Boolean(fiscal.csc_secret_id))
        setProviderStatus(fiscal.provider_status || 'blocked')
        setForm({
          environment: fiscal.environment || 'homologacao',
          nfeEnabled: Boolean(fiscal.nfe_enabled),
          nfceEnabled: Boolean(fiscal.nfce_enabled),
          nfeSeries: String(fiscal.nfe_series || 1),
          nfeNextNumber: String(fiscal.nfe_next_number || 1),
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
      setDocuments((fiscalDocuments || []) as Array<{id:string;number:number;series:number;status:string;environment:string;document_type:'nfce'|'nfe';created_at:string;access_key:string|null;protocol:string|null}>)
      void fetch('http://127.0.0.1:8847/fiscal/status')
        .then(response => response.ok ? response.json() : Promise.reject())
        .then((status: Record<string, unknown>) => setBridgeFiscalStatus(status))
        .catch(() => setBridgeFiscalStatus({ status: 'bridge_offline' }))
      setLoading(false)
    }
    void load()
  }, [])

  async function save(event: FormEvent) {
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
    if ((fiscalTab === 'nfce' && form.nfceEnabled || fiscalTab === 'nfe' && form.nfeEnabled) && !hasCertificate && !certificateFile) {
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
          p_nfe_enabled: form.nfeEnabled,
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

    if (certificateFile) {
      const path = `${storeId}/${certificateFile.name}`
      const { error: uploadError } = await supabase.storage
        .from('fiscal-certificates')
        .upload(path, certificateFile, { upsert: true, contentType: certificateFile.type || 'application/x-pkcs12' })
      if (uploadError) {
        setMessage(uploadError.message)
        setSaving(false)
        return
      }
      const { error: metadataError } = await supabase.rpc('save_fiscal_certificate_metadata', {
        p_path: path,
        p_filename: certificateFile.name,
        p_expires_at: null,
      })
      if (metadataError) {
        setMessage(metadataError.message)
        setSaving(false)
        return
      }
    }
    const selectedCertificate = certificateFile
    setCertificateFile(null)
    setForm(current => ({ ...current, csc: '', certificatePassword: '' }))
    setHasCertificate(selectedCertificate ? true : hasCertificate)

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
        const bridgeResponse = await fetch('http://127.0.0.1:8847/fiscal/nfce/authorize', {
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

  if (loading) return <><div className="title-row"><div><h1>Integração Fiscal</h1></div></div><section className="panel placeholder"><Settings size={38}/><p>Carregando configuração...</p></section></>
  const visibleDocuments = documents.filter(document => document.document_type === fiscalTab)
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><CreditCard size={21}/></span><div><h1>Integração Fiscal</h1><p>Configuração individual da empresa</p></div></div></div>
      <form className="panel fiscal-panel" onSubmit={save}>
        <div className="fiscal-company">
          <span>Empresa</span>
          <strong>{company?.trade_name || company?.legal_name || '-'}</strong>
          <small>CNPJ {company?.cnpj || '-'} • IE {company?.state_registration || 'Não informado'} • {company?.tax_regime || '-'}</small>
        </div>
        <div className="form-grid fiscal-grid fiscal-environment">
          <label>Ambiente<select value={form.environment} onChange={e => setForm({...form,environment:e.target.value})}><option value="homologacao">Homologação</option><option value="producao" disabled>Produção (bloqueada)</option></select></label>
        </div>
        <div className="fiscal-tabs" role="tablist" aria-label="Tipo de documento fiscal">
          <button type="button" role="tab" id="fiscal-tab-nfce" aria-selected={fiscalTab === 'nfce'} aria-controls="fiscal-panel-nfce" className={fiscalTab === 'nfce' ? 'active' : ''} onClick={() => setFiscalTab('nfce')}>NFC-e</button>
          <button type="button" role="tab" id="fiscal-tab-nfe" aria-selected={fiscalTab === 'nfe'} aria-controls="fiscal-panel-nfe" className={fiscalTab === 'nfe' ? 'active' : ''} onClick={() => setFiscalTab('nfe')}>NF-e</button>
        </div>
        <section className="fiscal-tab-panel" role="tabpanel" id={`fiscal-panel-${fiscalTab}`} aria-labelledby={`fiscal-tab-${fiscalTab}`}>
          {fiscalTab === 'nfce' ? (
            <div className="form-grid fiscal-grid">
              <label>UF<input value={form.uf} maxLength={2} onChange={e => setForm({...form,uf:e.target.value.toUpperCase()})} placeholder="MA" /></label>
              <label>Código IBGE do município<input value={form.municipalityCode} onChange={e => setForm({...form,municipalityCode:onlyDigits(e.target.value)})} placeholder="7 dígitos" maxLength={7} /></label>
              <label>Nome do município<input value={form.municipalityName} onChange={e => setForm({...form,municipalityName:e.target.value})} placeholder="Ex.: Açailândia" /></label>
              <label>Inscrição municipal<input value={form.municipalRegistration} onChange={e => setForm({...form,municipalRegistration:e.target.value})} /></label>
              <label>Identificador CSC<input value={form.cscId} onChange={e => setForm({...form,cscId:e.target.value})} placeholder="Ex.: 000001" /></label>
              <label>CSC<input type="password" value={form.csc} onChange={e => setForm({...form,csc:e.target.value})} placeholder="Deixe vazio para manter" /></label>
              <label>Série NFC-e<input type="number" min="1" value={form.nfceSeries} onChange={e => setForm({...form,nfceSeries:e.target.value})}/></label>
              <label>Próxima NFC-e<input type="number" min="1" value={form.nfceNextNumber} onChange={e => setForm({...form,nfceNextNumber:e.target.value})}/></label>
              <label className="check-label"><input type="checkbox" checked={form.nfceEnabled} onChange={e => setForm({...form,nfceEnabled:e.target.checked})}/> Emitir NFC-e</label>
            </div>
          ) : (
            <div className="form-grid fiscal-grid">
              <label>Série NF-e<input type="number" min="1" value={form.nfeSeries} onChange={e => setForm({...form,nfeSeries:e.target.value})}/></label>
              <label>Próxima NF-e<input type="number" min="1" value={form.nfeNextNumber} onChange={e => setForm({...form,nfeNextNumber:e.target.value})}/></label>
              <label className="check-label"><input type="checkbox" checked={form.nfeEnabled} onChange={e => setForm({...form,nfeEnabled:e.target.checked})}/> Emitir NF-e</label>
            </div>
          )}
          <div className="fiscal-certificate">
            <h2>Certificado compartilhado</h2>
            <div className="form-grid fiscal-grid">
              <label>Certificado A1 PFX/P12<input type="file" accept=".pfx,.p12" onChange={e => setCertificateFile(e.target.files?.[0] || null)} /></label>
              <label>Senha do certificado A1<input type="password" value={form.certificatePassword} onChange={e => setForm({...form,certificatePassword:e.target.value})} placeholder="Será armazenada no Vault" /></label>
            </div>
          </div>
        </section>
        {message && <div className="auth-message">{message}</div>}
        <button className="auth-submit fiscal-save" disabled={saving}>{saving ? 'Salvando...' : `Salvar ${fiscalTab === 'nfce' ? 'NFC-e' : 'NF-e'}`}</button>
        <div className="fiscal-warning">Produção bloqueada. A emissão real depende de homologação, certificado válido, autorização fiscal e integração SEFAZ.</div>
        {fiscalTab === 'nfce' && <div className="fiscal-provider">
          <div>
            <strong>Conexão SEFAZ — NFC-e</strong>
            <small>Status: {providerStatus === 'blocked' ? 'Bloqueada — credenciais pendentes' : providerStatus}</small>
            {bridgeFiscalStatus?.status === 'bridge_offline' && <small>Local Bridge não está disponível neste computador.</small>}
          </div>
          <button type="button" onClick={() => void testFiscalConnection()}>Testar conexão fiscal</button>
        </div>}
        <div className="fiscal-documents">
          <h2>Documentos {fiscalTab === 'nfce' ? 'NFC-e' : 'NF-e'} recentes</h2>
          {visibleDocuments.length === 0 ? (
            <p>Nenhum documento fiscal gerado.</p>
          ) : (
            <table>
              <thead><tr><th>Documento</th><th>Série/Número</th><th>Ambiente</th><th>Status</th><th>Ação</th></tr></thead>
              <tbody>{visibleDocuments.map(document => (
                <tr key={document.id}>
                  <td>{document.document_type === 'nfce' ? 'NFC-e' : 'NF-e'}</td>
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
    const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
    if (storeError || !storeId) {
      setError('Estabelecimento não encontrado.')
      setImporting(false)
      return
    }
    let imported = 0
    let skipped = 0
    let failed = 0
    for (const row of rows) {
      const name = String(row.nome || '').trim()
      const barcode = String(row.codigo_barras || '').trim() || null
      if (!name) {
        failed++
        setFailedRows(current => [...current, { row: Number(row.__rownum__ || failed), reason: 'Nome obrigatório' }])
        continue
      }
      if (barcode) {
        const { data: existing } = await supabase.from('products').select('id').eq('store_id', storeId).eq('barcode', barcode).maybeSingle()
        if (existing) {
          skipped++
          continue
        }
      }
      const categoryName = String(row.categoria || '').trim()
      const brandName = String(row.marca || '').trim()
      let categoryId: string | null = null
      let brandId: string | null = null
      if (categoryName) {
        const { data } = await supabase.from('categories').upsert({ store_id: storeId, name: categoryName }, { onConflict: 'store_id,name' }).select('id').single()
        categoryId = data?.id || null
      }
      if (brandName) {
        const { data } = await supabase.from('brands').upsert({ store_id: storeId, name: brandName }, { onConflict: 'store_id,name' }).select('id').single()
        brandId = data?.id || null
      }
      const weighed = ['1','true','sim','s','kg'].includes(String(row.produto_pesavel || '').toLowerCase())
      const initialStock = Number(row.estoque_inicial || 0)
      if (!Number.isFinite(initialStock) || initialStock < 0) {
        failed++
        setFailedRows(current => [...current, { row: failed, reason: 'Estoque inicial inválido' }])
        continue
      }
      const payload = {
        store_id: storeId,
        name,
        description: String(row.descricao || '').trim() || null,
        barcode,
        category_id: categoryId,
        brand_id: brandId,
        unit: weighed ? 'KG' : String(row.unidade || 'UN').trim().toUpperCase(),
        cost_price: Number(row.preco_custo || 0),
        sale_price: Number(row.preco_venda || 0),
        stock: 0,
        minimum_stock: Number(row.estoque_minimo || 0),
        is_weighed: weighed,
        status: 'active',
      }
      const { data, error: insertError } = await supabase.from('products').insert(payload).select('id').single()
      if (insertError) {
        failed++
        setFailedRows(current => [...current, { row: failed, reason: insertError.message }])
      }
      else {
        imported++
        await supabase.from('product_fiscal').upsert({
          product_id: data.id,
          ncm: String(row.ncm || '').trim() || null,
          cest: String(row.cest || '').trim() || null,
          cfop: String(row.cfop || '').trim() || null,
          tax_status: String(row.cst_csosn || '').trim() || null,
        }, { onConflict: 'product_id' })
        if (initialStock !== 0) await supabase.rpc('adjust_product_stock', { p_product_id: data.id, p_quantity: initialStock, p_reason: 'Estoque inicial da importação' })
      }
    }
    setResult(`${imported} importado(s), ${skipped} ignorado(s), ${failed} com erro.`)
    setImporting(false)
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
  else if (page === 'Vendas') content = <PDV/>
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
