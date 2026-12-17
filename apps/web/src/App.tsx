import { useMemo, useState } from 'react'
import {
  BarChart3, Bell, ChevronDown, CircleCheck, CloudUpload, Download,
  Edit3, Filter, Home, Package, Printer, Scale, Search, Settings,
  ShoppingCart, Trash2, TrendingUp, Warehouse, Plus, ScanLine,
  X, Users, CreditCard, Monitor, ChevronLeft, ChevronRight,
} from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import './App.css'

type Page = 'Dashboard' | 'Produtos' | 'Estoque' | 'Vendas' | 'Relatórios' | 'Equipamentos' | 'Configurações' | 'Ajuda'

const navItems: { label: Page; icon: typeof Home }[] = [
  { label: 'Dashboard', icon: Home },
  { label: 'Produtos', icon: Package },
  { label: 'Estoque', icon: Warehouse },
  { label: 'Vendas', icon: CreditCard },
  { label: 'Relatórios', icon: BarChart3 },
  { label: 'Equipamentos', icon: Printer },
  { label: 'Configurações', icon: Settings },
  { label: 'Ajuda', icon: Users },
]

const chartData = [
  { name: 'Seg', vendas: 14500 },
  { name: 'Ter', vendas: 18200 },
  { name: 'Qua', vendas: 19800 },
  { name: 'Qui', vendas: 24850 },
  { name: 'Sex', vendas: 19600 },
  { name: 'Sab', vendas: 21800 },
  { name: 'Dom', vendas: 0 },
]

const products = [
  { code: '7891000042612', name: 'Refrigerante 2L', category: 'Bebidas', unit: 'Un', cost: 'R$ 6,20', price: 'R$ 12,50', stock: 320, status: 'Ativo' },
  { code: '7897020300788', name: 'Pão Francês', category: 'Padaria', unit: 'KG', cost: 'R$ 3,80', price: 'R$ 8,20', stock: 85, status: 'Ativo' },
  { code: '7896025800659', name: 'Água Mineral 500ml', category: 'Bebidas', unit: 'Un', cost: 'R$ 1,40', price: 'R$ 2,50', stock: 520, status: 'Ativo' },
  { code: '7890000000001', name: 'Banana', category: 'Frutas', unit: 'KG', cost: 'R$ 3,20', price: 'R$ 6,99', stock: 20, status: 'Baixo' },
  { code: '7891000100104', name: 'Leite Integral 1L', category: 'Laticínios', unit: 'Un', cost: 'R$ 4,20', price: 'R$ 5,99', stock: 30, status: 'Baixo' },
]

function Logo() {
  return (
    <div className="logo">
      <div className="logo-mark"><ShoppingCart size={20} strokeWidth={2.4} /></div>
      <div><strong>SuperMarket</strong><span>Sistema de Gestão</span></div>
    </div>
  )
}

function Sidebar({ page, setPage }: { page: Page; setPage: (page: Page) => void }) {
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
      <div className="profile">
        <div className="avatar">JS</div>
        <div><strong>João Silva</strong><span>Administrador</span></div>
        <ChevronDown size={14} />
      </div>
    </aside>
  )
}

function Header() {
  return (
    <header className="header">
      <label className="global-search"><Search size={16} /><input placeholder="Buscar produtos, códigos ou funcionalidades..." /></label>
      <div className="header-actions"><button className="icon-button"><Bell size={18} /><b>1</b></button><span className="online"><i /> Online</span><span className="window-dots">— <b>□</b> <b>×</b></span></div>
    </header>
  )
}

function Dashboard() {
  const cards = [
    { title: 'Vendas Totais', value: 'R$ 48.729,50', change: '+12,5%', icon: TrendingUp, tone: 'green' },
    { title: 'Produtos Ativos', value: '2.847', change: '+0,8%', icon: Package, tone: 'blue' },
    { title: 'Estoque Baixo', value: '124', change: '-2,1%', icon: Package, tone: 'orange' },
    { title: 'Ticket Médio', value: 'R$ 66,45', change: '+8,3%', icon: Users, tone: 'purple' },
  ]
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><BarChart3 size={21} /></span><div><h1>Dashboard</h1><p>Visão geral da sua loja</p></div></div><button className="period">▣&nbsp; Últimos 30 dias <ChevronDown size={13} /></button></div>
      <div className="metric-grid">{cards.map(({ title, value, change, icon: Icon, tone }) => <div className="metric-card" key={title}><div><span>{title}</span><strong>{value}</strong><small className={tone === 'orange' ? 'down' : 'up'}>{change.startsWith('-') ? '↓' : '↑'} {change}</small></div><div className={`metric-icon ${tone}`}><Icon size={22} /></div></div>)}</div>
      <div className="dashboard-grid">
        <section className="panel chart-panel"><div className="panel-head"><h2>Vendas dos Últimos 7 Dias</h2><span><i /> Vendas</span></div><div className="chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={chartData} margin={{ top: 18, right: 5, left: -25, bottom: 0 }}><defs><linearGradient id="greenFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#0fa968" stopOpacity={.20}/><stop offset="100%" stopColor="#0fa968" stopOpacity={.02}/></linearGradient></defs><CartesianGrid stroke="#edf1ef" vertical={false}/><XAxis dataKey="name" tickLine={false} axisLine={false} tick={{fontSize: 11}}/><YAxis tickFormatter={(v) => v === 0 ? '0' : `${v/1000}k`} tickLine={false} axisLine={false} tick={{fontSize: 10}}/><Tooltip formatter={(v) => [`R$ ${Number(v).toLocaleString('pt-BR')}`, 'Vendas']}/><Area type="monotone" dataKey="vendas" stroke="#07965a" strokeWidth={2.5} fill="url(#greenFill)" activeDot={{ r: 4 }}/></AreaChart></ResponsiveContainer></div></section>
        <section className="panel best-panel"><div className="panel-head"><h2>Produtos Mais Vendidos</h2><span>Ver todos →</span></div><div className="best-list">{['Refrigerante 2L','Pão Francês','Água Mineral 500ml','Banana','Leite Integral 1L'].map((name,i) => <div key={name}><b>{i+1}</b><span className="product-thumb">{['♙','🥖','💧','🍌','🥛'][i]}</span><strong>{name}</strong><em>{['R$ 12.450,00','R$ 8.720,00','R$ 7.955,00','R$ 6.850,00','R$ 5.120,00'][i]}</em></div>)}</div></section>
        <section className="panel status-panel"><h2>Status da Loja</h2><div className="status-main"><span><CircleCheck size={42} /></span><strong>Tudo funcionando!</strong><small>Todos os sistemas operacionais<br/>sem necessidade.</small></div><div className="status-update"><span><Settings size={17}/></span><div><strong>Última atualização</strong><small>Hoje às 15:48</small></div></div></section>
      </div>
    </>
  )
}

function Products({ openImport }: { openImport: () => void }) {
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => products.filter(p => p.name.toLowerCase().includes(query.toLowerCase()) || p.code.includes(query)), [query])
  return (
    <>
      <div className="products-grid">
        <section className="panel product-table-panel">
          <div className="product-title"><div><h1>Produtos</h1><p>Gerenciamento de produtos da loja</p></div><button className="new-product"><Plus size={16}/> Novo Produto <ChevronDown size={13}/></button></div>
          <div className="table-tools"><label><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar por nome, código ou marca..."/></label><button>Todas as Categorias <ChevronDown size={12}/></button><button>Todas as Marcas <ChevronDown size={12}/></button><button>Todos os Status <ChevronDown size={12}/></button><button className="filter"><Filter size={14}/> Filtros</button></div>
          <table><thead><tr><th>Código</th><th>Produto</th><th>Categoria</th><th>Unidade</th><th>Preço Venda</th><th>Estoque</th><th>Status</th><th>Ações</th></tr></thead><tbody>{filtered.map(p => <tr key={p.code}><td>{p.code}</td><td>{p.name}</td><td>{p.category}</td><td>{p.unit}</td><td>{p.price}</td><td>{p.stock}</td><td><span className={`status ${p.status === 'Baixo' ? 'low' : 'active'}`}>{p.status === 'Baixo' ? 'Estoque Baixo' : 'Ativo'}</span></td><td><Edit3 size={15}/><Trash2 size={15}/></td></tr>)}</tbody></table>
          <div className="table-footer"><span>Mostrando 1 a 5 de 2.847 produtos</span><div><button disabled><ChevronLeft size={13}/></button><button className="current">1</button><button>2</button><button>...</button><button>178</button><button><ChevronRight size={13}/></button></div></div>
        </section>
        <section className="panel import-panel"><div className="import-title"><h1>Importar Produtos</h1><p>Importe produtos em massa via Excel ou CSV</p></div><div className="import-steps"><div className="done"><span>1</span><small>Enviar</small></div><i/><div><span>2</span><small>Mapear</small></div><i/><div><span>3</span><small>Revisar</small></div><i/><div><span>4</span><small>Importar</small></div></div><button className="dropzone" onClick={openImport}><CloudUpload size={52} strokeWidth={1.4}/><strong>Arraste sua planilha aqui</strong><span>ou clique para selecionar</span><small>XLSX ou CSV • Máx. 10MB</small></button><button className="template" onClick={openImport}><Download size={14}/> Baixar Modelo</button><div className="import-footer"><button onClick={openImport}>Continuar <ChevronRight size={15}/></button></div></section>
      </div>
    </>
  )
}

function Equipment() {
  const equipment = [
    { name: 'Local Bridge', detail: 'Conectado', status: 'Local: 127.0.0.1:8847', icon: Monitor, action: 'Ver detalhes' },
    { name: 'Leitor de Código', detail: 'Conectado', status: 'USB HID', icon: ScanLine, action: 'Testar' },
    { name: 'Impressora Térmica', detail: 'Conectada', status: 'USB', icon: Printer, action: 'Testar' },
    { name: 'Gaveta de Dinheiro', detail: 'Conectada', status: 'Conexão automática', icon: CreditCard, action: 'Abrir' },
    { name: 'Balança Comercial', detail: 'Conectada', status: 'Serial: COM3', icon: Scale, action: 'Zerar' },
  ]
  return <><div className="title-row"><div><span className="title-icon"><Printer size={21}/></span><div><h1>Equipamentos</h1><p>Status dos dispositivos da loja</p></div></div></div><div className="equipment-list">{equipment.map(({name,detail,status,icon:Icon,action})=> <section className="panel equipment-card" key={name}><span className="equipment-icon"><Icon size={25}/></span><div><strong>{name}</strong><small>{status}</small></div><span className="equipment-status"><CircleCheck size={16}/> {detail}</span><button>{action}</button></section>)}</div></>
}

function Placeholder({ page }: { page: Page }) {
  return <><div className="title-row"><div><span className="title-icon"><Package size={21}/></span><div><h1>{page}</h1><p>Módulo pronto para expansão</p></div></div></div><section className="panel placeholder"><Package size={44}/><h2>{page}</h2><p>Esta área está preparada para receber as próximas funcionalidades.</p></section></>
}

function ImportModal({ close }: { close: () => void }) {
  return <div className="modal-backdrop" onClick={close}><div className="modal" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={close}><X size={18}/></button><div className="modal-icon"><CloudUpload size={34}/></div><h2>Importar Produtos</h2><p>Selecione um arquivo XLSX ou CSV com até 10 MB.</p><label className="file-picker"><input type="file" accept=".xlsx,.xls,.csv"/><strong>Escolher arquivo</strong></label><button className="template-download"><Download size={14}/> Baixar modelo oficial</button></div></div>
}

export default function App() {
  const [page, setPage] = useState<Page>('Dashboard')
  const [importOpen, setImportOpen] = useState(false)
  return <div className="app"><Sidebar page={page} setPage={setPage}/><main><Header/><div className="content">{page === 'Dashboard' ? <Dashboard/> : page === 'Produtos' ? <Products openImport={()=>setImportOpen(true)}/> : page === 'Equipamentos' ? <Equipment/> : <Placeholder page={page}/>}</div></main>{importOpen && <ImportModal close={()=>setImportOpen(false)}/>}</div>
}
