import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  BarChart3, ChevronDown, CircleCheck, CloudUpload, Download, Database,
  Edit3, Home, Package, Printer, Scale, Search, Settings,
  ShoppingCart, Trash2, TrendingUp, Warehouse, Plus, ScanLine,
  X, Users, CreditCard, Monitor, ChevronRight, Building2, Receipt, Wallet,
  CircleAlert, CircleX, Clock3, RefreshCw, ShieldCheck, ClipboardCheck,
} from 'lucide-react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase, supabaseConnection } from './lib/supabase'
import { formatReceiptMoney, parseReceiptMoney, wrapReceiptLine } from './receipt-format'
import {
  calculateChange,
  calculateInstallmentsTotal,
  calculatePdvTotals,
  roundMoney,
} from './pdv-calculations'
import {
  buildProductsCsv, buildProductsCsvTemplate, parseProductsCsv,
  planProductCsvImport, productCsvRowToImportPayload,
} from './product-csv'
import type { ProductCsvRow } from './product-csv'
import {
  PRODUCT_IMAGE_BUCKET, productImagePath, productImagePathFromUrl,
  productInitials, productPlaceholderColors, validateProductImageFile,
} from './product-image'
import './App.css'

type Page =
  | 'Dashboard'
  | 'Produtos'
  | 'Estoque'
  | 'Vendas'
  | 'Controle de Caixa'
  | 'Compras'
  | 'Fornecedores'
  | 'Financeiro'
  | 'Relatórios'
  | 'Equipamentos'
  | 'Perfil Tributário'
  | 'Configurações'
  | 'Integração Fiscal'
  | 'Diagnóstico'
  | 'Conexão e Banco de Dados'
  | 'Implantação'

async function getCurrentStoreMembership() {
  if (!supabase) throw new Error('Supabase não está configurado.')
  const [{ data: authData, error: authError }, { data: storeId, error: storeError }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.rpc('current_store_id'),
  ])
  if (authError) throw new Error(authError.message)
  if (storeError) throw new Error(storeError.message)
  if (!authData.user || !storeId) throw new Error('Estabelecimento não encontrado para este usuário.')
  const { data: membership, error: membershipError } = await supabase.from('store_members')
    .select('store_id,role')
    .eq('store_id', storeId)
    .eq('user_id', authData.user.id)
    .maybeSingle()
  if (membershipError) throw new Error(membershipError.message)
  if (!membership) throw new Error('Membership da loja atual não encontrada.')
  return membership
}

// Fase 1: sessao enviada ao bridge para ele validar a reserva no banco e
// persistir o XML assinado antes de transmitir (A15). O token vive so na
// requisicao local autenticada; nunca e logado nem gravado.
async function getBridgeSupabaseSession() {
  if (!supabase || !supabaseConnection) {
    throw new Error('Supabase não está configurado para validar a reserva fiscal.')
  }
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session?.access_token) {
    throw new Error('Sessão do proprietário expirada; entre novamente antes de emitir.')
  }
  return {
    url: supabaseConnection.url,
    anonKey: supabaseConnection.anonKey,
    accessToken: data.session.access_token,
  }
}

type DiagnosticStatus = 'passed' | 'failed' | 'warning' | 'not_run' | 'blocked'
type DiagnosticGroup = 'technical' | 'homologation' | 'accreditation' | 'tax' | 'production'
type DiagnosticCheck = {
  id: string
  group: DiagnosticGroup
  label: string
  status: DiagnosticStatus
  message: string
  value?: string
}
type DiagnosticReport = {
  id: string
  startedAt: string
  completedAt: string
  platform: string
  platformVersion: string
  electronVersion: string
  environment: 'homologacao'
  productionEnabled: false
  nfeTransmitted: false
  numberReserved: false
  checks: DiagnosticCheck[]
}

declare global {
  interface Window {
    // Exposto pelo preload do Electron (Fase 0/C1+M14). O token do bridge
    // nunca chega à página: quem autentica é a closure do preload.
    supermarketBridge?: {
      fetch: (
        path: string,
        init?: { method?: string; body?: string; timeoutMs?: number },
      ) => Promise<{ status: number; body: string }>
    }
  }
}

function bridgeFetch(path: string, init: RequestInit = {}, timeoutMs?: number) {
  const desktopBridge = window.supermarketBridge
  if (desktopBridge) {
    return desktopBridge.fetch(path, {
      method: init.method || 'GET',
      body: typeof init.body === 'string' ? init.body : undefined,
      ...(timeoutMs ? { timeoutMs } : {}),
    }).then(({ status, body }) => new Response(body, {
      status,
      headers: { 'Content-Type': 'application/json' },
    })).catch(() => {
      throw new Error('A conexão com o Local Bridge do aplicativo desktop foi interrompida. Abra ou reinicie o SuperMarket Desktop.')
    })
  }
  // Navegador puro não tem acesso ao bridge autenticado (Fase 0/C1): a
  // sondagem abaixo só produz o diagnóstico para orientar o operador.
  return findDesktopBridge().then(() => {
    throw new Error('O bridge local exige a janela do aplicativo SuperMarket Desktop. Abra o aplicativo desktop para imprimir e usar o fiscal.')
  })
}

const desktopBridgePorts = [8847, 8848, 8849]
let desktopBridgeDiscovery: Promise<string> | null = null

function findDesktopBridge(): Promise<string> {
  if (desktopBridgeDiscovery) return desktopBridgeDiscovery

  desktopBridgeDiscovery = Promise.all(desktopBridgePorts.map(async port => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 1200)
    try {
      const baseUrl = `http://127.0.0.1:${port}`
      const response = await fetch(`${baseUrl}/health`, {
        signal: controller.signal,
        cache: 'no-store',
      })
      if (response.status === 401) {
        return { baseUrl: null, detail: `${port}: SuperMarket Desktop detectado, mas o bridge exige a janela do aplicativo desktop` }
      }
      if (!response.ok) {
        return { baseUrl: null, detail: `${port}: HTTP ${response.status}` }
      }
      const health = await response.json() as { bridge?: string }
      if (health.bridge === 'legacy-peripherals') {
        return { baseUrl: null, detail: `${port}: bridge legado detectado, sem suporte fiscal` }
      }
      return { baseUrl: null, detail: `${port}: serviço local incompatível` }
    } catch {
      const reason = controller.signal.aborted
        ? 'tempo limite excedido'
        : 'sem resposta ou acesso local bloqueado'
      return { baseUrl: null, detail: `${port}: ${reason}` }
    } finally {
      window.clearTimeout(timeout)
    }
  })).then(availableBridges => {
    const diagnostics = availableBridges.map(bridge => bridge.detail).join('; ')
    throw new Error(`Bridge fiscal do SuperMarket Desktop não encontrado. Diagnóstico: ${diagnostics}. Abra o aplicativo SuperMarket Desktop — impressão e fiscal funcionam na janela do aplicativo, não no navegador.`)
  }).finally(() => {
    desktopBridgeDiscovery = null
  })

  return desktopBridgeDiscovery
}

const settingsSubPages = new Set<Page>([
  'Equipamentos',
  'Integração Fiscal',
  'Diagnóstico',
  'Conexão e Banco de Dados',
  'Implantação',
])

const navItems: { label: Page; display?: string; icon: typeof Home; dividerBefore?: boolean }[] = [
  { label: 'Dashboard', display: 'Início', icon: Home },
  { label: 'Vendas', icon: CreditCard },
  { label: 'Controle de Caixa', display: 'Caixa', icon: Wallet },
  { label: 'Produtos', icon: Package },
  { label: 'Estoque', icon: Warehouse },
  { label: 'Compras', icon: ShoppingCart },
  { label: 'Fornecedores', icon: Building2 },
  { label: 'Financeiro', icon: Wallet },
  { label: 'Relatórios', icon: BarChart3 },
  { label: 'Equipamentos', icon: Printer },
  { label: 'Integração Fiscal', icon: CreditCard },
  { label: 'Diagnóstico', icon: ShieldCheck },
  { label: 'Conexão e Banco de Dados', icon: Database },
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
  product_nfe_sales_profiles?: NfeSalesProfile | NfeSalesProfile[] | null
}

type NfeSalesProfile = {
  product_id: string
  ncm: string | null
  cest: string | null
  cest_applicable?: boolean | null
  cfop: string | null
  origin: string | null
  icms: Record<string, unknown> | null
  pis: Record<string, unknown> | null
  cofins: Record<string, unknown> | null
  pis_st: Record<string, unknown> | null
  cofins_st: Record<string, unknown> | null
  ipi: Record<string, unknown> | null
  ii: Record<string, unknown> | null
  icms_uf_dest: Record<string, unknown> | null
  ibs_cbs: Record<string, unknown> | null
  imposto_seletivo: Record<string, unknown> | null
  tax_confirmed_by?: string | null
  tax_confirmed_at?: string | null
}

type NfeSalesProfileRevision = {
  revision_id: number
  operation: 'insert' | 'update'
  changed_by: string | null
  changed_at: string
  old_profile: Record<string, unknown> | null
  new_profile: Record<string, unknown>
}

function nfeSalesProfileRevisionChanges(revision: NfeSalesProfileRevision) {
  const before = revision.old_profile || {}
  const after = revision.new_profile || {}
  const labels: Record<string, string> = {
    ncm: 'NCM',
    cest: 'CEST',
    cest_applicable: 'Aplicabilidade do CEST',
    cfop: 'CFOP',
    origin: 'Origem',
    icms: 'ICMS',
    pis: 'PIS',
    cofins: 'COFINS',
    pis_st: 'PIS-ST',
    cofins_st: 'COFINS-ST',
    ipi: 'IPI',
    ii: 'Imposto de Importação',
    icms_uf_dest: 'ICMS da UF de destino',
    ibs_cbs: 'IBS/CBS',
    imposto_seletivo: 'Imposto Seletivo',
    tax_confirmed_by: 'ID do responsável pela confirmação',
    tax_confirmed_at: 'Data da confirmação fiscal',
  }
  const fields = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...fields]
    .filter(field => field !== 'updated_at' && field !== 'product_id' &&
      JSON.stringify(before[field] ?? null) !== JSON.stringify(after[field] ?? null))
    .map(field => ({
      label: labels[field] || field,
      before: before[field] == null ? 'vazio' : typeof before[field] === 'object'
        ? JSON.stringify(before[field])
        : String(before[field]),
      after: after[field] == null ? 'vazio' : typeof after[field] === 'object'
        ? JSON.stringify(after[field])
        : String(after[field]),
    }))
}

type NfeTestSale = {
  id: string
  number: string
  total: number
  subtotal: number
  discount: number
  created_at: string
  sale_items: Array<{
    product_id: string
    name: string
    quantity: number
    unit_price: number
    total: number
    products: {
      unit: string
      barcode: string | null
      product_nfe_sales_profiles: NfeSalesProfile | NfeSalesProfile[] | null
    } | Array<{
      unit: string
      barcode: string | null
      product_nfe_sales_profiles: NfeSalesProfile | NfeSalesProfile[] | null
    }> | null
  }>
  sale_payments: Array<{ method: string; amount: number }>
}

type NfeSignatureDiagnosticResult = {
  success: boolean
  status: string
  error?: string
  accessKey?: string
  number?: number
  sha256?: string
  transmitted?: false
  numberReserved?: false
  authorizationStateChanged?: false
  localArtifact?: {
    artifactId: string
    xmlPath: string
    manifestPath: string
    sha256: string
  }
  steps?: Array<{
    stage: string
    status: string
    message: string
  }>
}

type NfeLocalCertificateStatus = {
  valid: boolean
  subject: string
  issuer: string
  cnpj: string
  validFrom: string | null
  expiresAt: string | null
  isIcpBrasil: boolean
  hasClientAuth: boolean
  warnings: string[]
  errors?: string[]
}

type NfeConnectionDiagnostic = {
  model: '55'
  environment: 'homologacao'
  endpoint: string
  checks: Array<{ name: string; status: string; cStat?: string | null }>
  errorCategory: string | null
  sideEffects: {
    nfeTransmitted: false
    numberReserved: false
    fiscalDataChanged: false
    authorizationChanged: false
  }
}

const nfeDiagnosticStatusLabels: Record<string, string> = {
  valid: 'válido',
  invalid: 'inválido',
  missing: 'não configurado',
  not_checked: 'não verificado',
  connected: 'conectado',
  failed: 'falhou',
  not_tested: 'não testado',
  available: 'disponível',
  unavailable: 'indisponível',
  not_verified: 'não verificado',
}

const nfeDiagnosticErrorLabels: Record<string, string> = {
  certificate: 'certificado',
  local_storage: 'armazenamento seguro local',
  network: 'rede/DNS',
  tls: 'TLS/mTLS',
  sefaz: 'serviço SEFAZ',
  sefaz_status: 'status de serviço SEFAZ',
  configuration: 'configuração',
  unknown: 'não classificada',
}

type EmitterFiscalProfile = {
  legalName: string
  tradeName: string
  cnpj: string
  responsibleName: string
  responsibleCpf: string
  stateRegistration: string
  taxRegime: string
  email: string
  phone: string
  postalCode: string
  street: string
  number: string
  complement: string
  neighborhood: string
  city: string
  stateCode: string
}

type NfeAuthorizedResult = {
  accessKey: string
  protocol: string
  signedXml: string
  authorizedXml: string
  danfeBase64: string
  sefazStatus: string
  message: string
  authorizedAt: string | null
  authorizationAttestation: {
    payload: {
      version: 1 | 3
      documentId: string
      documentType?: 'nfe'
      environment: 'homologacao'
      accessKey: string
      protocol: string
      sefazStatus: string
      authorizedAt: string | null
      signedXml: string
      authorizedXml: string
      danfeSha256: string
      certificateChain?: string[]
    }
    signature: string
  }
  localStorageError?: string
}

type NfceAuthorizedResult = {
  accessKey: string
  protocol: string
  signedXml: string
  authorizedXml: string
  danfeBase64: string
  sefazStatus: string
  message: string
  authorizedAt: string | null
  environment: 'homologacao' | 'producao'
  qrCode: string
  authorizationAttestation: {
    payload: {
      version: 2 | 3
      documentId: string
      documentType: 'nfce'
      environment: 'homologacao' | 'producao'
      accessKey: string
      protocol: string
      sefazStatus: string
      authorizedAt: string | null
      signedXml: string
      authorizedXml: string
      danfeSha256: string
      qrCode: string | null
      certificateChain?: string[]
    }
    signature: string
  }
  localStorageError?: string
}

function salesProfileFor(
  product: { product_nfe_sales_profiles?: NfeSalesProfile | NfeSalesProfile[] | null } |
    Array<{ product_nfe_sales_profiles?: NfeSalesProfile | NfeSalesProfile[] | null }> |
    null,
): NfeSalesProfile | null {
  if (Array.isArray(product)) product = product[0] || null
  const profile = product?.product_nfe_sales_profiles
  return Array.isArray(profile) ? profile[0] || null : profile || null
}

function fiscalGroupText(value: Record<string, unknown> | null | undefined) {
  return value ? JSON.stringify(value, null, 2) : ''
}

function parseFiscalGroup(name: string, value: string): Record<string, unknown> | null {
  if (!value.trim()) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error(`${name}: informe um objeto JSON válido.`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${name}: informe um objeto JSON, por exemplo {"cst":"00"}.`)
  }
  return parsed as Record<string, unknown>
}

const noTaxPisCofinsCodes = new Set(['04', '05', '06', '07', '08', '09'])
const pisCofinsCstCodes = [
  '01', '02', '03', '04', '05', '06', '07', '08', '09',
  '49', '50', '51', '52', '53', '54', '55', '56',
  '60', '61', '62', '63', '64', '65', '66', '67',
  '70', '71', '72', '73', '74', '75', '98', '99',
]
const icmsCstCodes = ['00', '10', '20', '30', '40', '41', '50', '51', '60', '70', '90']
const icmsCsosnCodes = ['101', '102', '103', '201', '202', '203', '300', '400', '500', '900']
const ipiCstCodes = [
  '00', '01', '02', '03', '04', '05', '49',
  '50', '51', '52', '53', '54', '55', '99',
]

function fiscalGroupValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function hasValidRate(value: unknown, maximum = 100) {
  if (value === null || value === undefined || value === '') return false
  const rate = Number(value)
  return Number.isFinite(rate) && rate >= 0 && rate <= maximum
}

function getNfeSalesProfileMissingFields(
  profile: NfeSalesProfile | null,
  crt: string,
  requiresIcmsUfDest = false,
) {
  const missing: string[] = []
  if (!['1', '2', '3'].includes(crt)) missing.push('CRT confirmado do emitente')
  if (!profile) {
    return [
      ...missing,
      'perfil fiscal próprio da venda',
      'NCM',
      'CFOP',
      'origem da mercadoria',
      'confirmação da aplicabilidade do CEST',
      'CEST, se aplicável',
      crt === '1' || crt === '2' ? 'ICMS CSOSN' : crt === '3' ? 'ICMS CST' : 'ICMS CST/CSOSN conforme CRT',
      'PIS CST e alíquota conforme CST',
      'COFINS CST e alíquota conforme CST',
      'confirmação do contador ou responsável fiscal',
    ]
  }
  if (!/^\d{8}$/.test(String(profile.ncm || ''))) missing.push('NCM')
  if (!/^\d{4}$/.test(String(profile.cfop || ''))) missing.push('CFOP')
  if (!/^[0-8]$/.test(String(profile.origin || ''))) missing.push('origem da mercadoria')
  if (profile.cest_applicable === null || profile.cest_applicable === undefined) {
    missing.push('confirmação da aplicabilidade do CEST')
  } else if (profile.cest_applicable && !/^\d{7}$/.test(String(profile.cest || ''))) {
    missing.push('CEST confirmado pelo contador')
  }

  const icms = fiscalGroupValue(profile.icms)
  const usesCsosn = crt === '1' || crt === '2'
  const icmsCode = String(icms?.[usesCsosn ? 'csosn' : 'cst'] || '')
  if (!icmsCode) {
    missing.push(usesCsosn ? 'ICMS CSOSN' : 'ICMS CST')
  } else if (usesCsosn && !/^\d{3}$/.test(icmsCode)) {
    missing.push('ICMS CSOSN com 3 dígitos')
  } else if (!usesCsosn && !/^\d{2}$/.test(icmsCode)) {
    missing.push('ICMS CST com 2 dígitos')
  } else {
    const noIcmsCodes = usesCsosn ? ['102', '103', '300', '400'] : ['40', '41', '50']
    const calculatedCodes = usesCsosn ? ['900'] : ['00', '20']
    if (!noIcmsCodes.includes(icmsCode) && !calculatedCodes.includes(icmsCode)) {
      missing.push(`cálculo do ICMS ${icmsCode} não suportado pelo gerador atual`)
    } else if (calculatedCodes.includes(icmsCode) && !hasValidRate(icms?.aliquota)) {
      missing.push('alíquota ICMS conforme CST/CSOSN')
    }
    if (icms?.percentualReducaoBase !== undefined &&
        !hasValidRate(icms.percentualReducaoBase)) {
      missing.push('percentual de redução da base do ICMS')
    }
  }

  for (const [label, groupValue] of [['PIS', profile.pis], ['COFINS', profile.cofins]] as const) {
    const group = fiscalGroupValue(groupValue)
    const cst = String(group?.cst || '')
    if (!/^\d{2}$/.test(cst)) {
      missing.push(`${label} CST`)
    } else if (noTaxPisCofinsCodes.has(cst)) {
      continue
    } else if (cst === '03') {
      if (!hasValidRate(group?.aliquotaPorUnidade, Number.MAX_SAFE_INTEGER)) {
        missing.push(`${label} alíquota por unidade`)
      }
    } else if (!hasValidRate(group?.aliquota)) {
      missing.push(`${label} alíquota`)
    }
    if (group?.percentualReducaoBase !== undefined && !hasValidRate(group.percentualReducaoBase)) {
      missing.push(`${label} percentual de redução da base`)
    }
  }

  for (const [label, groupValue] of [
    ['PIS-ST', profile.pis_st],
    ['COFINS-ST', profile.cofins_st],
  ] as const) {
    const group = fiscalGroupValue(groupValue)
    if (!group) continue
    if (!hasValidRate(group.aliquota) &&
        !hasValidRate(group.aliquotaPorUnidade, Number.MAX_SAFE_INTEGER)) {
      missing.push(`${label} alíquota percentual ou por unidade`)
    }
  }

  const ipi = fiscalGroupValue(profile.ipi)
  if (ipi) {
    const cst = String(ipi.cst || '')
    if (!/^\d{2}$/.test(cst)) missing.push('IPI CST')
    else if (!['03', '04', '05', '51', '52', '53', '54', '55'].includes(cst) &&
             !hasValidRate(ipi.aliquota)) {
      missing.push('alíquota IPI conforme CST')
    }
  }
  if (profile.ii) missing.push('cálculo específico de II não disponível no gerador atual')

  const icmsUfDest = fiscalGroupValue(profile.icms_uf_dest)
  if (requiresIcmsUfDest && !icmsUfDest) {
    missing.push('ICMS da UF de destino exigido para esta operação')
  } else if (requiresIcmsUfDest &&
      (!hasValidRate(icmsUfDest?.aliquotaInterna) ||
       !hasValidRate(icmsUfDest?.aliquotaInterestadual))) {
    missing.push('alíquotas ICMS interno e interestadual da UF de destino')
  }
  if (!profile.tax_confirmed_at || !profile.tax_confirmed_by) {
    missing.push('confirmação do contador ou responsável fiscal')
  }
  return missing
}

function ProductThumbnail({ imageUrl, name = '', category = '', large = false }: {
  imageUrl: string | null
  name?: string
  category?: string
  large?: boolean
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  if (imageUrl && failedUrl !== imageUrl) {
    return (
      <span className={`product-thumbnail${large ? ' large' : ''}`} aria-hidden="true">
        <img src={imageUrl} alt="" loading="lazy" decoding="async" onError={() => setFailedUrl(imageUrl)} />
      </span>
    )
  }
  const colors = productPlaceholderColors(category || name)
  return (
    <span
      className={`product-thumbnail placeholder${large ? ' large' : ''}`}
      style={{ background: colors.background, color: colors.color }}
      aria-hidden="true"
    >
      <strong>{productInitials(name)}</strong>
      {category && <small>{category}</small>}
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
  const [roleLabel, setRoleLabel] = useState('Verificando perfil...')
  const [role, setRole] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function loadRole() {
      if (!supabase) {
        setRoleLabel('Perfil indisponível')
        return
      }
      const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
      if (storeError || !storeId) {
        if (active) setRoleLabel('Perfil não verificado')
        return
      }
      const { data, error } = await supabase.from('store_members')
        .select('role')
        .eq('store_id', storeId)
        .eq('user_id', user.id)
        .maybeSingle()
      if (!active) return
      if (error || !data?.role) {
        setRoleLabel('Perfil não verificado')
        setRole(null)
        return
      }
      setRole(data.role)
      const labels: Record<string, string> = {
        owner: 'Proprietário',
        manager: 'Gerente',
        operator: 'Operador',
      }
      setRoleLabel(labels[data.role] || 'Perfil não reconhecido')
    }
    void loadRole()
    return () => { active = false }
  }, [user.id])

  async function signOut() {
    if (!supabase) return
    await supabase.auth.signOut()
  }
  return (
    <aside className="sidebar">
      <Logo />
      <nav>
        {(role === 'operator'
          ? navItems.filter(({ label }) => ['Vendas', 'Controle de Caixa', 'Produtos', 'Estoque', 'Equipamentos'].includes(label))
          : navItems
        ).map(({ label, display, icon: Icon, dividerBefore }) => {
          const isActive = page === label || (label === 'Configurações' && settingsSubPages.has(page))
          return (
            <div key={label}>
              {dividerBefore && <div className="nav-divider" aria-hidden="true" />}
              <button className={isActive ? 'active' : ''} onClick={() => setPage(label)}>
                <Icon size={15} /> <span>{display || label}</span>
              </button>
            </div>
          )
        })}
      </nav>
      <button className="profile" type="button" onClick={() => void signOut()} title="Sair do sistema">
        <div className="avatar">{(user.email || 'U').slice(0, 2).toUpperCase()}</div>
        <div><strong>{user.email}</strong><span>{roleLabel}</span></div>
        <ChevronDown size={14} />
      </button>
    </aside>
  )
}

function Dashboard({
  onOpenDiagnostics,
  onOpenSales,
}: {
  onOpenDiagnostics: () => void
  onOpenSales: () => void
}) {
  const [activeCount, setActiveCount] = useState<number | null>(null)
  const [lowCount, setLowCount] = useState<number | null>(null)
  const [salesTotal, setSalesTotal] = useState<number | null>(null)
  const [ticket, setTicket] = useState<number | null>(null)
  const [loadErrors, setLoadErrors] = useState({ active: false, stock: false, sales: false, recent: false })
  const [recentSales, setRecentSales] = useState<Array<{ number: string; total: number }>>([])
  useEffect(() => {
    let active = true
    async function loadDashboard() {
      if (!supabase) {
        setLoadErrors({ active: true, stock: true, sales: true, recent: true })
        return
      }
      const [activeResult, stockResult, salesResult, recentResult] = await Promise.all([
        supabase.from('products').select('id', { count: 'exact', head: true }).eq('status', 'active'),
        supabase.from('products').select('stock,minimum_stock').eq('status', 'active'),
        supabase.from('sales').select('total').eq('status', 'completed'),
        supabase.from('sales').select('number,total').eq('status', 'completed').order('created_at', { ascending: false }).limit(5),
      ])
      if (!active) return
      setLoadErrors({
        active: Boolean(activeResult.error),
        stock: Boolean(stockResult.error),
        sales: Boolean(salesResult.error),
        recent: Boolean(recentResult.error),
      })
      if (!activeResult.error) setActiveCount(activeResult.count)
      if (!stockResult.error) {
        setLowCount((stockResult.data || []).filter(row => Number(row.stock) <= Number(row.minimum_stock)).length)
      }
      if (!salesResult.error) {
        const rows = salesResult.data || []
        const total = rows.reduce((sum, row) => sum + Number(row.total), 0)
        setSalesTotal(total)
        setTicket(rows.length ? total / rows.length : 0)
      }
      if (!recentResult.error) {
        setRecentSales((recentResult.data || []) as Array<{ number: string; total: number }>)
      }
    }
    void loadDashboard()
    return () => { active = false }
  }, [])
  const cards = [
    { title: 'Vendas Totais', value: salesTotal === null ? loadErrors.sales ? 'Falha ao carregar' : 'Carregando...' : salesTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), change: 'Vendas concluídas', icon: TrendingUp, tone: 'green' },
    { title: 'Produtos Ativos', value: activeCount === null ? loadErrors.active ? 'Falha ao carregar' : 'Carregando...' : String(activeCount), change: 'Catálogo', icon: Package, tone: 'blue' },
    { title: 'Estoque Baixo', value: lowCount === null ? loadErrors.stock ? 'Falha ao carregar' : 'Carregando...' : String(lowCount), change: 'Estoque crítico', icon: Package, tone: 'orange' },
    { title: 'Ticket Médio', value: ticket === null ? loadErrors.sales ? 'Falha ao carregar' : 'Carregando...' : ticket.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), change: 'Por venda', icon: Users, tone: 'purple' },
  ]
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><BarChart3 size={21} /></span><div><h1>Dashboard</h1><p>Visão geral da sua loja</p></div></div><span className="period">Dados atuais do estabelecimento</span></div>
      <div className="metric-grid">{cards.map(({ title, value, change, icon: Icon, tone }) => <div className="metric-card" key={title}><div><span>{title}</span><strong>{value}</strong><small className={tone === 'orange' ? 'down' : 'up'}>{change.startsWith('-') ? '↓' : '↑'} {change}</small></div><div className={`metric-icon ${tone}`}><Icon size={22} /></div></div>)}</div>
      <div className="dashboard-grid">
        <section className="panel chart-panel"><div className="panel-head"><h2>Resumo de vendas</h2><span>{salesTotal === null ? loadErrors.sales ? 'Falha ao carregar' : 'Carregando' : salesTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span></div><div className="chart empty-chart">{recentSales.length ? <><CreditCard size={38}/><strong>{recentSales.length} venda(s) recente(s)</strong><small>Valores consultados no histórico de vendas.</small></> : <><BarChart3 size={38}/><strong>{loadErrors.recent ? 'Falha ao consultar vendas' : 'Nenhuma venda registrada'}</strong><small>{loadErrors.recent ? 'Verifique o acesso ao banco na Central de Validação.' : 'O histórico será preenchido pelo módulo de PDV.'}</small></>}</div></section>
        <section className="panel best-panel"><div className="panel-head"><h2>Vendas Recentes</h2><button className="text-button" onClick={onOpenSales}>Ver histórico</button></div>{recentSales.length ? <div className="best-list">{recentSales.map((sale, index) => <div key={sale.number}><b>{index + 1}</b><span className="product-thumb">🧾</span><strong>{sale.number}</strong><em>{Number(sale.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</em></div>)}</div> : <div className="table-empty">{loadErrors.recent ? 'Não foi possível consultar as vendas.' : 'Nenhuma venda encontrada.'}</div>}</section>
        <section className="panel status-panel"><h2>Status da Loja</h2><div className="status-main"><span className="status-unverified"><CircleAlert size={38} /></span><strong>Status não verificado</strong><small>Consulte as conexões e pendências<br/>na Central de Validação.</small><button className="text-button" onClick={onOpenDiagnostics}>Abrir diagnóstico</button></div></section>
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
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [savedProductId, setSavedProductId] = useState<string | null>(null)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(product?.image_url || null)
  const [removeImage, setRemoveImage] = useState(false)

  function chooseImage(file?: File) {
    if (!file) return
    const problem = validateProductImageFile(file)
    if (problem) {
      setError(problem)
      return
    }
    setError('')
    setImageFile(file)
    setRemoveImage(false)
    setImagePreview(URL.createObjectURL(file))
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setError('')
    try {
      const membership = await getCurrentStoreMembership()
      if (!['owner', 'manager'].includes(membership.role)) {
        throw new Error('Somente proprietários e gerentes podem cadastrar ou alterar produtos.')
      }

      const storeId = membership.store_id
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
      // Foto do produto: sobe para o bucket da loja e grava a URL pública.
      // Falha aqui não desfaz o produto; avisa e mantém o cadastro aberto.
      if (removeImage && product?.image_url) {
        const oldPath = productImagePathFromUrl(product.image_url)
        if (oldPath) await supabase.storage.from(PRODUCT_IMAGE_BUCKET).remove([oldPath])
        const { error: clearError } = await supabase.from('products')
          .update({ image_url: null }).eq('id', productId)
        if (clearError) {
          onSaved()
          setError(`Produto salvo, mas a foto não foi removida: ${clearError.message}`)
          return
        }
      } else if (imageFile) {
        const path = productImagePath(storeId, productId, imageFile.type)
        const { error: uploadError } = await supabase.storage
          .from(PRODUCT_IMAGE_BUCKET)
          .upload(path, imageFile, { upsert: true, contentType: imageFile.type })
        if (uploadError) {
          onSaved()
          setError(`Produto salvo, mas a foto não subiu: ${uploadError.message}. Aplique a migration de imagens (202612260013) se o bucket ainda não existir.`)
          return
        }
        const { data: publicUrl } = supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path)
        const { error: imageError } = await supabase.from('products')
          .update({ image_url: `${publicUrl.publicUrl}?v=${Date.now()}` }).eq('id', productId)
        if (imageError) {
          onSaved()
          setError(`Produto salvo, mas a foto não foi vinculada: ${imageError.message}`)
          return
        }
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
            <div className="wide product-image-field">
              <span>Foto do produto (aparece no PDV)</span>
              <div className="product-image-row">
                <ProductThumbnail imageUrl={removeImage ? null : imagePreview} name={form.name} category={form.category} large/>
                <div className="product-image-actions">
                  <label className="secondary-button">{imagePreview && !removeImage ? 'Trocar foto' : 'Enviar foto'}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={e => chooseImage(e.target.files?.[0])}/></label>
                  {imagePreview && !removeImage && <button type="button" className="secondary-button danger" onClick={() => { setRemoveImage(true); setImageFile(null) }}>Remover foto</button>}
                  <small>JPG, PNG, WebP ou GIF até 2 MB. Sem foto, o PDV mostra as iniciais do produto.</small>
                </div>
              </div>
            </div>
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
  const [productFilter, setProductFilter] = useState<'all' | 'active' | 'inactive' | 'low_stock'>('all')
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<Product | null | undefined>(undefined)

  async function load() {
    if (!supabase) return
    const { data, error: requestError } = await supabase
      .from('products')
      .select('*,categories!products_category_id_fkey(name),brands!products_brand_id_fkey(name),product_nfe_sales_profiles(*)')
      .order('name')
    if (requestError) setError(requestError.message)
    setProducts((data || []) as Product[])
    setLoading(false)
  }

  useEffect(() => {
    if (supabase) void load()
  }, [])
  const filtered = useMemo(() => products.filter(p =>
    p.name.toLowerCase().includes(query.toLowerCase()) ||
    (p.barcode || '').includes(query) ||
    (p.categories?.name || '').toLowerCase().includes(query.toLowerCase())
  ).filter(product => {
    if (productFilter === 'active') return product.status === 'active'
    if (productFilter === 'inactive') return product.status === 'inactive'
    if (productFilter === 'low_stock') {
      return product.status === 'active' && Number(product.stock) <= Number(product.minimum_stock)
    }
    return true
  }), [query, productFilter, products])

  function refreshProducts() {
    setLoading(true)
    setError('')
    void load()
  }

  // Planilha CSV que acumula todos os produtos (manual + nota de entrada),
  // pronta para cadastrar. Preço de venda vai só para leitura: importar de
  // volta nunca altera o valor de produto existente.
  async function exportProductsCsv() {
    if (!supabase) return
    setError('')
    try {
      const originByProduct = new Map<string, string>()
      const { data: createdItems } = await supabase.from('incoming_nfe_items')
        .select('product_id,note_id')
        .eq('match_via', 'created')
        .not('product_id', 'is', null)
      const noteIds = [...new Set((createdItems || []).map(item => item.note_id as string))]
      if (noteIds.length) {
        const { data: notes } = await supabase.from('incoming_nfe_notes')
          .select('id,issuer_name').in('id', noteIds)
        const issuerByNote = new Map((notes || []).map(note => [note.id as string, note.issuer_name as string]))
        for (const item of createdItems || []) {
          const issuer = issuerByNote.get(item.note_id as string)
          if (item.product_id && issuer && !originByProduct.has(item.product_id as string)) {
            originByProduct.set(item.product_id as string, `nota de entrada — ${issuer}`)
          }
        }
      }
      const rows: ProductCsvRow[] = products.map(product => {
        const profile = Array.isArray(product.product_nfe_sales_profiles)
          ? product.product_nfe_sales_profiles[0]
          : product.product_nfe_sales_profiles
        const group = (value: Record<string, unknown> | null | undefined) => value || {}
        const icms = group(profile?.icms)
        const pis = group(profile?.pis)
        const cofins = group(profile?.cofins)
        const rate = (value: unknown) => typeof value === 'number' ? value : null
        return {
          internalCode: product.id,
          barcode: product.barcode || '',
          name: product.name,
          description: product.description || '',
          brand: product.brands?.name || '',
          category: product.categories?.name || '',
          unit: product.unit,
          weighed: product.is_weighed,
          ncm: profile?.ncm || '',
          cest: profile?.cest || '',
          cfop: profile?.cfop || '',
          icmsCode: String(icms.cst ?? icms.csosn ?? ''),
          icmsRate: rate(icms.aliquota),
          pisCst: String(pis.cst ?? ''),
          pisRate: rate(pis.aliquota),
          cofinsCst: String(cofins.cst ?? ''),
          cofinsRate: rate(cofins.aliquota),
          costPrice: Number(product.cost_price),
          stock: Number(product.stock),
          minimumStock: Number(product.minimum_stock),
          salePrice: Number(product.sale_price),
          taxConfirmed: profile ? Boolean(profile.tax_confirmed_by && profile.tax_confirmed_at) : null,
          origin: originByProduct.get(product.id) || 'manual',
          imageUrl: product.image_url || '',
        }
      })
      const url = URL.createObjectURL(new Blob([buildProductsCsv(rows)], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'produtos_zenira.csv'
      link.click()
      URL.revokeObjectURL(url)
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'Não foi possível exportar a planilha.')
    }
  }

  async function removeProduct(product: Product) {
    if (!supabase || !window.confirm(`Excluir "${product.name}"?`)) return
    const { error: requestError } = await supabase.from('products').delete().eq('id', product.id)
    if (requestError) setError(requestError.message)
    else refreshProducts()
  }

  return (
    <div className="products-grid">
      <section className="panel product-table-panel">
        <div className="product-title"><div><h1>Produtos</h1><p>Gerenciamento de produtos da loja</p></div><button className="new-product" onClick={() => setEditing(null)}><Plus size={16}/> Novo Produto <ChevronDown size={13}/></button></div>
        <div className="table-tools"><label><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar por nome, código ou categoria..."/></label><select className="filter" aria-label="Filtrar produtos" value={productFilter} onChange={event => {
          const value = event.target.value
          if (value === 'all' || value === 'active' || value === 'inactive' || value === 'low_stock') setProductFilter(value)
        }}><option value="all">Todos</option><option value="active">Ativos</option><option value="inactive">Inativos</option><option value="low_stock">Estoque baixo</option></select></div>
        {error && <div className="auth-message table-error">{error}</div>}
        {loading ? <div className="table-empty">Carregando produtos...</div> : (
          <table><thead><tr><th>Código</th><th>Produto</th><th>Categoria</th><th>Unidade</th><th>Preço Venda</th><th>Estoque</th><th>Status</th><th>Ações</th></tr></thead><tbody>{filtered.map(p => <tr key={p.id}><td>{p.barcode || '-'}</td><td><span className="product-name-cell"><ProductThumbnail imageUrl={p.image_url} name={p.name} category={p.categories?.name || ''}/><span>{p.name}</span></span></td><td>{p.categories?.name || '-'}</td><td>{p.unit}</td><td>{p.sale_price.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td><td>{Number(p.stock).toLocaleString('pt-BR')}</td><td><span className={`status ${p.status === 'inactive' ? 'low' : 'active'}`}>{p.status === 'inactive' ? 'Inativo' : 'Ativo'}</span></td><td><button className="table-action" onClick={() => setEditing(p)}><Edit3 size={15}/></button><button className="table-action danger" onClick={() => void removeProduct(p)}><Trash2 size={15}/></button></td></tr>)}</tbody></table>
        )}
        {!loading && filtered.length === 0 && <div className="table-empty">Nenhum produto encontrado.</div>}
        <div className="table-footer"><span>{filtered.length} produto(s)</span></div>
      </section>
      <section className="panel import-panel"><div className="import-title"><h1>Importar Produtos</h1><p>Importe produtos em massa via Excel ou CSV</p></div><button className="dropzone" onClick={openImport}><CloudUpload size={52} strokeWidth={1.4}/><strong>Arraste sua planilha aqui</strong><span>ou clique para selecionar</span><small>XLSX ou CSV • Máx. 10MB</small></button><button className="template" onClick={() => void exportProductsCsv()}><Download size={14}/> Exportar planilha CSV de produtos</button><button className="template" onClick={() => downloadTemplate()}><Download size={14}/> Baixar modelo CSV</button><p className="import-note">A planilha acumula todos os produtos, inclusive os criados das notas de entrada. Importar de volta cadastra e atualiza sem mexer no preço de venda de quem já existe.</p><div className="import-footer"><button onClick={openImport}>Importar <ChevronRight size={15}/></button></div></section>
      {editing !== undefined && <ProductModal product={editing} close={() => setEditing(undefined)} onSaved={refreshProducts} />}
    </div>
  )
}

type NfeProfileForm = {
  ncm: string
  cest: string
  cestApplicable: '' | 'yes' | 'no'
  cfop: string
  origin: string
  icmsCode: string
  icmsRate: string
  icmsReduction: string
  pisCst: string
  pisRate: string
  pisPerUnit: string
  pisReduction: string
  cofinsCst: string
  cofinsRate: string
  cofinsPerUnit: string
  cofinsReduction: string
  pisStRate: string
  pisStPerUnit: string
  pisStIncluded: '' | '0' | '1'
  cofinsStRate: string
  cofinsStPerUnit: string
  cofinsStIncluded: '' | '0' | '1'
  ipiCst: string
  ipiRate: string
  ii: string
  icmsUfDest: string
  ibsCbs: string
  impostoSeletivo: string
  confirmed: boolean
}

type NfeFiscalProduct = {
  id: string
  name: string
  status: 'active' | 'inactive'
  product_nfe_sales_profiles: NfeSalesProfile | NfeSalesProfile[] | null
}

function emptyNfeProfileForm(): NfeProfileForm {
  return {
    ncm: '',
    cest: '',
    cestApplicable: '',
    cfop: '',
    origin: '',
    icmsCode: '',
    icmsRate: '',
    icmsReduction: '',
    pisCst: '',
    pisRate: '',
    pisPerUnit: '',
    pisReduction: '',
    cofinsCst: '',
    cofinsRate: '',
    cofinsPerUnit: '',
    cofinsReduction: '',
    pisStRate: '',
    pisStPerUnit: '',
    pisStIncluded: '',
    cofinsStRate: '',
    cofinsStPerUnit: '',
    cofinsStIncluded: '',
    ipiCst: '',
    ipiRate: '',
    ii: '',
    icmsUfDest: '',
    ibsCbs: '',
    impostoSeletivo: '',
    confirmed: false,
  }
}

function profileFormFrom(profile: NfeSalesProfile | null): NfeProfileForm {
  const form = emptyNfeProfileForm()
  if (!profile) return form
  const icms = fiscalGroupValue(profile.icms)
  const pis = fiscalGroupValue(profile.pis)
  const cofins = fiscalGroupValue(profile.cofins)
  const pisSt = fiscalGroupValue(profile.pis_st)
  const cofinsSt = fiscalGroupValue(profile.cofins_st)
  const ipi = fiscalGroupValue(profile.ipi)
  const groupField = (group: Record<string, unknown> | null, key: string) =>
    group?.[key] === undefined || group[key] === null ? '' : String(group[key])
  return {
    ...form,
    ncm: profile.ncm || '',
    cest: profile.cest || '',
    cestApplicable: profile.cest_applicable === true ? 'yes' : profile.cest_applicable === false ? 'no' : '',
    cfop: profile.cfop || '',
    origin: profile.origin || '',
    icmsCode: groupField(icms, 'csosn') || groupField(icms, 'cst'),
    icmsRate: groupField(icms, 'aliquota'),
    icmsReduction: groupField(icms, 'percentualReducaoBase'),
    pisCst: groupField(pis, 'cst'),
    pisRate: groupField(pis, 'aliquota'),
    pisPerUnit: groupField(pis, 'aliquotaPorUnidade'),
    pisReduction: groupField(pis, 'percentualReducaoBase'),
    cofinsCst: groupField(cofins, 'cst'),
    cofinsRate: groupField(cofins, 'aliquota'),
    cofinsPerUnit: groupField(cofins, 'aliquotaPorUnidade'),
    cofinsReduction: groupField(cofins, 'percentualReducaoBase'),
    pisStRate: groupField(pisSt, 'aliquota'),
    pisStPerUnit: groupField(pisSt, 'aliquotaPorUnidade'),
    pisStIncluded: ['0', '1'].includes(groupField(pisSt, 'compoeTotal'))
      ? groupField(pisSt, 'compoeTotal') as '0' | '1'
      : '',
    cofinsStRate: groupField(cofinsSt, 'aliquota'),
    cofinsStPerUnit: groupField(cofinsSt, 'aliquotaPorUnidade'),
    cofinsStIncluded: ['0', '1'].includes(groupField(cofinsSt, 'compoeTotal'))
      ? groupField(cofinsSt, 'compoeTotal') as '0' | '1'
      : '',
    ipiCst: groupField(ipi, 'cst'),
    ipiRate: groupField(ipi, 'aliquota'),
    ii: fiscalGroupText(profile.ii),
    icmsUfDest: fiscalGroupText(profile.icms_uf_dest),
    ibsCbs: fiscalGroupText(profile.ibs_cbs),
    impostoSeletivo: fiscalGroupText(profile.imposto_seletivo),
    confirmed: Boolean(profile.tax_confirmed_by && profile.tax_confirmed_at),
  }
}

function ProductNfeProfilesPage({ onOpenIssuerSettings }: { onOpenIssuerSettings: () => void }) {
  const [products, setProducts] = useState<NfeFiscalProduct[]>([])
  const [selectedProductId, setSelectedProductId] = useState('')
  const [profileHistoryResult, setProfileHistoryResult] = useState<{
    productId: string
    refresh: number
    revisions: NfeSalesProfileRevision[]
    error: string
  } | null>(null)
  const [profileHistoryRefresh, setProfileHistoryRefresh] = useState(0)
  const [crt, setCrt] = useState('')
  const [taxRegime, setTaxRegime] = useState('')
  const [search, setSearch] = useState('')
  const [form, setForm] = useState<NfeProfileForm>(emptyNfeProfileForm)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [canManage, setCanManage] = useState(false)
  const [message, setMessage] = useState('')

  const selectedProduct = products.find(product => product.id === selectedProductId) || null
  const filteredProducts = useMemo(() => products.filter(product =>
    product.name.toLowerCase().includes(search.toLowerCase())
  ), [products, search])


  useEffect(() => {
    if (!supabase) return
    async function load() {
      const { data: storeId, error: storeError } = await supabase!.rpc('current_store_id')
      if (storeError || !storeId) {
        setMessage(storeError?.message || 'Estabelecimento não encontrado.')
        setLoading(false)
        return
      }
      const [membershipResult, storeResult, configurationResult, productsResult] = await Promise.all([
        supabase!.from('store_members').select('role').eq('store_id', storeId).limit(1).maybeSingle(),
        supabase!.from('stores').select('tax_regime').eq('id', storeId).maybeSingle(),
        supabase!.from('fiscal_configurations').select('nfe_crt').eq('store_id', storeId).maybeSingle(),
        supabase!.from('products')
          .select('id,name,status,product_nfe_sales_profiles(*)')
          .eq('store_id', storeId)
          .order('name'),
      ])
      const requestError = membershipResult.error || storeResult.error ||
        configurationResult.error || productsResult.error
      if (requestError) {
        setMessage(`Não foi possível carregar perfis fiscais: ${requestError.message}`)
      } else {
        setCanManage(['owner', 'manager'].includes(membershipResult.data?.role || ''))
        setTaxRegime(storeResult.data?.tax_regime || '')
        setCrt(configurationResult.data?.nfe_crt || '')
        const loadedProducts = (productsResult.data || []) as NfeFiscalProduct[]
        setProducts(loadedProducts)
        const firstProduct = loadedProducts[0] || null
        setSelectedProductId(firstProduct?.id || '')
        setForm(profileFormFrom(salesProfileFor(firstProduct)))
      }
      setLoading(false)
    }
    void load()
  }, [])

  useEffect(() => {
    let active = true
    if (!supabase || !selectedProductId || !canManage) return () => { active = false }
    void supabase.from('product_nfe_sales_profile_revisions')
      .select('revision_id,operation,changed_by,changed_at,old_profile,new_profile')
      .eq('product_id', selectedProductId)
      .order('changed_at', { ascending: false })
      .limit(10)
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          setProfileHistoryResult({
            productId: selectedProductId,
            refresh: profileHistoryRefresh,
            revisions: [],
            error:
            error.code === '42P01' || error.code === 'PGRST205'
              ? 'O histórico ainda não está instalado. Aplique a migration 202612200001_nfe_sales_profile_history.sql.'
              : `Não foi possível carregar o histórico fiscal: ${error.message}`,
          })
        } else {
          setProfileHistoryResult({
            productId: selectedProductId,
            refresh: profileHistoryRefresh,
            revisions: (data || []) as NfeSalesProfileRevision[],
            error: '',
          })
        }
      })

    return () => { active = false }
  }, [selectedProductId, canManage, profileHistoryRefresh])

  function updateForm<K extends keyof NfeProfileForm>(field: K, value: NfeProfileForm[K]) {
    if (field === 'icmsCode') {
      const code = String(value)
      const usesCsosn = crt === '1' || crt === '2'
      const needsRate = (usesCsosn && code === '900') ||
        (!usesCsosn && ['00', '20'].includes(code))
      setForm(current => ({
        ...current,
        icmsCode: code,
        icmsRate: needsRate ? current.icmsRate : '',
        icmsReduction: needsRate && (code === '20' || code === '900') ? current.icmsReduction : '',
        confirmed: false,
      }))
      return
    }
    if (field === 'pisCst' || field === 'cofinsCst') {
      const code = String(value)
      const exempt = noTaxPisCofinsCodes.has(code)
      const perUnit = code === '03'
      const percentage = Boolean(code) && !exempt && !perUnit
      setForm(current => ({
        ...current,
        [field]: code,
        ...(field === 'pisCst'
          ? {
            pisRate: percentage ? current.pisRate : '',
            pisPerUnit: perUnit ? current.pisPerUnit : '',
            pisReduction: percentage ? current.pisReduction : '',
          }
          : {
            cofinsRate: percentage ? current.cofinsRate : '',
            cofinsPerUnit: perUnit ? current.cofinsPerUnit : '',
            cofinsReduction: percentage ? current.cofinsReduction : '',
          }),
        confirmed: false,
      }))
      return
    }
    if (field === 'ipiCst') {
      const code = String(value)
      const rateApplies = Boolean(code) && !['03', '04', '05', '51', '52', '53', '54', '55'].includes(code)
      setForm(current => ({
        ...current,
        ipiCst: code,
        ipiRate: rateApplies ? current.ipiRate : '',
        confirmed: false,
      }))
      return
    }
    setForm(current => ({ ...current, [field]: value, confirmed: field === 'confirmed' ? Boolean(value) : false }))
  }

  function buildTaxGroup(
    codeKey: 'cst' | 'csosn',
    code: string,
    rate: string,
    perUnit: string,
    reduction = '',
  ) {
    const group: Record<string, unknown> = {}
    if (code) group[codeKey] = code
    if (rate.trim()) group.aliquota = Number(rate)
    if (perUnit.trim()) group.aliquotaPorUnidade = Number(perUnit)
    if (reduction.trim()) group.percentualReducaoBase = Number(reduction)
    return Object.keys(group).length ? group : null
  }

  function validateNumericField(value: string, label: string, maximum = 100) {
    if (!value.trim()) return
    if (!hasValidRate(value, maximum)) {
      throw new Error(`${label}: informe um número entre 0 e ${maximum}.`)
    }
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault()
    if (!supabase || !selectedProduct) return
    if (!canManage) {
      setMessage('Somente proprietários e gerentes podem alterar perfis fiscais.')
      return
    }
    setSaving(true)
    setMessage('')
    try {
      if (form.ncm && !/^\d{8}$/.test(form.ncm)) throw new Error('NCM deve conter 8 dígitos.')
      if (form.cest && !/^\d{7}$/.test(form.cest)) throw new Error('CEST deve conter 7 dígitos.')
      if (form.cfop && !/^\d{4}$/.test(form.cfop)) throw new Error('CFOP deve conter 4 dígitos.')
      if (form.origin && !/^[0-8]$/.test(form.origin)) throw new Error('Origem deve ser um código entre 0 e 8.')
      if (form.icmsCode && !new RegExp(`^\\d{${crt === '1' || crt === '2' ? 3 : 2}}$`).test(form.icmsCode)) {
        throw new Error(crt === '1' || crt === '2'
          ? 'CSOSN deve conter 3 dígitos conforme o CRT.'
          : 'CST do ICMS deve conter 2 dígitos conforme o CRT.')
      }
      for (const [value, label] of [
        [form.icmsRate, 'Alíquota ICMS'],
        [form.icmsReduction, 'Redução da base do ICMS'],
        [form.pisRate, 'Alíquota PIS'],
        [form.pisReduction, 'Redução da base do PIS'],
        [form.cofinsRate, 'Alíquota COFINS'],
        [form.cofinsReduction, 'Redução da base do COFINS'],
        [form.ipiRate, 'Alíquota IPI'],
        [form.pisStRate, 'Alíquota PIS-ST'],
        [form.cofinsStRate, 'Alíquota COFINS-ST'],
      ]) validateNumericField(value, label)
      for (const [value, label] of [
        [form.pisPerUnit, 'Alíquota PIS por unidade'],
        [form.cofinsPerUnit, 'Alíquota COFINS por unidade'],
        [form.pisStPerUnit, 'Alíquota PIS-ST por unidade'],
        [form.cofinsStPerUnit, 'Alíquota COFINS-ST por unidade'],
      ]) validateNumericField(value, label, Number.MAX_SAFE_INTEGER)
      if (form.pisCst && !/^\d{2}$/.test(form.pisCst)) throw new Error('CST do PIS deve conter 2 dígitos.')
      if (form.cofinsCst && !/^\d{2}$/.test(form.cofinsCst)) throw new Error('CST do COFINS deve conter 2 dígitos.')
      if (form.ipiCst && !/^\d{2}$/.test(form.ipiCst)) throw new Error('CST do IPI deve conter 2 dígitos.')

      const usesCsosn = crt === '1' || crt === '2'
      const pisSt = buildTaxGroup('cst', '', form.pisStRate, form.pisStPerUnit)
      const cofinsSt = buildTaxGroup('cst', '', form.cofinsStRate, form.cofinsStPerUnit)
      if (pisSt && form.pisStIncluded !== '') pisSt.compoeTotal = Number(form.pisStIncluded)
      if (cofinsSt && form.cofinsStIncluded !== '') cofinsSt.compoeTotal = Number(form.cofinsStIncluded)
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError) throw new Error(userError.message)
      const fiscalProfile: NfeSalesProfile = {
        product_id: selectedProduct.id,
        ncm: form.ncm.trim() || null,
        cest: form.cest.trim() || null,
        cest_applicable: form.cestApplicable === '' ? null : form.cestApplicable === 'yes',
        cfop: form.cfop.trim() || null,
        origin: form.origin || null,
        icms: buildTaxGroup(usesCsosn ? 'csosn' : 'cst', form.icmsCode, form.icmsRate, '', form.icmsReduction),
        pis: buildTaxGroup('cst', form.pisCst, form.pisRate, form.pisPerUnit, form.pisReduction),
        cofins: buildTaxGroup('cst', form.cofinsCst, form.cofinsRate, form.cofinsPerUnit, form.cofinsReduction),
        pis_st: pisSt,
        cofins_st: cofinsSt,
        ipi: buildTaxGroup('cst', form.ipiCst, form.ipiRate, ''),
        ii: parseFiscalGroup('II', form.ii),
        icms_uf_dest: parseFiscalGroup('ICMS da UF de destino', form.icmsUfDest),
        ibs_cbs: parseFiscalGroup('IBS/CBS', form.ibsCbs),
        imposto_seletivo: parseFiscalGroup('Imposto Seletivo', form.impostoSeletivo),
        tax_confirmed_by: form.confirmed ? userData.user?.id || null : null,
        tax_confirmed_at: form.confirmed ? new Date().toISOString() : null,
      }
      if (form.confirmed) {
        if (!fiscalProfile.tax_confirmed_by) {
          throw new Error('Não foi possível identificar o usuário para registrar a confirmação.')
        }
        const missing = getNfeSalesProfileMissingFields({
          ...fiscalProfile,
          tax_confirmed_by: fiscalProfile.tax_confirmed_by,
          tax_confirmed_at: fiscalProfile.tax_confirmed_at,
        } as NfeSalesProfile, crt).filter(field =>
          field !== 'confirmação do contador ou responsável fiscal'
        )
        if (missing.length) {
          throw new Error(`Antes de confirmar com o contador, complete: ${missing.join(', ')}.`)
        }
      }

      const { data, error } = await supabase.from('product_nfe_sales_profiles')
        .upsert(fiscalProfile, { onConflict: 'product_id' })
        .select('*')
        .single()
      if (error) {
        if (error.code === '42703' || error.code === 'PGRST204') {
          throw new Error('A estrutura de confirmação fiscal ainda não está instalada. Aplique a migration 202612190027_nfe_sales_profile_review.sql.')
        }
        throw new Error(error.message)
      }
      const savedProfile = data as NfeSalesProfile
      setProducts(current => current.map(product => product.id === selectedProduct.id
        ? { ...product, product_nfe_sales_profiles: savedProfile }
        : product))
      setForm(profileFormFrom(savedProfile))
      setProfileHistoryRefresh(current => current + 1)
      setMessage('Perfil de venda salvo. Os valores fiscais não foram inferidos nem copiados de compras.')
    } catch (saveError) {
      setMessage(saveError instanceof Error ? saveError.message : 'Não foi possível salvar o perfil fiscal.')
    } finally {
      setSaving(false)
    }
  }

  const filteredSelectedProfile = salesProfileFor(selectedProduct)
  const selectedMissingFields = getNfeSalesProfileMissingFields(filteredSelectedProfile, crt)
  const activeProducts = products.filter(product => product.status === 'active')
  const hasCurrentProfileHistory = profileHistoryResult?.productId === selectedProductId &&
    profileHistoryResult.refresh === profileHistoryRefresh
  const profileHistory = hasCurrentProfileHistory ? profileHistoryResult.revisions : []
  const profileHistoryLoading = Boolean(selectedProductId && canManage && !hasCurrentProfileHistory)
  const profileHistoryError = !canManage
    ? 'Histórico fiscal disponível somente para proprietários e gerentes.'
    : hasCurrentProfileHistory
      ? profileHistoryResult.error
      : ''
  const profileCount = activeProducts.filter(product =>
    getNfeSalesProfileMissingFields(salesProfileFor(product), crt).length === 0
  ).length
  const icmsCodeLabel = crt === '1' || crt === '2' ? 'CSOSN' : 'CST ICMS'
  const icmsRateNeeded = (crt === '1' || crt === '2')
    ? form.icmsCode === '900'
    : ['00', '20'].includes(form.icmsCode)

  return (
    <>
      <div className="title-row">
        <div><span className="title-icon"><Receipt size={21}/></span><div><h1>Perfil Tributário de Venda</h1><p>Dados independentes das notas de compra</p></div></div>
        <button className="period" onClick={onOpenIssuerSettings}>Configurar emitente e CRT</button>
      </div>
      <section className="panel nfe-profile-summary">
        <strong>{profileCount} de {activeProducts.length} produto(s) ativo(s) prontos para NF-e</strong>
        <span>Regime cadastrado: {taxRegime || 'não informado'} • CRT confirmado: {crt || 'pendente'}</span>
        {!crt && <small>O CRT não é inferido. Selecione-o em Integração Fiscal conforme confirmação do contador.</small>}
      </section>
      <div className="nfe-profile-layout">
        <section className="panel nfe-profile-products">
          <label className="table-search"><Search size={15}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar produto..." /></label>
          {loading ? <div className="table-empty">Carregando produtos...</div> : filteredProducts.map(product => {
            const profile = salesProfileFor(product)
            const missing = getNfeSalesProfileMissingFields(profile, crt)
            return (
              <button
                type="button"
                key={product.id}
                className={`nfe-profile-product ${selectedProductId === product.id ? 'selected' : ''}`}
                onClick={() => {
                  if (selectedProductId === product.id) return
                  setSelectedProductId(product.id)
                  setForm(profileFormFrom(salesProfileFor(product)))
                }}
              >
                <span><strong>{product.name}</strong><small>{product.status === 'inactive' ? 'Inativo' : 'Ativo'}</small></span>
                <em className={missing.length ? 'pending' : 'ready'}>{missing.length ? `${missing.length} pendência(s)` : 'Confirmado'}</em>
              </button>
            )
          })}
          {!loading && filteredProducts.length === 0 && <div className="table-empty">Nenhum produto encontrado.</div>}
        </section>
        <form className="panel nfe-profile-editor" onSubmit={event => void saveProfile(event)}>
          {!selectedProduct ? <div className="table-empty">Cadastre ou selecione um produto para configurar o perfil fiscal.</div> : (
            <>
              <div className="nfe-profile-editor-heading">
                <div><h2>{selectedProduct.name}</h2><p>{selectedMissingFields.length ? 'Pendências antes de preparar a NF-e:' : 'Perfil fiscal confirmado.'}</p></div>
                <span className={selectedMissingFields.length ? 'pending' : 'ready'}>{selectedMissingFields.length ? `${selectedMissingFields.length} pendência(s)` : 'Pronto'}</span>
              </div>
              {selectedMissingFields.length > 0 && <ul className="nfe-profile-pending">{selectedMissingFields.map(field => <li key={field}>{field}</li>)}</ul>}
              <p className="nfe-profile-note">Preencha somente códigos, alíquotas e tratamentos confirmados pelo contador ou responsável fiscal. Salvar informações incompletas é permitido; preparar uma NF-e não é.</p>
              <div className="form-grid">
                <label>NCM<input value={form.ncm} maxLength={8} onChange={event => updateForm('ncm', onlyDigits(event.target.value))} placeholder="8 dígitos" /></label>
                <label>CFOP<input value={form.cfop} maxLength={4} onChange={event => updateForm('cfop', onlyDigits(event.target.value))} placeholder="4 dígitos, conforme operação" /></label>
                <label>Origem da mercadoria
                  <select value={form.origin} onChange={event => updateForm('origin', event.target.value)}>
                    <option value="">Não informado</option>
                    <option value="0">0 — Nacional</option><option value="1">1 — Importação direta</option>
                    <option value="2">2 — Importada adquirida no mercado interno</option><option value="3">3 — Nacional com conteúdo importado acima de 40% até 70%</option>
                    <option value="4">4 — Nacional conforme Processo Produtivo Básico</option><option value="5">5 — Nacional com conteúdo importado até 40%</option>
                    <option value="6">6 — Importação direta sem similar nacional</option><option value="7">7 — Importada no mercado interno sem similar nacional</option>
                    <option value="8">8 — Nacional com conteúdo importado acima de 70%</option>
                  </select>
                </label>
                <label>Aplicabilidade do CEST
                  <select value={form.cestApplicable} onChange={event => {
                    const value = event.target.value as NfeProfileForm['cestApplicable']
                    setForm(current => ({
                      ...current,
                      cestApplicable: value,
                      cest: value === 'no' ? '' : current.cest,
                      confirmed: false,
                    }))
                  }}>
                    <option value="">A confirmar com contador</option><option value="yes">Aplicável</option><option value="no">Não aplicável</option>
                  </select>
                </label>
                <label>CEST<input value={form.cest} maxLength={7} disabled={form.cestApplicable === 'no'} onChange={event => updateForm('cest', onlyDigits(event.target.value))} placeholder="7 dígitos, quando aplicável" /></label>
                <fieldset className="nfe-profile-tax-group wide">
                  <legend>ICMS — {crt === '1' || crt === '2' ? 'Simples Nacional' : crt === '3' ? 'Regime normal' : 'selecione o CRT do emitente'}</legend>
                  <div className="form-grid">
                    <label>{icmsCodeLabel} (conforme CRT)
                      <select value={form.icmsCode} disabled={!['1', '2', '3'].includes(crt)} onChange={event => updateForm('icmsCode', event.target.value)}>
                        <option value="">Não informado</option>
                        {(crt === '1' || crt === '2' ? icmsCsosnCodes : icmsCstCodes).map(code => <option value={code} key={code}>{code}</option>)}
                      </select>
                    </label>
                    {icmsRateNeeded && <label>Alíquota ICMS (%)<input type="number" min="0" max="100" step="0.0001" value={form.icmsRate} onChange={event => updateForm('icmsRate', event.target.value)} /></label>}
                    {['20', '900'].includes(form.icmsCode) && <label>Redução da base (%)<input type="number" min="0" max="100" step="0.0001" value={form.icmsReduction} onChange={event => updateForm('icmsReduction', event.target.value)} /></label>}
                  </div>
                  <small>CRT 1/2 usa CSOSN; CRT 3 usa CST. O gerador atual só calcula alguns códigos. Códigos não suportados permanecem pendentes.</small>
                </fieldset>
                <fieldset className="nfe-profile-tax-group wide">
                  <legend>PIS e COFINS</legend>
                  <div className="form-grid">
                    <label>CST PIS<select value={form.pisCst} onChange={event => updateForm('pisCst', event.target.value)}><option value="">Não informado</option>{pisCofinsCstCodes.map(code => <option value={code} key={code}>{code}</option>)}</select></label>
                    {form.pisCst === '03'
                      ? <label>PIS por unidade<input type="number" min="0" step="0.000001" value={form.pisPerUnit} onChange={event => updateForm('pisPerUnit', event.target.value)} /></label>
                      : !noTaxPisCofinsCodes.has(form.pisCst) && <label>Alíquota PIS (%)<input type="number" min="0" max="100" step="0.0001" value={form.pisRate} onChange={event => updateForm('pisRate', event.target.value)} /></label>}
                    {form.pisCst && form.pisCst !== '03' && !noTaxPisCofinsCodes.has(form.pisCst) && <label>Redução da base PIS (%)<input type="number" min="0" max="100" step="0.0001" value={form.pisReduction} onChange={event => updateForm('pisReduction', event.target.value)} /></label>}
                    <label>CST COFINS<select value={form.cofinsCst} onChange={event => updateForm('cofinsCst', event.target.value)}><option value="">Não informado</option>{pisCofinsCstCodes.map(code => <option value={code} key={code}>{code}</option>)}</select></label>
                    {form.cofinsCst === '03'
                      ? <label>COFINS por unidade<input type="number" min="0" step="0.000001" value={form.cofinsPerUnit} onChange={event => updateForm('cofinsPerUnit', event.target.value)} /></label>
                      : !noTaxPisCofinsCodes.has(form.cofinsCst) && <label>Alíquota COFINS (%)<input type="number" min="0" max="100" step="0.0001" value={form.cofinsRate} onChange={event => updateForm('cofinsRate', event.target.value)} /></label>}
                    {form.cofinsCst && form.cofinsCst !== '03' && !noTaxPisCofinsCodes.has(form.cofinsCst) && <label>Redução da base COFINS (%)<input type="number" min="0" max="100" step="0.0001" value={form.cofinsReduction} onChange={event => updateForm('cofinsReduction', event.target.value)} /></label>}
                  </div>
                </fieldset>
                <details className="nfe-profile-advanced wide">
                  <summary>Tributos adicionais, quando confirmados como aplicáveis</summary>
                  <div className="form-grid">
                    <label>PIS-ST — alíquota (%)<input type="number" min="0" max="100" step="0.0001" value={form.pisStRate} onChange={event => updateForm('pisStRate', event.target.value)} /></label>
                    <label>PIS-ST — por unidade<input type="number" min="0" step="0.000001" value={form.pisStPerUnit} onChange={event => updateForm('pisStPerUnit', event.target.value)} /></label>
                    <label>PIS-ST compõe o total?
                      <select value={form.pisStIncluded} onChange={event => updateForm('pisStIncluded', event.target.value as NfeProfileForm['pisStIncluded'])}>
                        <option value="">Não informado</option><option value="1">Sim</option><option value="0">Não</option>
                      </select>
                    </label>
                    <label>COFINS-ST — alíquota (%)<input type="number" min="0" max="100" step="0.0001" value={form.cofinsStRate} onChange={event => updateForm('cofinsStRate', event.target.value)} /></label>
                    <label>COFINS-ST — por unidade<input type="number" min="0" step="0.000001" value={form.cofinsStPerUnit} onChange={event => updateForm('cofinsStPerUnit', event.target.value)} /></label>
                    <label>COFINS-ST compõe o total?
                      <select value={form.cofinsStIncluded} onChange={event => updateForm('cofinsStIncluded', event.target.value as NfeProfileForm['cofinsStIncluded'])}>
                        <option value="">Não informado</option><option value="1">Sim</option><option value="0">Não</option>
                      </select>
                    </label>
                    <label>CST IPI<select value={form.ipiCst} onChange={event => updateForm('ipiCst', event.target.value)}><option value="">Não informado</option>{ipiCstCodes.map(code => <option value={code} key={code}>{code}</option>)}</select></label>
                    {form.ipiCst && !['03', '04', '05', '51', '52', '53', '54', '55'].includes(form.ipiCst) && <label>Alíquota IPI (%)<input type="number" min="0" max="100" step="0.0001" value={form.ipiRate} onChange={event => updateForm('ipiRate', event.target.value)} /></label>}
                    <label className="wide">II — JSON fiscal<textarea value={form.ii} onChange={event => updateForm('ii', event.target.value)} placeholder="Preencher somente conforme cálculo específico de importação" /></label>
                    <label className="wide">ICMS da UF de destino — JSON fiscal<textarea value={form.icmsUfDest} onChange={event => updateForm('icmsUfDest', event.target.value)} placeholder="JSON confirmado para a operação interestadual" /></label>
                    <label className="wide">IBS/CBS — JSON fiscal<textarea value={form.ibsCbs} onChange={event => updateForm('ibsCbs', event.target.value)} /></label>
                    <label className="wide">Imposto Seletivo — JSON fiscal<textarea value={form.impostoSeletivo} onChange={event => updateForm('impostoSeletivo', event.target.value)} /></label>
                  </div>
                  <small>Campos adicionais são opcionais até o responsável fiscal confirmar sua aplicabilidade. O II ainda exige cálculo específico não implementado no gerador.</small>
                </details>
              </div>
              <label className="nfe-profile-confirm">
                <input type="checkbox" checked={form.confirmed} onChange={event => setForm(current => ({ ...current, confirmed: event.target.checked }))} />
                Confirmo que este perfil foi revisado pelo contador ou responsável fiscal.
              </label>
              <section className="nfe-profile-history">
                <h3>Histórico de alterações fiscais</h3>
                {profileHistoryLoading && <p>Carregando histórico...</p>}
                {profileHistoryError && <p className="nfe-profile-warning">{profileHistoryError}</p>}
                {!profileHistoryLoading && !profileHistoryError && profileHistory.length === 0 &&
                  <p>Nenhuma alteração fiscal registrada ainda.</p>}
                {profileHistory.map(revision => {
                  const changes = nfeSalesProfileRevisionChanges(revision)
                  return (
                    <details key={revision.revision_id}>
                      <summary>
                        {revision.operation === 'insert' ? 'Perfil criado' : 'Perfil alterado'}
                        {' • '}{new Date(revision.changed_at).toLocaleString('pt-BR')}
                      </summary>
                      <small>Usuário autenticado: {revision.changed_by || 'não identificado'}</small>
                      {changes.length > 0 && <ul>{changes.map(change =>
                        <li key={change.label}>
                          <strong>{change.label}:</strong> {change.before} → {change.after}
                        </li>
                      )}</ul>}
                    </details>
                  )
                })}
              </section>
              {!canManage && <p className="nfe-profile-warning">Seu usuário pode consultar os perfis, mas não tem permissão para alterá-los.</p>}
              {message && <div className="auth-message">{message}</div>}
              <button className="auth-submit" disabled={saving || !canManage}>{saving ? 'Salvando...' : 'Salvar perfil de venda'}</button>
            </>
          )}
        </form>
      </div>
    </>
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

export function SuppliersPage() {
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
    const client = supabase
    if (!client) return
    try {
      const membership = await getCurrentStoreMembership()
      setStoreId(membership.store_id)
      const { data, error: requestError } = await client.from('suppliers')
        .select('id,store_id,name,document,email,phone,notes,is_active')
        .order('name')
      if (requestError) throw new Error(requestError.message)
      setError('')
      setSuppliers((data || []) as Supplier[])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar fornecedores.')
    } finally {
      setLoading(false)
    }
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

function formatBrl(value: number) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

// Fase 2 — entrada automática de compras via DF-e: tudo que a loja compra
// com NF-e para o CNPJ dela aparece aqui já preenchido. A entrada em
// estoque só acontece na confirmação explícita e é idempotente no banco.
type IncomingNote = {
  id: string
  environment: string
  access_key: string
  document_schema: string
  status: 'pendente' | 'conferida' | 'entrada_feita' | 'ignorada'
  situation: string | null
  issuer_cnpj: string | null
  issuer_name: string | null
  number: string | null
  issued_at: string | null
  total: number | null
  manifestation_status: string | null
  purchase_id: string | null
}
type IncomingItem = {
  id: string
  note_id: string
  item_number: number
  supplier_code: string | null
  ean: string | null
  description: string
  ncm: string | null
  cest: string | null
  unit: string
  quantity: number
  unit_cost: number
  total: number
  product_id: string | null
}
type DfeSyncState = {
  last_nsu: string
  max_nsu: string
  has_more: boolean
  last_synced_at: string | null
  last_cstat: string | null
  next_allowed_at: string | null
}

function DfeEntrySection({ onEntryDone }: { onEntryDone: () => void }) {
  const [environment, setEnvironment] = useState<'homologacao' | 'producao'>('producao')
  const [productionConfirmed, setProductionConfirmed] = useState(false)
  const [autoSync, setAutoSync] = useState(false)
  const [notes, setNotes] = useState<IncomingNote[]>([])
  const [items, setItems] = useState<IncomingItem[]>([])
  const [products, setProducts] = useState<Array<{ id: string; name: string; barcode: string | null }>>([])
  const [links, setLinks] = useState<Array<{ supplier_id: string; supplier_code: string; product_id: string }>>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [syncState, setSyncState] = useState<DfeSyncState | null>(null)
  const [selectedNoteId, setSelectedNoteId] = useState('')
  const [matches, setMatches] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function loadDfe() {
    if (!supabase) return
    const membership = await getCurrentStoreMembership()
    const [notesResult, stateResult, productsResult, linksResult, suppliersResult] = await Promise.all([
      supabase.from('incoming_nfe_notes')
        .select('id,environment,access_key,document_schema,status,situation,issuer_cnpj,issuer_name,number,issued_at,total,manifestation_status,purchase_id')
        .eq('environment', environment)
        .order('created_at', { ascending: false })
        .limit(50),
      supabase.from('fiscal_dfe_sync_state')
        .select('last_nsu,max_nsu,has_more,last_synced_at,last_cstat,next_allowed_at')
        .eq('store_id', membership.store_id)
        .eq('environment', environment)
        .maybeSingle(),
      supabase.from('products').select('id,name,barcode').eq('status', 'active').order('name'),
      supabase.from('supplier_product_links').select('supplier_id,supplier_code,product_id'),
      supabase.from('suppliers').select('id,store_id,name,document,email,phone,notes,is_active'),
    ])
    if (notesResult.error) {
      setError('Aplique a migration da Fase 2 (202612260011) para habilitar a entrada automática DF-e.')
      return
    }
    const loadedNotes = (notesResult.data || []) as IncomingNote[]
    setNotes(loadedNotes)
    setSyncState((stateResult.data || null) as DfeSyncState | null)
    setProducts((productsResult.data || []) as typeof products)
    setLinks((linksResult.data || []) as typeof links)
    setSuppliers((suppliersResult.data || []) as Supplier[])
    if (loadedNotes.length) {
      const { data: loadedItems } = await supabase.from('incoming_nfe_items')
        .select('id,note_id,item_number,supplier_code,ean,description,ncm,cest,unit,quantity,unit_cost,total,product_id')
        .in('note_id', loadedNotes.map(note => note.id))
        .order('item_number')
      setItems((loadedItems || []) as IncomingItem[])
    } else {
      setItems([])
    }
  }

  useEffect(() => { void loadDfe().catch(loadError => setError(loadError.message)) }, [environment])

  async function storeIdentity() {
    const membership = await getCurrentStoreMembership()
    if (membership.role !== 'owner') {
      throw new Error('Somente o proprietário pode buscar e manifestar notas na SEFAZ.')
    }
    const { data: store, error: storeError } = await supabase!
      .from('stores').select('cnpj,state_code').eq('id', membership.store_id).maybeSingle()
    if (storeError || !store?.cnpj) throw new Error('Configure o CNPJ da loja antes de buscar notas.')
    return { membership, cnpj: onlyDigits(store.cnpj), uf: (store.state_code || 'MA').toUpperCase() }
  }

  async function searchNotes() {
    if (!supabase || busy) return
    if (environment === 'producao' && !productionConfirmed) {
      setError('Confirme a busca em produção para ver as compras reais da loja.')
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { cnpj, uf } = await storeIdentity()
      let lastNsu = syncState?.last_nsu || '000000000000000'
      let imported = 0
      let pages = 0
      let hasMore = false
      do {
        const response = await bridgeFetch('/fiscal/nfe/distribute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            environment, productionConfirmed, cnpj, uf, ultNSU: lastNsu,
          }),
        })
        const result = await response.json() as Record<string, unknown>
        if (!response.ok || result.success !== true) {
          throw new Error(typeof result.error === 'string' ? result.error : 'A SEFAZ não retornou documentos.')
        }
        if (!Array.isArray(result.itens) || typeof result.ultNSU !== 'string'
          || typeof result.maxNSU !== 'string' || typeof result.temMais !== 'boolean') {
          throw new Error('Resposta da SEFAZ em formato inválido; nada foi gravado desta página.')
        }
        const { data: inserted, error: saveError } = await supabase.rpc('store_incoming_nfe_distribution', {
          p_environment: environment,
          p_ult_nsu: result.ultNSU,
          p_max_nsu: result.maxNSU,
          p_tem_mais: result.temMais,
          p_items: result.itens,
        })
        if (saveError) throw new Error(saveError.message)
        imported += Number(inserted || 0)
        pages += 1
        lastNsu = result.ultNSU
        hasMore = result.temMais
        if (result.cStat === '137') {
          setMessage(String(result.message || 'Nenhuma nota nova na SEFAZ.'))
          break
        }
        if (hasMore) await new Promise(resolve => window.setTimeout(resolve, 1000))
      } while (hasMore && pages < 10)
      if (imported > 0) {
        setMessage(`${imported} documento(s) novo(s) recebido(s). Confira as notas pendentes abaixo.`)
      } else if (!hasMore) {
        setMessage(message || 'Busca concluída; nenhuma nota nova.')
      }
      await loadDfe()
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Não foi possível buscar notas na SEFAZ.')
    } finally {
      setBusy(false)
    }
  }

  // Busca periódica segura enquanto a tela estiver aberta: no máximo a
  // cada 65 minutos, respeitando o limite da SEFAZ após cStat 137.
  useEffect(() => {
    if (!autoSync) return
    const timer = window.setInterval(() => { void searchNotes() }, 65 * 60 * 1000)
    return () => window.clearInterval(timer)
  })

  async function manifest(note: IncomingNote, type: string) {
    if (!supabase || busy) return
    if (environment === 'producao' && !productionConfirmed) {
      setError('Confirme a operação em produção antes de manifestar.')
      return
    }
    let justification: string | undefined
    if (type === 'naoRealizada') {
      justification = window.prompt('Justificativa da operação não realizada (15 a 255 caracteres):') || undefined
      if (!justification || justification.trim().length < 15) {
        setError('Operação não realizada exige justificativa de pelo menos 15 caracteres.')
        return
      }
    }
    setBusy(true)
    setError('')
    try {
      const { cnpj, uf } = await storeIdentity()
      const response = await bridgeFetch('/fiscal/nfe/manifest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          environment, productionConfirmed, type,
          accessKey: note.access_key, cnpj, justification,
        }),
      })
      const result = await response.json() as Record<string, unknown>
      if (!response.ok || result.success !== true) {
        throw new Error(typeof result.error === 'string' ? result.error : 'A SEFAZ recusou a manifestação.')
      }
      const { error: recordError } = await supabase.rpc('record_incoming_nfe_manifestation', {
        p_note_id: note.id, p_type: type, p_cstat: String(result.cStat || ''),
      })
      if (recordError) throw new Error(recordError.message)
      setMessage(`Manifestação registrada na SEFAZ (cStat ${String(result.cStat || '')}).`)
      if (type === 'ciencia') {
        // Ciência libera o XML completo: baixa pela chave e grava os itens.
        const download = await bridgeFetch('/fiscal/nfe/distribute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            environment, productionConfirmed, cnpj, uf,
            mode: 'chave', accessKey: note.access_key,
          }),
        })
        const downloadResult = await download.json() as Record<string, unknown>
        if (download.ok && Array.isArray(downloadResult.itens) && downloadResult.itens.length) {
          const { error: saveError } = await supabase.rpc('store_incoming_nfe_distribution', {
            p_environment: environment,
            p_ult_nsu: syncState?.last_nsu || '000000000000000',
            p_max_nsu: syncState?.max_nsu || '000000000000000',
            p_tem_mais: syncState?.has_more || false,
            p_items: downloadResult.itens,
          })
          if (saveError) throw new Error(saveError.message)
          setMessage('Ciência registrada e XML completo baixado. Os itens já estão preenchidos para conferência.')
        } else {
          setMessage(String(downloadResult.message || 'Ciência registrada. O XML completo ainda não foi liberado; busque de novo em alguns minutos.'))
        }
      }
      await loadDfe()
    } catch (manifestError) {
      setError(manifestError instanceof Error ? manifestError.message : 'Não foi possível manifestar a nota.')
    } finally {
      setBusy(false)
    }
  }

  function suggestedProductId(item: IncomingItem, note: IncomingNote) {
    if (matches[item.id]) return matches[item.id]
    if (item.product_id) return item.product_id
    if (item.ean) {
      const byEan = products.filter(product => onlyDigits(product.barcode || '') === item.ean)
      if (byEan.length === 1) return byEan[0].id
    }
    const supplier = suppliers.find(entry => onlyDigits(entry.document || '') === onlyDigits(note.issuer_cnpj || ''))
    if (supplier && item.supplier_code) {
      const link = links.find(entry =>
        entry.supplier_id === supplier.id && entry.supplier_code === item.supplier_code)
      if (link) return link.product_id
    }
    return ''
  }

  async function confirmEntry(note: IncomingNote) {
    if (!supabase || busy) return
    const noteItems = items.filter(item => item.note_id === note.id)
    setBusy(true)
    setError('')
    try {
      const { error: entryError } = await supabase.rpc('confirm_incoming_nfe_entry', {
        p_note_id: note.id,
        p_item_matches: noteItems.map(item => ({
          item_id: item.id,
          product_id: suggestedProductId(item, note) || null,
          create_product: !suggestedProductId(item, note),
        })),
      })
      if (entryError) throw new Error(entryError.message)
      setMessage('Entrada feita: estoque e custo médio atualizados. Produto novo nasceu com perfil tributário pré-preenchido, aguardando confirmação do contador.')
      await loadDfe()
      onEntryDone()
    } catch (entryError) {
      setError(entryError instanceof Error ? entryError.message : 'Não foi possível dar entrada na nota.')
    } finally {
      setBusy(false)
    }
  }

  async function setNoteStatus(note: IncomingNote, status: string) {
    if (!supabase || busy) return
    setBusy(true)
    setError('')
    const { error: statusError } = await supabase.rpc('set_incoming_nfe_note_status', {
      p_note_id: note.id, p_status: status,
    })
    setBusy(false)
    if (statusError) {
      setError(statusError.message)
      return
    }
    await loadDfe()
  }

  // DANFE em PDF junto da nota: o XML completo guardado (gzip/base64) é
  // descompactado aqui e o PDF é gerado localmente pelo desktop (bridge),
  // sem certificado e sem consultar a SEFAZ de novo.
  async function fetchNoteXml(note: IncomingNote) {
    const { data, error: xmlError } = await supabase!
      .from('incoming_nfe_notes')
      .select('full_xml_compressed')
      .eq('id', note.id)
      .maybeSingle()
    if (xmlError) throw new Error(xmlError.message)
    const compressed = (data as { full_xml_compressed: string | null } | null)?.full_xml_compressed
    if (!compressed) {
      throw new Error('Esta nota ainda não tem o XML completo. Dê ciência da operação e baixe o XML para ver o DANFE.')
    }
    const bytes = Uint8Array.from(atob(compressed), char => char.charCodeAt(0))
    const stream = new Blob([bytes]).stream()
      .pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).text()
  }

  async function fetchNoteDanfe(note: IncomingNote) {
    const xml = await fetchNoteXml(note)
    const response = await bridgeFetch('/fiscal/danfe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ xml, accessKey: note.access_key }),
    })
    const result = await response.json() as Record<string, unknown>
    if (!response.ok || result.success !== true || typeof result.danfeBase64 !== 'string') {
      throw new Error(typeof result.error === 'string' ? result.error : 'Não foi possível gerar o DANFE desta nota.')
    }
    return new Blob(
      [Uint8Array.from(atob(result.danfeBase64), char => char.charCodeAt(0))],
      { type: 'application/pdf' },
    )
  }

  async function openNoteDanfe(note: IncomingNote, print: boolean) {
    if (!supabase || busy) return
    setBusy(true)
    setError('')
    try {
      const blob = await fetchNoteDanfe(note)
      const url = URL.createObjectURL(blob)
      const opened = window.open(url, '_blank', 'noopener,noreferrer')
      if (!opened) {
        // Popup bloqueado: baixa o PDF para a usuária abrir e imprimir.
        const link = document.createElement('a')
        link.href = url
        link.download = `DANFE-${note.access_key}.pdf`
        link.click()
        setMessage('O navegador bloqueou a janela do DANFE; o PDF foi baixado.')
      } else if (print) {
        opened.addEventListener('load', () => opened.print())
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (danfeError) {
      setError(danfeError instanceof Error ? danfeError.message : 'Não foi possível gerar o DANFE desta nota.')
    } finally {
      setBusy(false)
    }
  }

  async function downloadNoteXml(note: IncomingNote) {
    if (!supabase || busy) return
    setBusy(true)
    setError('')
    try {
      const xml = await fetchNoteXml(note)
      const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${note.access_key}.xml`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (xmlError) {
      setError(xmlError instanceof Error ? xmlError.message : 'Não foi possível baixar o XML desta nota.')
    } finally {
      setBusy(false)
    }
  }

  const statusLabel: Record<IncomingNote['status'], string> = {
    pendente: 'Pendente',
    conferida: 'Conferida',
    entrada_feita: 'Entrada feita',
    ignorada: 'Ignorada',
  }
  const selectedNote = notes.find(note => note.id === selectedNoteId)

  return <section className="panel business-panel">
    <div className="panel-head"><h2>Notas de compra recebidas (DF-e)</h2></div>
    <p className="business-note">
      Tudo que a loja comprar com NF-e para o CNPJ dela aparece aqui já preenchido.
      Compra sem nota não aparece. A SEFAZ limita a frequência da busca: sem notas
      novas, a próxima busca só depois de 1 hora.
    </p>
    {error && <div className="auth-message">{error}</div>}
    {message && <div className="auth-message import-result">{message}</div>}
    <div className="form-grid business-form-grid">
      <label>Ambiente
        <select value={environment} onChange={event => setEnvironment(event.target.value as typeof environment)}>
          <option value="producao">Produção (compras reais)</option>
          <option value="homologacao">Homologação (teste)</option>
        </select>
      </label>
      {environment === 'producao' && <label className="wide">
        <input type="checkbox" checked={productionConfirmed}
          onChange={event => setProductionConfirmed(event.target.checked)} />
        Confirmo buscar e manifestar notas reais da loja em produção
      </label>}
      <label className="wide">
        <input type="checkbox" checked={autoSync}
          onChange={event => setAutoSync(event.target.checked)} />
        Buscar automaticamente a cada 65 minutos com esta tela aberta
      </label>
    </div>
    <div className="purchase-submit-row">
      <button type="button" className="auth-submit" disabled={busy} onClick={() => void searchNotes()}>
        {busy ? 'Buscando...' : 'Buscar notas na SEFAZ'}
      </button>
      <small>
        {syncState?.last_synced_at
          ? `Última busca: ${new Date(syncState.last_synced_at).toLocaleString('pt-BR')} • NSU ${syncState.last_nsu} de ${syncState.max_nsu}${syncState.has_more ? ' • há mais notas' : ''}${syncState.last_cstat ? ` • cStat ${syncState.last_cstat}` : ''}`
          : 'Nenhuma busca feita ainda neste ambiente.'}
      </small>
    </div>
    {notes.length === 0
      ? <div className="table-empty">Nenhuma nota recebida neste ambiente.</div>
      : <div className="business-table-scroll"><table>
        <thead><tr><th>Fornecedor</th><th>Nota</th><th>Emissão</th><th>Total</th><th>Status</th><th>Ações</th></tr></thead>
        <tbody>{notes.map(note => <tr key={note.id}>
          <td>{note.issuer_name || note.issuer_cnpj || '-'}</td>
          <td>{note.number || note.access_key.slice(-9)}{note.document_schema === 'resNFe' ? ' (resumo)' : ''}</td>
          <td>{note.issued_at ? new Date(note.issued_at).toLocaleDateString('pt-BR') : '-'}</td>
          <td>{note.total !== null ? formatBrl(Number(note.total)) : '-'}</td>
          <td>{statusLabel[note.status]}{note.manifestation_status ? ` • ${note.manifestation_status}` : ''}</td>
          <td>
            <button type="button" className="table-action" disabled={busy}
              onClick={() => setSelectedNoteId(selectedNoteId === note.id ? '' : note.id)}>
              {selectedNoteId === note.id ? 'Fechar' : 'Conferir'}
            </button>
          </td>
        </tr>)}</tbody>
      </table></div>}
    {selectedNote && <div className="purchase-lines">
      <h3>Nota {selectedNote.number || ''} — {selectedNote.issuer_name || ''}</h3>
      <small>Chave: {selectedNote.access_key}</small>
      <div className="purchase-submit-row">
        <button type="button" className="secondary-button"
          disabled={busy || selectedNote.document_schema !== 'procNFe'}
          title={selectedNote.document_schema !== 'procNFe'
            ? 'Dê ciência da operação e baixe o XML completo para ver o DANFE.'
            : 'Abrir o DANFE em PDF, pronto para imprimir'}
          onClick={() => void openNoteDanfe(selectedNote, false)}>
          Ver DANFE (PDF)
        </button>
        <button type="button" className="secondary-button"
          disabled={busy || selectedNote.document_schema !== 'procNFe'}
          title={selectedNote.document_schema !== 'procNFe'
            ? 'Dê ciência da operação e baixe o XML completo para imprimir o DANFE.'
            : 'Abrir o DANFE em PDF já chamando a impressão'}
          onClick={() => void openNoteDanfe(selectedNote, true)}>
          Imprimir DANFE
        </button>
        <button type="button" className="secondary-button"
          disabled={busy || selectedNote.document_schema !== 'procNFe'}
          title={selectedNote.document_schema !== 'procNFe'
            ? 'Dê ciência da operação e baixe o XML completo primeiro.'
            : 'Baixar o XML autorizado da nota'}
          onClick={() => void downloadNoteXml(selectedNote)}>
          Baixar XML
        </button>
        {selectedNote.document_schema !== 'procNFe' &&
          <small>DANFE e XML ficam disponíveis depois de dar ciência e baixar o XML completo.</small>}
      </div>
      {selectedNote.document_schema === 'resNFe' && <>
        <p className="business-note">Só o resumo chegou. Dê ciência da operação para baixar o XML completo com os itens.</p>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void manifest(selectedNote, 'ciencia')}>
          Dar ciência e baixar XML completo
        </button>
      </>}
      {items.filter(item => item.note_id === selectedNote.id).map(item => {
        const suggested = suggestedProductId(item, selectedNote)
        return <div className="purchase-line" key={item.id}>
          <span>
            <strong>{item.description}</strong><br />
            <small>
              {item.quantity} {item.unit} × {formatBrl(Number(item.unit_cost))}
              {item.ncm ? ` • NCM ${item.ncm}` : ''}{item.cest ? ` • CEST ${item.cest}` : ''}
              {item.ean ? ` • EAN ${item.ean}` : ' • sem EAN'}
            </small>
          </span>
          <label>Produto da loja
            <select value={suggested} disabled={selectedNote.status === 'entrada_feita'}
              onChange={event => setMatches(current => ({ ...current, [item.id]: event.target.value }))}>
              <option value="">Cadastrar produto novo da nota</option>
              {products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
            </select>
          </label>
          <strong>{formatBrl(Number(item.total))}</strong>
        </div>
      })}
      {selectedNote.status !== 'entrada_feita' && <div className="purchase-submit-row">
        {selectedNote.document_schema === 'procNFe' && <button type="button" className="auth-submit" disabled={busy}
          onClick={() => void confirmEntry(selectedNote)}>
          Confirmar entrada em estoque
        </button>}
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void manifest(selectedNote, 'confirmacao')}>
          Confirmar operação na SEFAZ
        </button>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void manifest(selectedNote, 'desconhecimento')}>
          Desconhecer operação
        </button>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void setNoteStatus(selectedNote, selectedNote.status === 'ignorada' ? 'pendente' : 'ignorada')}>
          {selectedNote.status === 'ignorada' ? 'Voltar para pendente' : 'Ignorar nota'}
        </button>
      </div>}
      {selectedNote.status === 'entrada_feita' &&
        <p className="business-note">Entrada já feita nesta nota; confirmar de novo não duplica o estoque.</p>}
    </div>}
  </section>
}

export function PurchasesPage() {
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
    <div className="title-row"><div><span className="title-icon"><Receipt size={21}/></span><div><h1>Compras</h1><p>Notas recebidas da SEFAZ, recebimento, estoque e custo médio ponderado</p></div></div></div>
    <DfeEntrySection onEntryDone={() => void load()}/>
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

export function FinancePage() {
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

export function Equipment() {
  const [bridgeStatus, setBridgeStatus] = useState<'online'|'offline'|'checking'>('checking')
  const [bridgePort, setBridgePort] = useState<number | null>(null)
  const [bridgeError, setBridgeError] = useState('')
  const [printerStatus, setPrinterStatus] = useState<'not_confirmed'|'testing'|'confirmed'|'error'>('not_confirmed')
  const [printerMessage, setPrinterMessage] = useState('')
  const [printers, setPrinters] = useState<Array<{name:string;port:string;default:boolean;driver:string}>>([])
  const [selectedPrinter, setSelectedPrinter] = useState(localStorage.getItem('selected_printer') || '')
  const [scannerTestActive, setScannerTestActive] = useState(false)
  const [scannerRead, setScannerRead] = useState(false)
  const [equipmentMessage, setEquipmentMessage] = useState('')
  const scannerInputRef = useRef<HTMLInputElement>(null)
  async function checkBridge() {
    try {
      const response = await bridgeFetch('/health')
      if (!response.ok) throw new Error('O aplicativo desktop respondeu com erro.')
      const health = await response.json() as { port?: number }
      setBridgePort(typeof health.port === 'number' ? health.port : null)
      setBridgeStatus('online')
      try {
        const printerResponse = await bridgeFetch('/printers')
        if (!printerResponse.ok) throw new Error('O aplicativo desktop não conseguiu consultar as impressoras.')
        const data = await printerResponse.json()
        if (data?.printers) setPrinters(data.printers)
      } catch (error) {
        setBridgeError(error instanceof Error
          ? `Bridge conectado, mas a consulta de impressoras falhou: ${error.message}`
          : 'Bridge conectado, mas não foi possível consultar as impressoras.')
      }
    } catch (error) {
      setBridgeStatus('offline')
      setBridgePort(null)
      setBridgeError(error instanceof Error ? error.message : 'Local Bridge indisponível.')
    }
  }
  useEffect(() => { void checkBridge() }, [])
  function refreshBridge() {
    setBridgeStatus('checking')
    setBridgeError('')
    void checkBridge()
  }
  useEffect(() => {
    if (scannerTestActive) scannerInputRef.current?.focus()
  }, [scannerTestActive])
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
    { id: 'bridge', name: 'Local Bridge', detail: bridgeStatus === 'online' ? 'Conectado' : bridgeStatus === 'offline' ? 'Desconectado' : 'Verificando', status: bridgePort ? `Local: 127.0.0.1:${bridgePort}` : 'Portas locais: 8847, 8848 ou 8849', icon: Monitor, action: 'Verificar', confirmed: bridgeStatus === 'online' },
    { id: 'scanner', name: 'Leitor de Código', detail: scannerRead ? 'Leitura recebida' : 'Não verificado', status: scannerRead ? 'Origem da leitura não verificada' : 'Teste local por teclado USB', icon: ScanLine, action: 'Testar', confirmed: scannerRead },
    { id: 'printer', name: 'Impressora Térmica', detail: printerStatus === 'confirmed' ? 'Teste impresso' : printerStatus === 'error' ? 'Falha no teste' : 'Não verificada', status: printerStatus === 'confirmed' ? selectedPrinter : 'Impressão de teste pelo Local Bridge', icon: Printer, action: 'Testar', confirmed: printerStatus === 'confirmed' },
    { id: 'scale', name: 'Balança Comercial', detail: 'Verificação manual', status: 'Requer conexão e protocolo compatíveis', icon: Scale, action: 'Orientações', confirmed: false },
  ]
  return <><div className="title-row"><div><span className="title-icon"><Printer size={21}/></span><div><h1>Equipamentos</h1><p>Status dos dispositivos da loja</p></div></div></div><div className="equipment-list">{equipment.map(({id,name,detail,status,icon:Icon,action,confirmed})=> <section className="panel equipment-card" key={id}><span className="equipment-icon"><Icon size={25}/></span><div><strong>{name}</strong><small>{status}</small></div><span className={`equipment-status ${confirmed ? 'confirmed' : 'unverified'}`}>{confirmed ? <CircleCheck size={16}/> : <CircleAlert size={16}/>} {detail}</span><button onClick={() => {
    if (id === 'bridge') refreshBridge()
    else if (id === 'printer') void testPrinter()
    else if (id === 'scanner') {
      setEquipmentMessage('Escaneie um código no campo abaixo. O app recebe a entrada, mas não consegue provar se veio do leitor ou do teclado.')
      setScannerRead(false)
      setScannerTestActive(true)
      if (scannerInputRef.current) scannerInputRef.current.value = ''
    } else {
      setEquipmentMessage('A balança exige protocolo e porta compatíveis configurados no Windows. Nenhum teste automático está disponível neste computador.')
    }
  }}>{action}</button></section>)}</div>{bridgeError && <p className="printer-error">{bridgeError}</p>}{scannerTestActive && <section className="panel scanner-test-panel"><label>Campo de teste do leitor<input ref={scannerInputRef} aria-label="Campo de teste do leitor" onChange={event => setScannerRead(event.target.value.trim().length > 0)} placeholder="Aguardando código de barras..." /></label>{scannerRead && <small>Entrada recebida localmente; confirme o equipamento visualmente.</small>}</section>}{equipmentMessage && <p className="equipment-message">{equipmentMessage}</p>}<section className="panel printer-test-panel"><h2>Teste de impressão Epson USB</h2><label>Impressora detectada pelo Windows<select value={selectedPrinter} onChange={event => setSelectedPrinter(event.target.value)}><option value="">Selecionar automaticamente</option>{printers.map(printer => <option key={printer.name} value={printer.name}>{printer.name}{printer.default ? ' (Padrão)' : ''}</option>)}</select></label><button onClick={()=>void testPrinter()} disabled={printerStatus === 'testing'}>{printerStatus === 'testing' ? 'Imprimindo teste...' : 'Imprimir teste Epson'}</button>{printerMessage && <p className={printerStatus === 'confirmed' ? 'printer-ok' : 'printer-error'}>{printerMessage}</p>}</section></>
}

type CashRegisterSession = {
  id: string
  opened_at: string
  opened_by: string
  opening_cash: number
  closed_at: string | null
  closed_by: string | null
  closing_cash: number | null
  expected_cash: number | null
  close_note: string | null
}
type CashRegisterSummary = {
  session_id: string
  opened_at: string
  opened_by: string
  opening_cash: number
  cash_sales: number
  cash_supplies: number
  cash_withdrawals: number
  expected_cash: number
}
type CashRegisterMovement = {
  id: string
  movement_type: 'supply' | 'withdrawal'
  amount: number
  description: string
  created_at: string
}

function CashRegisterPage() {
  const [sessions, setSessions] = useState<CashRegisterSession[]>([])
  const [summary, setSummary] = useState<CashRegisterSummary | null>(null)
  const [movements, setMovements] = useState<CashRegisterMovement[]>([])
  const [openingCash, setOpeningCash] = useState('0.00')
  const [movementType, setMovementType] = useState<'supply' | 'withdrawal'>('withdrawal')
  const [movementAmount, setMovementAmount] = useState('')
  const [movementDescription, setMovementDescription] = useState('')
  const [countedCash, setCountedCash] = useState('')
  const [closeNote, setCloseNote] = useState('')
  const [closeResult, setCloseResult] = useState<{ expected: number; difference: number } | null>(null)
  const [loading, setLoading] = useState(Boolean(supabase))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(supabase ? '' : 'Supabase não está configurado.')
  const [message, setMessage] = useState('')

  const activeSession = sessions.find(session => !session.closed_at) || null
  const displayedSession = activeSession || sessions[0] || null

  async function load() {
    if (!supabase) {
      return
    }
    try {
      const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
      if (storeError || !storeId) throw new Error(storeError?.message || 'Estabelecimento não encontrado.')
      const { data, error: sessionsError } = await supabase.from('cash_register_sessions')
        .select('id,opened_at,opened_by,opening_cash,closed_at,closed_by,closing_cash,expected_cash,close_note')
        .eq('store_id', storeId)
        .order('opened_at', { ascending: false })
        .limit(10)
      if (sessionsError) throw new Error(sessionsError.message)
      const loadedSessions = (data || []) as CashRegisterSession[]
      setSessions(loadedSessions)
      const currentSession = loadedSessions.find(session => !session.closed_at) || null
      setSummary(null)
      setMovements([])
      if (currentSession) {
        const [{ data: summaryData, error: summaryError }, { data: movementData, error: movementError }] = await Promise.all([
          supabase.rpc('get_cash_register_summary'),
          supabase.from('cash_register_movements')
            .select('id,movement_type,amount,description,created_at')
            .eq('session_id', currentSession.id)
            .order('created_at', { ascending: false })
            .limit(50),
        ])
        if (summaryError) throw new Error(summaryError.message)
        if (movementError) throw new Error(movementError.message)
        const summaryRows = (summaryData || []) as CashRegisterSummary[]
        if (!summaryRows[0]) throw new Error('Caixa ativo não retornou o resumo calculado pelo banco.')
        setSummary(summaryRows[0])
        setMovements((movementData || []) as CashRegisterMovement[])
      } else if (loadedSessions[0]) {
        const { data: movementData, error: movementError } = await supabase.from('cash_register_movements')
          .select('id,movement_type,amount,description,created_at')
          .eq('session_id', loadedSessions[0].id)
          .order('created_at', { ascending: false })
          .limit(50)
        if (movementError) throw new Error(movementError.message)
        setMovements((movementData || []) as CashRegisterMovement[])
      }
      setError('')
    } catch (loadError) {
      setSessions([])
      setSummary(null)
      setMovements([])
      setError(`Falha ao carregar o caixa. Confirme se a migration 202612200002 foi aplicada: ${loadError instanceof Error ? loadError.message : 'erro desconhecido'}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  async function openRegister(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setError('')
    setMessage('')
    setCloseResult(null)
    try {
      const { error: openError } = await supabase.rpc('open_cash_register', {
        p_opening_cash: Number(openingCash),
      })
      if (openError) throw new Error(openError.message)
      setMessage('Caixa aberto. Registre no sistema toda sangria ou suprimento em dinheiro.')
      await load()
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : 'Não foi possível abrir o caixa.')
    } finally {
      setSaving(false)
    }
  }

  async function recordMovement(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const { error: movementError } = await supabase.rpc('record_cash_register_movement', {
        p_movement_type: movementType,
        p_amount: Number(movementAmount),
        p_description: movementDescription.trim(),
      })
      if (movementError) throw new Error(movementError.message)
      setMovementAmount('')
      setMovementDescription('')
      setMessage(movementType === 'supply' ? 'Suprimento registrado.' : 'Sangria registrada.')
      await load()
    } catch (movementError) {
      setError(movementError instanceof Error ? movementError.message : 'Não foi possível registrar a movimentação.')
    } finally {
      setSaving(false)
    }
  }

  async function closeRegister(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const { data, error: closeError } = await supabase.rpc('close_cash_register', {
        p_counted_cash: Number(countedCash),
        p_close_note: closeNote.trim() || null,
      })
      if (closeError) throw new Error(closeError.message)
      const resultRows = (data || []) as Array<{ expected_cash: number; difference: number }>
      const result = resultRows[0]
      if (!result) throw new Error('O banco fechou o caixa sem retornar o resultado da conferência.')
      setCloseResult({ expected: Number(result.expected_cash), difference: Number(result.difference) })
      setCountedCash('')
      setCloseNote('')
      setMessage('Fechamento registrado. Confira a diferença entre o valor esperado e o valor contado.')
      await load()
    } catch (closeError) {
      setError(closeError instanceof Error ? closeError.message : 'Não foi possível fechar o caixa.')
    } finally {
      setSaving(false)
    }
  }

  return <>
    <div className="title-row"><div><span className="title-icon"><Wallet size={21}/></span><div><h1>Controle de Caixa</h1><p>Abertura, movimentações e fechamento do turno</p></div></div><button className="secondary-button" onClick={() => { setLoading(true); void load() }} disabled={loading || saving}><RefreshCw size={14}/> Atualizar</button></div>
    {error && <div className="auth-message" role="alert">{error}</div>}
    {message && <div className="cash-register-message" role="status">{message}</div>}
    {closeResult && <div className="cash-register-message" role="status">Valor esperado: {formatBrl(closeResult.expected)}. Diferença contado - esperado: {formatBrl(closeResult.difference)}.</div>}
    {loading ? <section className="panel placeholder"><p>Carregando caixa...</p></section> : activeSession && summary ? <>
      <section className="cash-register-summary">
        <div className="panel"><span>Fundo inicial</span><strong>{formatBrl(Number(summary.opening_cash))}</strong></div>
        <div className="panel"><span>Vendas em dinheiro</span><strong>{formatBrl(Number(summary.cash_sales))}</strong></div>
        <div className="panel"><span>Suprimentos</span><strong>{formatBrl(Number(summary.cash_supplies))}</strong></div>
        <div className="panel"><span>Sangrias</span><strong>{formatBrl(Number(summary.cash_withdrawals))}</strong></div>
        <div className="panel cash-expected"><span>Dinheiro esperado</span><strong>{formatBrl(Number(summary.expected_cash))}</strong></div>
      </section>
      <div className="cash-register-forms">
        <form className="panel cash-register-form" onSubmit={recordMovement}>
          <h2>Registrar movimentação</h2>
          <p>Vendas, compras pagas em dinheiro e recebimentos/pagamentos financeiros em espécie entram automaticamente. Use suprimento/sangria para outras entradas ou retiradas.</p>
          <label>Tipo<select value={movementType} onChange={event => setMovementType(event.target.value === 'supply' ? 'supply' : 'withdrawal')}><option value="withdrawal">Sangria (retirada)</option><option value="supply">Suprimento (entrada)</option></select></label>
          <label>Valor<input type="number" min="0.01" step="0.01" required value={movementAmount} onChange={event => setMovementAmount(event.target.value)}/></label>
          <label>Motivo<input maxLength={200} required value={movementDescription} onChange={event => setMovementDescription(event.target.value)}/></label>
          <button className="auth-submit" disabled={saving}>{saving ? 'Salvando...' : 'Registrar'}</button>
        </form>
        <form className="panel cash-register-form" onSubmit={closeRegister}>
          <h2>Fechar caixa</h2>
          <p>Conte o dinheiro fisicamente. O valor esperado é calculado no banco com o fundo inicial, vendas em dinheiro e movimentações registradas.</p>
          <label>Dinheiro contado<input type="number" min="0" step="0.01" required value={countedCash} onChange={event => setCountedCash(event.target.value)}/></label>
          <label>Observação (opcional)<input maxLength={300} value={closeNote} onChange={event => setCloseNote(event.target.value)}/></label>
          <button className="auth-submit" disabled={saving}>{saving ? 'Fechando...' : 'Confirmar fechamento'}</button>
        </form>
      </div>
    </> : !loading && !error ? <form className="panel cash-register-form cash-register-open" onSubmit={openRegister}>
      <h2>Abrir caixa</h2>
      <p>Informe o fundo inicial contado. O banco impede mais de um caixa aberto por estabelecimento.</p>
      <label>Fundo inicial em dinheiro<input type="number" min="0" step="0.01" required value={openingCash} onChange={event => setOpeningCash(event.target.value)}/></label>
      <button className="auth-submit" disabled={saving}>{saving ? 'Abrindo...' : 'Abrir caixa'}</button>
    </form> : null}
    {displayedSession && !loading && <section className="panel cash-register-history">
      <h2>{activeSession ? 'Movimentações deste caixa' : 'Último caixa fechado'} — {new Date(displayedSession.opened_at).toLocaleString('pt-BR')}</h2>
      {!activeSession && <p>Fundo inicial: {formatBrl(Number(displayedSession.opening_cash))} • Esperado: {displayedSession.expected_cash === null ? '-' : formatBrl(Number(displayedSession.expected_cash))} • Contado: {displayedSession.closing_cash === null ? '-' : formatBrl(Number(displayedSession.closing_cash))}</p>}
      {movements.length ? <table><thead><tr><th>Data</th><th>Tipo</th><th>Motivo</th><th>Valor</th></tr></thead><tbody>{movements.map(movement => <tr key={movement.id}><td>{new Date(movement.created_at).toLocaleString('pt-BR')}</td><td>{movement.movement_type === 'supply' ? 'Suprimento' : 'Sangria'}</td><td>{movement.description}</td><td>{formatBrl(Number(movement.amount))}</td></tr>)}</tbody></table> : <p>Nenhuma sangria ou suprimento registrado.</p>}
    </section>}
  </>
}

type CartItem = Product & { quantity: number }
type Customer = { id: string; name: string; phone: string | null }
type CreditInstallmentInput = { dueDate: string; amount: string }
type NfeRecipientHandoff = {
  document: string
  name: string
  indicatorIe: string
  street: string
  number: string
  neighborhood: string
  municipalityCode: string
  city: string
  uf: string
  postalCode: string
}

const pendingSaleRequestStorageKey = 'zenira.pending-sale-request.v1'

function PDV({ onOpenCashRegister, onOpenNfeForSale }: {
  onOpenCashRegister: () => void
  onOpenNfeForSale: (saleId: string, recipient: NfeRecipientHandoff) => void
}) {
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
  const [storeCnpj, setStoreCnpj] = useState('')
  const [storeAddress, setStoreAddress] = useState('')
  const [lastSaleReceived, setLastSaleReceived] = useState('')
  const [operatorName, setOperatorName] = useState('Operador')
  const [cashSessionStatus, setCashSessionStatus] = useState<'loading' | 'open' | 'closed' | 'error'>('loading')
  const [storedSaleRequestKey] = useState(() => localStorage.getItem(pendingSaleRequestStorageKey))
  const saleRequestKeyRef = useRef<string | null>(storedSaleRequestKey)
  const saleRequestFingerprintRef = useRef<string | null>(null)
  const [pendingSaleRequest, setPendingSaleRequest] = useState(Boolean(storedSaleRequestKey))
  const [pendingRequestRetryable, setPendingRequestRetryable] = useState(false)
  const [resolvingSaleRequest, setResolvingSaleRequest] = useState(Boolean(storedSaleRequestKey))
  const [nfeRecipientEnabled, setNfeRecipientEnabled] = useState(false)
  const [nfeRecipientDocument, setNfeRecipientDocument] = useState('')
  const [nfeRecipientName, setNfeRecipientName] = useState('')
  const [nfeRecipientIndicatorIe, setNfeRecipientIndicatorIe] = useState('')
  const [nfeRecipientStreet, setNfeRecipientStreet] = useState('')
  const [nfeRecipientNumber, setNfeRecipientNumber] = useState('')
  const [nfeRecipientNeighborhood, setNfeRecipientNeighborhood] = useState('')
  const [nfeRecipientMunicipalityCode, setNfeRecipientMunicipalityCode] = useState('')
  const [nfeRecipientCity, setNfeRecipientCity] = useState('')
  const [nfeRecipientUf, setNfeRecipientUf] = useState('')
  const [nfeRecipientPostalCode, setNfeRecipientPostalCode] = useState('')

  useEffect(() => {
    if (!supabase) return
    if (saleRequestKeyRef.current) void resolvePendingSaleRequest()
    void supabase.rpc('get_cash_register_summary').then(({ data, error }) => {
      if (error) {
        setCashSessionStatus('error')
        setMessage(`Não foi possível verificar o caixa. Aplique a migration 202612200002: ${error.message}`)
        return
      }
      const summaryRows = (data || []) as CashRegisterSummary[]
      setCashSessionStatus(summaryRows.length > 0 ? 'open' : 'closed')
    })
    void Promise.all([
      supabase.from('products').select('*,categories!products_category_id_fkey(name),brands!products_brand_id_fkey(name),product_nfe_sales_profiles(*)').eq('status', 'active').order('name'),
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
      const { data } = await supabase!.from('stores').select('trade_name,legal_name,cnpj,street,number,neighborhood,city,state_code,postal_code').eq('id', storeId).maybeSingle()
      if (data) {
        setStoreName(String(data.trade_name || data.legal_name || 'SuperMarket'))
        setStoreCnpj(String(data.cnpj || '').replace(/\D/g, ''))
        setStoreAddress([
          data.street,
          data.number,
          data.neighborhood,
          data.city,
          data.state_code,
        ].filter(Boolean).join(', '))
      }
    })
  }, [])

  const filtered = useMemo(() => products.filter(product =>
    product.name.toLowerCase().includes(query.toLowerCase()) ||
    (product.barcode || '').includes(query)
  ), [products, query])
  const { subtotal, total } = calculatePdvTotals(cart, discount)
  const change = payment === 'cash' ? calculateChange(received, total) : 0
  const creditInstallmentsTotal = calculateInstallmentsTotal(creditInstallments)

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

  function clearPendingSaleRequest(): boolean {
    try {
      localStorage.removeItem(pendingSaleRequestStorageKey)
    } catch {
      setPendingSaleRequest(true)
      return false
    }
    saleRequestKeyRef.current = null
    saleRequestFingerprintRef.current = null
    setPendingSaleRequest(false)
    setPendingRequestRetryable(false)
    return true
  }

  async function resolvePendingSaleRequest() {
    const requestKey = saleRequestKeyRef.current
    if (!supabase || !requestKey) return
    setResolvingSaleRequest(true)
    try {
      const { data, error } = await supabase.rpc('get_sale_request_result', {
        p_idempotency_key: requestKey,
      })
      if (error) throw new Error(error.message)
      const rows = (data || []) as Array<{ sale_id: string }>
      const saleId = rows[0]?.sale_id
      if (!clearPendingSaleRequest()) {
        setMessage('O resultado foi consultado, mas não foi possível limpar a chave local pendente. Tente novamente antes de iniciar outra venda.')
        return
      }
      if (saleId) {
        setCart([])
        setReceived('')
        setDiscount('0')
        setMessage(`A venda ${saleId} já foi registrada. Não repita os itens; nenhum documento fiscal foi transmitido.`)
      } else {
        setMessage('A consulta confirmou que a tentativa não foi registrada. Você pode iniciar ou repetir a venda.')
      }
    } catch (resolveError) {
      setMessage(`Não foi possível confirmar o resultado da venda. Não inicie outra venda com os mesmos itens; tente consultar novamente. ${resolveError instanceof Error ? resolveError.message : 'Erro desconhecido.'}`)
    } finally {
      setResolvingSaleRequest(false)
    }
  }

  async function finalize() {
    if (!supabase || cart.length === 0) return
    if (resolvingSaleRequest) {
      setMessage('Aguarde a consulta da tentativa de venda pendente.')
      return
    }
    if (cashSessionStatus !== 'open') {
      setMessage('Abra e confira o caixa na tela Controle de Caixa antes de finalizar vendas.')
      return
    }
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
    const saleItems = cart.map(item => ({ product_id: item.id, quantity: item.quantity }))
    const saleInstallments = creditInstallments.map(item => ({
      due_date: item.dueDate,
      amount: Number(item.amount),
    }))
    const requestFingerprint = JSON.stringify(payment === 'store_credit'
      ? {
          items: saleItems,
          discount: Number(discount || 0),
          expected_total: total,
          customer_id: customerId || null,
          customer_name: customerId ? null : customerName.trim(),
          customer_phone: customerId ? null : customerPhone.trim() || null,
          installments: saleInstallments,
        }
      : {
          items: saleItems,
          payments: [{ method: payment, amount: total }],
          discount: Number(discount || 0),
        })
    if (saleRequestKeyRef.current && saleRequestFingerprintRef.current
        && saleRequestFingerprintRef.current !== requestFingerprint) {
      setMessage('Os dados mudaram após uma tentativa sem confirmação. Consulte o resultado antes de tentar outra venda.')
      return
    }
    if (saleRequestKeyRef.current && !saleRequestFingerprintRef.current) {
      setMessage('Consulte o resultado da tentativa pendente antes de finalizar outra venda.')
      return
    }
    if (!saleRequestKeyRef.current) {
      const newRequestKey = crypto.randomUUID()
      try {
        localStorage.setItem(pendingSaleRequestStorageKey, newRequestKey)
      } catch {
        setMessage('Não foi possível salvar localmente a chave idempotente. A venda não foi enviada; libere o armazenamento local e tente novamente.')
        return
      }
      saleRequestKeyRef.current = newRequestKey
      setPendingSaleRequest(true)
    }
    saleRequestFingerprintRef.current = requestFingerprint
    setPendingRequestRetryable(true)
    const idempotencyKey = saleRequestKeyRef.current
    setProcessing(true)
    setMessage('')
    try {
      const { data, error } = payment === 'store_credit'
        ? await supabase.rpc('finalize_credit_sale', {
          p_idempotency_key: idempotencyKey,
          p_items: saleItems,
          p_discount: Number(discount || 0),
          p_expected_total: total,
          p_customer_id: customerId || null,
          p_customer_name: customerId ? null : customerName.trim(),
          p_customer_phone: customerId ? null : customerPhone.trim() || null,
          p_installments: saleInstallments,
        })
        : await supabase.rpc('finalize_sale', {
          p_idempotency_key: idempotencyKey,
          p_items: saleItems,
          p_payments: [{ method: payment, amount: total }],
          p_discount: Number(discount || 0),
        })
      if (error) {
        setPendingSaleRequest(true)
        setMessage(`A venda não retornou confirmação. Consulte o resultado ou repita exatamente a mesma operação; a chave idempotente evita duplicidade. ${error.message}`)
      }
      else {
        const requestKeyCleared = clearPendingSaleRequest()
        setLastSaleId(String(data))
        setMessage(!requestKeyCleared
          ? 'Venda confirmada pelo banco, mas não foi possível limpar a chave local. Consulte o resultado pendente antes de iniciar outra venda.'
          : payment === 'store_credit'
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
      setLastSaleReceived(payment === 'cash' ? String(received || '0') : '0')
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
      void supabase.from('products').select('*,categories!products_category_id_fkey(name),brands!products_brand_id_fkey(name),product_nfe_sales_profiles(*)').eq('status', 'active').order('name').then(({ data: updated }) => setProducts((updated || []) as Product[]))
      }
    } catch (finalizeError) {
      setPendingSaleRequest(true)
      setMessage(`A conexão foi interrompida durante a finalização. Consulte o resultado antes de iniciar outra venda. ${finalizeError instanceof Error ? finalizeError.message : 'Erro desconhecido.'}`)
    } finally {
      setProcessing(false)
    }
  }

  async function printReceipt() {
    if (!lastSaleId) return
    const saleNumber = lastSaleId.slice(0, 8).toUpperCase()
    const lineWidth = 32
    const separator = '-'.repeat(lineWidth)
    const center = (value: string) => value
      .padStart(Math.floor((lineWidth + value.length) / 2))
      .padEnd(lineWidth)
    const formatCnpj = (cnpj: string) => {
      const digits = cnpj.replace(/\D/g, '')
      return /^\d{14}$/.test(digits)
        ? `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`
        : ''
    }
    const rightLine = (label: string, value: string) => {
      const left = label.toUpperCase()
      const right = formatReceiptMoney(value)
      if (left.length + right.length >= lineWidth) return `${left} ${right}`.slice(0, lineWidth)
      return `${left}${' '.repeat(lineWidth - left.length - right.length)}${right}`
    }
    const receivedValue = formatReceiptMoney(lastSaleReceived)
    const receivedNumber = Number(lastSaleReceived || 0)
    const totalNumber = parseReceiptMoney(lastSaleTotal) ?? 0
    const changeValue = receivedNumber > totalNumber
      ? (receivedNumber - totalNumber).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
      : 'R$ 0,00'
    const cnpj = formatCnpj(storeCnpj)
    const receiptText = [
      center(storeName.toUpperCase()),
      ...(cnpj ? [center(`CNPJ: ${cnpj}`)] : []),
      ...(storeAddress ? wrapReceiptLine(storeAddress.toUpperCase()).map(center) : []),
      separator,
      center('COMPROVANTE NÃO FISCAL'),
      center('SEM VALOR FISCAL'),
      center('NÃO É DANFE, NFC-e, SAT OU CUPOM FISCAL'),
      separator,
      center(`VENDA ${saleNumber}`),
      center(new Date().toLocaleString('pt-BR')),
      separator,
      'ITEM COD/DESC  QTD UN   VL ITEM',
      separator,
      ...lastSaleItems.flatMap((item, index) => {
        const prefix = `${String(index + 1).padStart(2, '0')} ${item.barcode || '0000'} `
        const itemName = wrapReceiptLine(item.name, Math.max(1, lineWidth - prefix.length))
        return [
          `${prefix}${itemName[0]}`,
          ...itemName.slice(1).map(line => `   ${line}`),
          `${item.quantity.toLocaleString('pt-BR')} ${item.unit} x ${formatReceiptMoney(item.unitPrice.toFixed(2))}`,
          rightLine('VALOR', item.total),
        ]
      }),
      separator,
      rightLine('SUBTOTAL', lastSaleSubtotal),
      ...(lastSaleDiscount > 0 ? rightLine('DESCONTO', lastSaleDiscount.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })) : []),
      rightLine('TOTAL', lastSaleTotal),
      separator,
      rightLine(lastSalePayment, lastSaleTotal),
      ...(lastSalePayment === 'DINHEIRO'
        ? [rightLine('RECEBIDO', receivedValue), rightLine('TROCO', changeValue)]
        : []),
      separator,
      ...wrapReceiptLine(`OPERADOR: ${operatorName}`),
      center('OBRIGADO. VOLTE SEMPRE!'),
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

  function openNfeForSale() {
    if (!lastSaleId) {
      setMessage('Finalize uma venda antes de preparar a NF-e.')
      return
    }
    if (!nfeRecipientEnabled) {
      setMessage('Ative os dados do comprador para preparar a NF-e.')
      return
    }
    const document = onlyDigits(nfeRecipientDocument)
    const documentValid = document.length === 11
      ? validCpf(document)
      : document.length === 14
        ? validCnpj(document)
        : false
    if (!documentValid ||
        !nfeRecipientName.trim() ||
        !['1', '2', '9'].includes(nfeRecipientIndicatorIe) ||
        !nfeRecipientStreet.trim() ||
        !nfeRecipientNumber.trim() ||
        !nfeRecipientNeighborhood.trim() ||
        !/^\d{7}$/.test(nfeRecipientMunicipalityCode) ||
        !nfeRecipientCity.trim() ||
        !/^[A-Z]{2}$/.test(nfeRecipientUf) ||
        !/^\d{8}$/.test(nfeRecipientPostalCode)) {
      setMessage('Complete CPF/CNPJ válido e endereço completo do destinatário antes de preparar a NF-e.')
      return
    }
    onOpenNfeForSale(lastSaleId, {
      document,
      name: nfeRecipientName.trim(),
      indicatorIe: nfeRecipientIndicatorIe,
      street: nfeRecipientStreet.trim(),
      number: nfeRecipientNumber.trim(),
      neighborhood: nfeRecipientNeighborhood.trim(),
      municipalityCode: nfeRecipientMunicipalityCode,
      city: nfeRecipientCity.trim(),
      uf: nfeRecipientUf,
      postalCode: nfeRecipientPostalCode,
    })
  }

  const keyboardActions = useRef({ finalize, printReceipt, lastSaleId })
  useEffect(() => {
    keyboardActions.current = { finalize, printReceipt, lastSaleId }
  })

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
        if (keyboardActions.current.lastSaleId) void keyboardActions.current.printReceipt()
        else setMessage('Não há comprovante da última venda.')
      } else if (key === 'f4') {
        event.preventDefault()
        void keyboardActions.current.finalize()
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
    <><div className="title-row"><div><span className="title-icon"><CreditCard size={21}/></span><div><h1>PDV - Caixa 1</h1><p>Registro de vendas</p></div></div><div className="pdv-heading-actions"><span className={`online ${cashSessionStatus === 'open' ? '' : 'cash-control-pending'}`}>{cashSessionStatus === 'open' ? <><CircleCheck size={13}/> Caixa aberto</> : cashSessionStatus === 'loading' ? 'Verificando caixa...' : <><CircleAlert size={13}/> Caixa {cashSessionStatus === 'error' ? 'indisponível' : 'fechado'}</>}</span><button className="secondary-button" onClick={onOpenCashRegister}>Controle de Caixa</button></div></div>
    {cashSessionStatus !== 'open' && <div className="cash-control-warning"><CircleAlert size={15}/>{cashSessionStatus === 'loading' ? 'Verificando se existe uma sessão de caixa aberta.' : 'Abra e confira o caixa antes de finalizar vendas. O banco também bloqueia vendas sem sessão ativa.'}</div>}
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
      }} placeholder="Busque ou leia o código de barras..." /></div><div className="pdv-product-list">{filtered.map(product => <button key={product.id} onClick={() => addProduct(product)}><ProductThumbnail imageUrl={product.image_url} name={product.name} category={product.categories?.name || ''} large/><span><strong>{product.name}</strong><small>{product.barcode || 'Sem código'} • Estoque {Number(product.stock).toLocaleString('pt-BR')}</small></span><b>{Number(product.sale_price).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}{product.is_weighed ? '/kg' : ''}</b></button>)}</div></section>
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
      <div className="nfe-pdv-recipient">
        <label className="check-label"><input type="checkbox" checked={nfeRecipientEnabled} onChange={event => setNfeRecipientEnabled(event.target.checked)} /> Preparar NF-e para esta venda (homologação)</label>
        {nfeRecipientEnabled && <div className="nfe-pdv-recipient-fields">
          <label>CPF/CNPJ destinatário obrigatório<input value={nfeRecipientDocument} onChange={event => setNfeRecipientDocument(onlyDigits(event.target.value))} maxLength={14} /></label>
          <label>Nome/Razão social obrigatório<input value={nfeRecipientName} onChange={event => setNfeRecipientName(event.target.value)} /></label>
          <label>Indicador IE obrigatório<select value={nfeRecipientIndicatorIe} onChange={event => setNfeRecipientIndicatorIe(event.target.value)}>
            <option value="">Selecione</option><option value="1">Contribuinte ICMS</option><option value="2">Contribuinte isento</option><option value="9">Não contribuinte</option>
          </select></label>
          <label>Logradouro obrigatório<input value={nfeRecipientStreet} onChange={event => setNfeRecipientStreet(event.target.value)} /></label>
          <label>Número obrigatório<input value={nfeRecipientNumber} onChange={event => setNfeRecipientNumber(event.target.value)} /></label>
          <label>Bairro obrigatório<input value={nfeRecipientNeighborhood} onChange={event => setNfeRecipientNeighborhood(event.target.value)} /></label>
          <label>Código IBGE obrigatório<input value={nfeRecipientMunicipalityCode} onChange={event => setNfeRecipientMunicipalityCode(onlyDigits(event.target.value))} maxLength={7} /></label>
          <label>Município obrigatório<input value={nfeRecipientCity} onChange={event => setNfeRecipientCity(event.target.value)} /></label>
          <label>UF obrigatório<input value={nfeRecipientUf} onChange={event => setNfeRecipientUf(event.target.value.toUpperCase())} maxLength={2} /></label>
          <label>CEP obrigatório<input value={nfeRecipientPostalCode} onChange={event => setNfeRecipientPostalCode(onlyDigits(event.target.value))} maxLength={8} /></label>
        </div>}
      </div>
      {message && <div className="auth-message">{message}</div>}
      {pendingSaleRequest && <button className="secondary-button" disabled={processing || resolvingSaleRequest} onClick={() => void resolvePendingSaleRequest()}>{resolvingSaleRequest ? 'Consultando tentativa...' : 'Consultar resultado da tentativa pendente'}</button>}
      <button className="checkout-button" disabled={processing || resolvingSaleRequest || (pendingSaleRequest && !pendingRequestRetryable) || cart.length === 0 || cashSessionStatus !== 'open'} onClick={()=>void finalize()}>{processing ? 'Finalizando...' : 'Finalizar venda'}</button>{lastSaleId && <button className="receipt-button" onClick={printReceipt}><Printer size={14}/> Imprimir comprovante</button>}{lastSaleId && <button className="receipt-button" type="button" onClick={openNfeForSale}>Preparar NF-e 55 em homologação</button>}</section>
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

function FiscalPage({ onOpenTaxReview, initialSaleId = '', initialRecipient }: {
  onOpenTaxReview: () => void
  initialSaleId?: string
  initialRecipient?: Partial<NfeRecipientHandoff>
}) {
  const [loading, setLoading] = useState(Boolean(supabase))
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(supabase ? '' : 'Supabase não está configurado.')
  const [nfeConnectionStatus, setNfeConnectionStatus] = useState<
    'not_tested' | 'status_service_responded' | 'connection_failed'
  >('not_tested')
  const [nfeConnectionResult, setNfeConnectionResult] = useState<{
    status: string | null
    message: string
    diagnostic?: NfeConnectionDiagnostic
  } | null>(null)
  const [nfeEnabled, setNfeEnabled] = useState(false)
  const [nfeAuthorizationMode, setNfeAuthorizationMode] = useState('blocked')
  const [nfceCscId, setNfceCscId] = useState('')
  const [nfceCsc, setNfceCsc] = useState('')
  const [nfceCscConfigured, setNfceCscConfigured] = useState(false)
  const [nfceCscStatusCscId, setNfceCscStatusCscId] = useState('')
  const [nfceCscMessage, setNfceCscMessage] = useState('')
  const [nfceEnvironment, setNfceEnvironment] = useState<'homologacao' | 'producao'>('homologacao')
  const [nfceEnabled, setNfceEnabled] = useState(false)
  const [nfceAuthorizationMode, setNfceAuthorizationMode] = useState('blocked')
  const [nfceSeries, setNfceSeries] = useState('1')
  const [nfceNextNumber, setNfceNextNumber] = useState('1')
  const [nfceNatureOperation, setNfceNatureOperation] = useState('VENDA AO CONSUMIDOR')
  const [nfceProductionConfirmed, setNfceProductionConfirmed] = useState(false)
  const [nfceConsumerDocument, setNfceConsumerDocument] = useState('')
  const [nfceConsumerName, setNfceConsumerName] = useState('')
  const [emittingNfce, setEmittingNfce] = useState(false)
  const [nfceConnectionMessage, setNfceConnectionMessage] = useState('')
  const [lastNfceResult, setLastNfceResult] = useState<{
    accessKey: string
    protocol: string
    qrCode: string
    environment: string
  } | null>(null)
  const [bridgeFiscalStatus, setBridgeFiscalStatus] = useState<Record<string, unknown> | null>(null)
  const [bridgeOnline, setBridgeOnline] = useState(false)
  const [bridgeError, setBridgeError] = useState('')
  const [hasCertificate, setHasCertificate] = useState(false)
  const [certificateMetadata, setCertificateMetadata] = useState<NfeLocalCertificateStatus | null>(null)
  const [documents, setDocuments] = useState<Array<{id:string;document_type:'nfce'|'nfe';number:number;series:number;status:string;environment:string;created_at:string;access_key:string|null;protocol:string|null;sale_id?:string|null;sefaz_status?:string|null;sefaz_message?:string|null;reconciliation_status?:string|null}>>([])
  const [documentsLoaded, setDocumentsLoaded] = useState(!supabase)
  const [documentsLoadError, setDocumentsLoadError] = useState(supabase ? '' : 'Supabase não está configurado.')
  const [taxProfileSummary, setTaxProfileSummary] = useState<{
    active: number
    incomplete: number
    error: string
  } | null>(null)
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
  const [testSales, setTestSales] = useState<NfeTestSale[]>([])
  const [selectedTestSaleId, setSelectedTestSaleId] = useState('')
  const [emittingTestNfe, setEmittingTestNfe] = useState(false)
  const [signatureDiagnostic, setSignatureDiagnostic] = useState<NfeSignatureDiagnosticResult | null>(null)
  const [runningSignatureDiagnostic, setRunningSignatureDiagnostic] = useState(false)
  const [recipient, setRecipient] = useState({
    document: '',
    name: '',
    indicatorIe: '',
    street: '',
    number: '',
    neighborhood: '',
    municipalityCode: '',
    city: '',
    uf: '',
    postalCode: '',
  })
  useEffect(() => {
    if (initialSaleId) setSelectedTestSaleId(initialSaleId)
    if (initialRecipient) setRecipient(current => ({
      document: initialRecipient.document ?? current.document,
      name: initialRecipient.name ?? current.name,
      indicatorIe: initialRecipient.indicatorIe ?? current.indicatorIe,
      street: initialRecipient.street ?? current.street,
      number: initialRecipient.number ?? current.number,
      neighborhood: initialRecipient.neighborhood ?? current.neighborhood,
      municipalityCode: initialRecipient.municipalityCode ?? current.municipalityCode,
      city: initialRecipient.city ?? current.city,
      uf: initialRecipient.uf ?? current.uf,
      postalCode: initialRecipient.postalCode ?? current.postalCode,
    }))
  }, [initialSaleId, initialRecipient])
  const [company, setCompany] = useState<{
    trade_name:string
    legal_name:string
    cnpj:string
    responsible_name:string|null
    responsible_cpf:string|null
    state_registration:string|null
    tax_regime:string|null
    email:string|null
    phone:string|null
    cep:string|null
    street:string|null
    number:string|null
    complement:string|null
    neighborhood:string|null
    city:string|null
    state_code:string|null
  } | null>(null)
  const [issuerForm, setIssuerForm] = useState<EmitterFiscalProfile>({
    legalName: '',
    tradeName: '',
    cnpj: '',
    responsibleName: '',
    responsibleCpf: '',
    stateRegistration: '',
    taxRegime: '',
    email: '',
    phone: '',
    postalCode: '',
    street: '',
    number: '',
    complement: '',
    neighborhood: '',
    city: '',
    stateCode: '',
  })
  const [issuerDirty, setIssuerDirty] = useState(false)
  const [form, setForm] = useState({
    environment: 'homologacao',
    nfeSeries: '1',
    nfeNextNumber: '1',
    nfeCrt: '',
    nfeNatureOperation: '',
    nfeConsumerFinal: '',
    nfeBuyerPresence: '',
    uf: '',
    municipalityCode: '',
    municipalityName: '',
    municipalRegistration: '',
  })

  async function configureNfeCertificateLocally() {
    if (!company) throw new Error('Configure os dados do emitente antes de selecionar o certificado.')
    const response = await bridgeFetch('/fiscal/nfe/certificate/configure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cnpj: company.cnpj }),
    })
    const result = await response.json()
    if (!response.ok || !result.success) {
      if (result.cancelled) return false
      throw new Error(result.error || 'Não foi possível configurar o certificado localmente.')
    }
    const metadata = result.certificate as NfeLocalCertificateStatus
    const matchesIssuer = metadata.cnpj === onlyDigits(company.cnpj)
    setCertificateMetadata(metadata)
    setHasCertificate(metadata.valid && metadata.hasClientAuth && matchesIssuer)
    if (!matchesIssuer) throw new Error('O CNPJ do certificado não corresponde ao emitente.')
    return true
  }

  async function handleConfigureNfeCertificate() {
    setSaving(true)
    setMessage('O aplicativo desktop abrirá o seletor e solicitará a senha em uma janela local segura.')
    try {
      const configured = await configureNfeCertificateLocally()
      setMessage(configured
        ? 'Certificado validado e salvo criptografado neste computador.'
        : 'Seleção do certificado cancelada.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível configurar o A1 localmente.')
    } finally {
      setSaving(false)
    }
  }

  async function handleClearNfeCertificate() {
    if (!window.confirm('Remover o certificado A1 armazenado neste computador?')) return
    setSaving(true)
    setMessage('')
    try {
      const response = await bridgeFetch('/fiscal/nfe/certificate/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Não foi possível remover o certificado local.')
      }
      setCertificateMetadata(null)
      setHasCertificate(false)
      setNfeConnectionStatus('not_tested')
      setNfeConnectionResult(null)
      setMessage('Certificado A1 removido deste computador.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível remover o certificado local.')
    } finally {
      setSaving(false)
    }
  }

  async function testNfeConnection() {
    setMessage('')
    setNfeConnectionStatus('not_tested')
    setNfeConnectionResult(null)
    try {
      if (!supabase || !company) {
        setMessage('Configure os dados da empresa antes de testar a NF-e.')
        return
      }
      const response = await bridgeFetch('/fiscal/nfe/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          environment: 'homologacao',
          cnpj: company.cnpj,
          uf: 'MA',
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        setNfeConnectionStatus('connection_failed')
        setNfeConnectionResult({
          status: typeof result.sefazStatus === 'string' ? result.sefazStatus : null,
          message: result.error || 'Não foi possível conectar à SEFAZ.',
          diagnostic: result.diagnostic as NfeConnectionDiagnostic | undefined,
        })
        setMessage(result.error || 'Não foi possível conectar à SEFAZ.')
        return
      }
      setNfeConnectionStatus('status_service_responded')
      setNfeConnectionResult({
        status: typeof result.sefazStatus === 'string' ? result.sefazStatus : null,
        message: typeof result.message === 'string' ? result.message : 'Resposta do serviço de status recebida.',
        diagnostic: result.diagnostic as NfeConnectionDiagnostic | undefined,
      })
      setMessage(`Serviço de status da NF-e respondeu em homologação (cStat ${result.sefazStatus || 'não informado'}). Isso não comprova credenciamento nem autoriza emissão.`)
    } catch (error) {
      setNfeConnectionStatus('connection_failed')
      const errorMessage = error instanceof Error ? error.message : 'Local Bridge fiscal indisponível.'
      setNfeConnectionResult({ status: null, message: errorMessage })
      setMessage(errorMessage)
    }
  }

  async function loadNfeTestSales() {
    if (!supabase) return
    const { data, error } = await supabase.from('sales')
      .select('id,number,total,subtotal,discount,created_at,sale_items(product_id,name,quantity,unit_price,total,products(unit,barcode,product_nfe_sales_profiles(*))),sale_payments(method,amount)')
      .eq('status', 'completed')
      .order('created_at', { ascending: false })
      .limit(20)
    if (error) {
      setMessage(`Não foi possível carregar vendas para teste: ${error.message}`)
      return
    }
    setTestSales((data || []) as NfeTestSale[])
  }

  async function loadFiscalDocuments() {
    if (!supabase) return
    const { data, error } = await supabase.from('fiscal_documents')
      .select('id,document_type,number,series,status,environment,created_at,access_key,protocol,sale_id,sefaz_status,sefaz_message,reconciliation_status')
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) {
      setDocumentsLoaded(true)
      setDocumentsLoadError(error.message)
      throw new Error(error.message)
    }
    setDocuments((data || []) as typeof documents)
    setDocumentsLoaded(true)
    setDocumentsLoadError('')
  }

  async function persistAuthorizedFiscal(
    documentId: string,
    storeId: string,
    result: NfeAuthorizedResult | NfceAuthorizedResult,
    documentType: 'nfe' | 'nfce' = 'nfe',
  ) {
    if (!supabase) throw new Error('Supabase não está configurado.')
    const attestationPayload = result.authorizationAttestation?.payload as
      | NfeAuthorizedResult['authorizationAttestation']['payload']
      | NfceAuthorizedResult['authorizationAttestation']['payload']
      | undefined
    if (!/^\d{44}$/.test(result.accessKey) || !result.protocol ||
        !['100', '150'].includes(result.sefazStatus) ||
        attestationPayload?.documentId !== documentId ||
        attestationPayload.accessKey !== result.accessKey ||
        attestationPayload.protocol !== result.protocol ||
        (documentType === 'nfce' && (
          ![2, 3].includes(attestationPayload.version) ||
          (attestationPayload as NfceAuthorizedResult['authorizationAttestation']['payload'])
            .documentType !== 'nfce' ||
          !(result as NfceAuthorizedResult).qrCode
        ))) {
      throw new Error('A resposta ou a atestação de autorização da SEFAZ está incompleta ou divergente.')
    }
    const recordResultRpc = documentType === 'nfce'
      ? 'record_nfce_result'
      : 'record_nfe_homologation_result'
    const qrCode = documentType === 'nfce' ? (result as NfceAuthorizedResult).qrCode : null
    const { data: duplicate, error: duplicateError } = await supabase.from('fiscal_documents')
      .select('id')
      .eq('access_key', result.accessKey)
      .neq('id', documentId)
      .maybeSingle()
    if (duplicateError) throw new Error(`Não foi possível verificar duplicidade da chave NF-e: ${duplicateError.message}`)
    if (duplicate) throw new Error('Esta chave de acesso já está vinculada a outro documento; a autorização não foi registrada.')

    async function uploadImmutableFiscalFile(path: string, body: Blob, contentType: string) {
      const { error } = await supabase!.storage.from('fiscal-documents')
        .upload(path, body, { upsert: false, contentType })
      if (!error) return

      const { data: stored, error: downloadError } = await supabase!.storage
        .from('fiscal-documents').download(path)
      if (downloadError || !stored) {
        throw new Error(`Não foi possível armazenar ${path}: ${error.message}`)
      }
      const [storedBytes, expectedBytes] = await Promise.all([
        stored.arrayBuffer(),
        body.arrayBuffer(),
      ])
      const storedArray = new Uint8Array(storedBytes)
      const expectedArray = new Uint8Array(expectedBytes)
      if (storedArray.length !== expectedArray.length ||
          storedArray.some((byte, index) => byte !== expectedArray[index])) {
        throw new Error(`O arquivo fiscal existente diverge do retorno validado: ${path}`)
      }
    }
    const basePath = `${storeId}/${documentType}/${result.accessKey}`
    const files = [
      {
        path: `${basePath}/assinado.xml`,
        body: new Blob([result.signedXml], { type: 'application/xml' }),
        contentType: 'application/xml',
      },
      {
        path: `${basePath}/autorizado.xml`,
        body: new Blob([result.authorizedXml], { type: 'application/xml' }),
        contentType: 'application/xml',
      },
      {
        path: `${basePath}/danfe.pdf`,
        body: new Blob([Uint8Array.from(atob(result.danfeBase64), char => char.charCodeAt(0))], { type: 'application/pdf' }),
        contentType: 'application/pdf',
      },
    ]
    try {
      for (const file of files) {
        await uploadImmutableFiscalFile(file.path, file.body, file.contentType)
      }
    } catch (error) {
      const uploadErrorMessage = error instanceof Error ? error.message : 'Falha ao armazenar documentos fiscais.'
      const { error: recordError } = await supabase.rpc(recordResultRpc, {
        p_document_id: documentId,
        p_status: 'transmitting',
        p_access_key: result.accessKey,
        p_xml_signed: result.signedXml,
        p_sefaz_message: `Retorno autorizado recebido; armazenamento remoto pendente: ${uploadErrorMessage}`,
        ...(documentType === 'nfce' ? { p_qr_code: qrCode } : {}),
      })
      if (recordError) {
        throw new Error(`${uploadErrorMessage} Não foi possível manter a consulta pendente: ${recordError.message}`)
      }
      return {
        uploadErrorMessage,
        danfe: files[2].body,
        localStorageError: result.localStorageError || '',
      }
    }

    const { data: authorizationResult, error: recordError } = await supabase.functions.invoke('nfe-authorized-result', {
      body: { authorizationAttestation: result.authorizationAttestation },
    })
    if (recordError || authorizationResult?.success !== true) {
      const message = `A atestação da autorização não foi validada pelo servidor: ${recordError?.message || 'resposta inválida.'}`
      const { error: pendingError } = await supabase.rpc(recordResultRpc, {
        p_document_id: documentId,
        p_status: 'transmitting',
        p_access_key: result.accessKey,
        p_xml_signed: result.signedXml,
        p_sefaz_message: message,
        ...(documentType === 'nfce' ? { p_qr_code: qrCode } : {}),
      })
      if (pendingError) throw new Error(`${message} Não foi possível manter a consulta pendente: ${pendingError.message}`)
      throw new Error(message)
    }
    return {
      uploadErrorMessage: '',
      danfe: files[2].body,
      localStorageError: result.localStorageError || '',
    }
  }

  function persistAuthorizedNfe(
    documentId: string,
    storeId: string,
    result: NfeAuthorizedResult,
  ) {
    return persistAuthorizedFiscal(documentId, storeId, result, 'nfe')
  }

  function downloadNfeDanfe(blob: Blob, accessKey: string) {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `DANFE-${accessKey}.pdf`
    link.click()
    URL.revokeObjectURL(url)
  }

  async function runNfeEmissionPreflight(
    sale: NfeTestSale,
    companyData: NonNullable<typeof company>,
  ) {
    const signatureResponse = await bridgeFetch('/fiscal/nfe/signature-diagnostic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildNfeRequestPayload(sale, companyData, {
        environment: 'homologacao',
        crt: form.nfeCrt,
        series: form.nfeSeries,
        naturezaOperacao: form.nfeNatureOperation.trim(),
        consumidorFinal: form.nfeConsumerFinal,
        presencaComprador: form.nfeBuyerPresence,
      })),
    })
    const signatureResult = await signatureResponse.json() as NfeSignatureDiagnosticResult
    setSignatureDiagnostic(signatureResult)
    if (!signatureResponse.ok || signatureResult.success !== true) {
      throw new Error(signatureResult.error || 'A validação local de XML e assinatura falhou.')
    }

    const connectionResponse = await bridgeFetch('/fiscal/nfe/test-connection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        environment: 'homologacao',
        cnpj: companyData.cnpj,
        uf: 'MA',
      }),
    })
    const connectionResult = await connectionResponse.json()
    setNfeConnectionResult({
      status: typeof connectionResult.sefazStatus === 'string'
        ? connectionResult.sefazStatus
        : null,
      message: connectionResult.error || connectionResult.message || '',
      diagnostic: connectionResult.diagnostic as NfeConnectionDiagnostic | undefined,
    })
    if (!connectionResponse.ok || connectionResult.success !== true) {
      setNfeConnectionStatus('connection_failed')
      throw new Error(connectionResult.error || 'O teste de comunicação com a SEFAZ falhou.')
    }
    setNfeConnectionStatus('status_service_responded')
  }

  function buildNfeRequestPayload(
    sale: NfeTestSale,
    companyData: NonNullable<typeof company>,
    configuration: Record<string, unknown>,
    recipientOverride?: Record<string, unknown>,
  ) {
    return {
      sale: {
        id: sale.id,
        number: sale.number,
        subtotal: sale.subtotal,
        discount: sale.discount,
        total: sale.total,
        items: sale.sale_items.map(item => ({
          product_id: item.product_id,
          name: item.name,
          quantity: item.quantity,
          unit_price: item.unit_price,
          total: item.total,
          product: Array.isArray(item.products) ? item.products[0] || null : item.products,
        })),
        payments: sale.sale_payments,
      },
      company: {
        cnpj: companyData.cnpj,
        legalName: companyData.legal_name || companyData.trade_name,
        stateRegistration: companyData.state_registration || '',
        street: companyData.street || '',
        number: companyData.number || '',
        neighborhood: companyData.neighborhood || '',
        city: companyData.city || '',
        municipalityCode: form.municipalityCode,
        uf: form.uf,
        postalCode: companyData.cep || '',
      },
      configuration,
      recipient: recipientOverride || recipient,
    }
  }

  function getNfeSignatureDiagnosticMissingFields(sale: NfeTestSale | null) {
    const emissionOnlyFields = new Set([
      'próximo número NF-e',
      'habilitação explícita de emissão em homologação (atualmente bloqueada)',
      'senha do certificado A1 para salvar localmente',
    ])
    const missing = getNfePreparationMissingFields(sale).filter(field =>
      !emissionOnlyFields.has(field) && !field.startsWith('certificado no formato') &&
      !field.startsWith('certificado A1 de até'),
    )
    if (!hasCertificate) missing.push('certificado A1 configurado neste computador')
    if (!bridgeOnline) missing.push('bridge fiscal local conectado')
    return [...new Set(missing)]
  }

  async function runNfeSignatureDiagnostic() {
    if (runningSignatureDiagnostic) return
    const sale = testSales.find(item => item.id === selectedTestSaleId) || null
    const missing = getNfeSignatureDiagnosticMissingFields(sale)
    if (!sale || !company || missing.length) {
      setSignatureDiagnostic({
        success: false,
        status: 'blocked',
        error: missing.length
          ? `Complete ou confirme antes do diagnóstico: ${missing.join(', ')}.`
          : 'Selecione uma venda concluída e configure os dados da empresa.',
        transmitted: false,
        numberReserved: false,
        authorizationStateChanged: false,
        steps: [{
          stage: 'Pré-requisitos',
          status: 'failed',
          message: missing.length
            ? `Pendências: ${missing.join(', ')}.`
            : 'Venda ou cadastro do emitente não disponível.',
        }],
      })
      return
    }

    setRunningSignatureDiagnostic(true)
    setSignatureDiagnostic(null)
    setMessage('')
    try {
      const response = await bridgeFetch('/fiscal/nfe/signature-diagnostic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildNfeRequestPayload(sale, company, {
          environment: 'homologacao',
          crt: form.nfeCrt,
          series: form.nfeSeries,
          naturezaOperacao: form.nfeNatureOperation.trim(),
          consumidorFinal: form.nfeConsumerFinal,
          presencaComprador: form.nfeBuyerPresence,
        })),
      })
      const result = await response.json() as NfeSignatureDiagnosticResult
      if (!response.ok || result.success !== true) {
        setSignatureDiagnostic({
          ...result,
          success: false,
          status: result.status || 'failed',
          error: result.error || 'O diagnóstico local falhou.',
          transmitted: false,
          numberReserved: false,
          authorizationStateChanged: false,
        })
        return
      }
      setSignatureDiagnostic(result)
    } catch (error) {
      setSignatureDiagnostic({
        success: false,
        status: 'connection_error',
        error: error instanceof Error ? error.message : 'Não foi possível conectar ao bridge local.',
        transmitted: false,
        numberReserved: false,
        authorizationStateChanged: false,
        steps: [{
          stage: 'Bridge local',
          status: 'failed',
          message: error instanceof Error ? error.message : 'Não foi possível conectar ao bridge local.',
        }],
      })
    } finally {
      setRunningSignatureDiagnostic(false)
    }
  }

  async function emitTestNfe() {
    if (!supabase || emittingTestNfe) return
    const sale = testSales.find(item => item.id === selectedTestSaleId)
    if (!sale || !company) {
      setMessage('Selecione uma venda concluída e configure os dados da empresa.')
      return
    }
    const preparationMissingFields = getNfePreparationMissingFields(sale)
    if (preparationMissingFields.length) {
      setMessage(`NF-e não preparada. Complete ou confirme: ${preparationMissingFields.join(', ')}.`)
      return
    }

    setEmittingTestNfe(true)
    setMessage('Validando XML, certificado e comunicação com a SEFAZ antes de reservar numeração...')
    let documentId: string | null = null
    let documentResultRecorded = false
    try {
      const membership = await getCurrentStoreMembership()
      if (membership.role !== 'owner') {
        throw new Error('Somente o proprietário pode transmitir NF-e de teste.')
      }
      const { data: fiscalConfiguration, error: fiscalConfigurationError } = await supabase
        .from('fiscal_configurations')
        .select('environment,nfe_enabled,nfe_authorization_mode')
        .eq('store_id', membership.store_id)
        .maybeSingle()
      if (fiscalConfigurationError) throw new Error(fiscalConfigurationError.message)
      if (fiscalConfiguration?.environment !== 'homologacao' ||
          fiscalConfiguration.nfe_enabled !== true ||
          fiscalConfiguration.nfe_authorization_mode !== 'homologacao') {
        throw new Error('Emissão bloqueada: habilite explicitamente somente o ambiente de homologação.')
      }

      const { data: existingNfeDocuments, error: existingNfeError } = await supabase
        .from('fiscal_documents')
        .select('id,status')
        .eq('sale_id', sale.id)
        .in('status', ['pending', 'transmitting', 'authorized', 'contingency'])
        .limit(1)
      if (existingNfeError) throw new Error(`Não foi possível verificar duplicidade da venda: ${existingNfeError.message}`)
      if (existingNfeDocuments && existingNfeDocuments.length > 0) {
        throw new Error('Esta venda já possui documento fiscal pendente ou autorizado. Não é permitido iniciar nova nota para ela.')
      }

      await runNfeEmissionPreflight(sale, company)

      const { data: reservationData, error: reservationError } = await supabase.rpc(
        'reserve_nfe_homologation_document',
        { p_sale_id: sale.id },
      )
      if (reservationError) throw new Error(reservationError.message)
      const reservation = Array.isArray(reservationData) ? reservationData[0] : reservationData
      if (!reservation?.document_id || !reservation.series || !reservation.number) {
        throw new Error('A reserva da numeração NF-e retornou dados inválidos.')
      }
      const reservedDocumentId = String(reservation.document_id)
      documentId = reservedDocumentId

      const response = await bridgeFetch('/fiscal/nfe/emit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: reservedDocumentId,
          supabase: await getBridgeSupabaseSession(),
          ...buildNfeRequestPayload(sale, company, {
            environment: 'homologacao',
            crt: form.nfeCrt,
            series: reservation.series,
            number: reservation.number,
            naturezaOperacao: form.nfeNatureOperation.trim(),
            consumidorFinal: form.nfeConsumerFinal,
            presencaComprador: form.nfeBuyerPresence,
          }),
        }),
      }, 120000)
      const result = await response.json()
      if (!response.ok || !result.success) {
        const status = result.status === 'denied'
          ? 'denied'
          : result.status === 'rejected'
          ? 'rejected'
          : result.status === 'transmission_error' || result.status === 'not_authorized'
            ? 'transmitting'
            : 'not_transmitted'
        const { error: recordError } = await supabase.rpc('record_nfe_homologation_result', {
          p_document_id: documentId,
          p_status: status,
          p_access_key: result.accessKey || null,
          p_xml_signed: result.signedXml || null,
          p_sefaz_status: status === 'transmitting' && ['100', '150'].includes(result.sefazStatus)
            ? null
            : result.sefazStatus || null,
          p_sefaz_message: result.error || 'Resultado da transmissão não confirmado.',
        })
        if (recordError) {
          throw new Error(`${result.error || 'Falha ao transmitir NF-e.'} Não foi possível registrar o resultado: ${recordError.message}`)
        }
        documentResultRecorded = true
        await loadNfeTestSales()
        await loadFiscalDocuments()
        setMessage(status === 'transmitting'
          ? `${result.error || 'Resposta da SEFAZ não confirmada.'} Não tente novamente com esta numeração até consultar seu estado.`
          : status === 'not_transmitted'
            ? result.missing?.length
              ? `Nenhuma nota transmitida. Pendências: ${result.missing.join(', ')}.`
              : result.error || 'Nenhuma nota foi transmitida.'
            : result.error || 'NF-e rejeitada pela SEFAZ.')
        return
      }

      // A15: chave/XML ja persistidos pelo bridge antes da transmissao; se o
      // registro do autorizado falhar, o catch nao pode regravar por cima.
      documentResultRecorded = true
      const saved = await persistAuthorizedNfe(reservedDocumentId, membership.store_id, result as NfeAuthorizedResult)
      if (!saved.uploadErrorMessage) downloadNfeDanfe(saved.danfe, result.accessKey)
      await loadFiscalDocuments()
      setMessage(saved.uploadErrorMessage
        ? `NF-e autorizada pela SEFAZ, mas o upload dos documentos falhou: ${saved.uploadErrorMessage}.`
        : saved.localStorageError
          ? `NF-e autorizada e armazenada no Supabase, mas a cópia local falhou: ${saved.localStorageError}.`
          : `NF-e autorizada em homologação. Chave: ${result.accessKey}. O DANFE foi baixado em PDF.`)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível emitir a NF-e de teste.'
      if (documentId && !documentResultRecorded) {
        const { error: recordError } = await supabase.rpc('record_nfe_homologation_result', {
          p_document_id: documentId,
          p_status: 'transmitting',
          p_sefaz_message: message,
        })
        if (recordError) setMessage(`${message} Não foi possível atualizar o documento reservado: ${recordError.message}`)
        else setMessage(`${message} A numeração foi reservada; consulte o estado antes de tentar novamente.`)
      } else {
        setMessage(message)
      }
    } finally {
      setEmittingTestNfe(false)
    }
  }

  async function consultNfeDocument(document: typeof documents[number]) {
    if (!supabase || emittingTestNfe || !document.access_key) return
    setEmittingTestNfe(true)
    setMessage('Consultando a situação da NF-e diretamente na SEFAZ...')
    try {
      const { data: savedDocument, error: documentError } = await supabase.from('fiscal_documents')
        .select('xml_signed,status')
        .eq('id', document.id)
        .single()
      if (documentError) throw new Error(documentError.message)
      if (savedDocument.status !== 'transmitting' || !savedDocument.xml_signed) {
        throw new Error('O documento não está pendente de consulta ou não possui XML assinado.')
      }

      const response = await bridgeFetch('/fiscal/nfe/consult', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: document.id,
          accessKey: document.access_key,
          signedXml: savedDocument.xml_signed,
          supabase: await getBridgeSupabaseSession(),
        }),
      }, 120000)
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'A consulta à SEFAZ falhou.')
      if (!result.success) {
        const { error: updateError } = await supabase.rpc('record_nfe_homologation_result', {
          p_document_id: document.id,
          p_status: 'transmitting',
          p_access_key: document.access_key,
          p_xml_signed: savedDocument.xml_signed,
          p_sefaz_status: ['100', '150'].includes(result.sefazStatus)
            ? null
            : result.sefazStatus || null,
          p_sefaz_message: result.message || result.error || 'A SEFAZ ainda não confirmou autorização.',
        })
        if (updateError) throw new Error(updateError.message)
        await loadFiscalDocuments()
        setMessage(`SEFAZ cStat ${result.sefazStatus || 'indisponível'}: ${result.message || 'a situação continua pendente.'}`)
        return
      }

      const membership = await getCurrentStoreMembership()
      if (membership.role !== 'owner') {
        throw new Error('Somente o proprietário pode registrar a autorização consultada.')
      }
      const saved = await persistAuthorizedNfe(document.id, membership.store_id, result as NfeAuthorizedResult)
      if (!saved.uploadErrorMessage) downloadNfeDanfe(saved.danfe, result.accessKey)
      await loadFiscalDocuments()
      setMessage(saved.uploadErrorMessage
        ? `A SEFAZ confirmou a autorização, mas o upload dos documentos falhou: ${saved.uploadErrorMessage}.`
        : saved.localStorageError
          ? `Autorização confirmada e armazenada no Supabase; a cópia local falhou: ${saved.localStorageError}.`
          : `Autorização confirmada pela SEFAZ. Protocolo ${result.protocol}; DANFE baixado.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível consultar a NF-e.')
    } finally {
      setEmittingTestNfe(false)
    }
  }

  async function downloadStoredNfeDanfe(document: typeof documents[number]) {
    if (!supabase || !document.access_key) return
    try {
      const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
      if (storeError || !storeId) throw new Error(storeError?.message || 'Estabelecimento não encontrado.')
      const path = `${storeId}/${document.document_type}/${document.access_key}/danfe.pdf`
      const { data, error } = await supabase.storage.from('fiscal-documents').createSignedUrl(path, 60)
      if (error) throw new Error(error.message)
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível abrir o DANFE armazenado.')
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
    let membership: Awaited<ReturnType<typeof getCurrentStoreMembership>>
    try {
      membership = await getCurrentStoreMembership()
    } catch (membershipError) {
      setMessage(membershipError instanceof Error ? membershipError.message : 'Não foi possível verificar a loja atual.')
      return
    }
    if (membership.role !== 'owner') {
      setMessage('Somente o proprietário pode sincronizar documentos fiscais.')
      return
    }

    let completedPages = 0
    let importedCount = 0
    try {
      if (!hasCertificate) {
        throw new Error('Configure o certificado A1 localmente antes de sincronizar.')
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
    }
  }

  function getNfeConnectionMissingFields() {
    const missing: string[] = []
    if (!company) return ['dados cadastrais da empresa']
    if (!/^\d{14}$/.test(onlyDigits(issuerForm.cnpj))) missing.push('CNPJ válido')
    if (!issuerForm.legalName.trim()) missing.push('razão social')
    if (!issuerForm.stateRegistration.trim()) missing.push('inscrição estadual')
    if (!issuerForm.street.trim()) missing.push('logradouro')
    if (!issuerForm.number.trim()) missing.push('número do endereço')
    if (!issuerForm.neighborhood.trim()) missing.push('bairro')
    if (!/^\d{8}$/.test(onlyDigits(issuerForm.postalCode))) missing.push('CEP com 8 dígitos')
    if (!issuerForm.city.trim()) missing.push('município')
    if (!/^[A-Z]{2}$/.test(issuerForm.stateCode.trim().toUpperCase())) missing.push('UF do emitente')
    if (!form.municipalityName.trim()) missing.push('município')
    if (!/^\d{7}$/.test(form.municipalityCode.trim())) missing.push('código IBGE do município com 7 dígitos')
    if (form.uf !== 'MA') missing.push('UF MA')
    if (issuerForm.taxRegime === 'mei') {
      missing.push('provedor compatível com CRT 4 do MEI (não suportado pelo gerador atual)')
    } else if (issuerForm.taxRegime === 'simples' && !['1', '2'].includes(form.nfeCrt)) {
      missing.push('CRT 1 ou 2 confirmado pelo contador para o Simples Nacional')
    } else if (['real', 'presumido'].includes(issuerForm.taxRegime) && form.nfeCrt !== '3') {
      missing.push('CRT 3 confirmado pelo contador para o regime normal')
    } else if (!['1', '2', '3'].includes(form.nfeCrt)) {
      missing.push('CRT confirmado pelo contador')
    }
    if (!/^\d{1,3}$/.test(form.nfeSeries) || Number(form.nfeSeries) < 1 || Number(form.nfeSeries) > 999) missing.push('série NF-e entre 1 e 999')
    if (!/^\d+$/.test(form.nfeNextNumber) || Number(form.nfeNextNumber) < 1) missing.push('próximo número NF-e')
    if (!hasCertificate) missing.push('certificado A1 configurado e validado neste computador')
    if (issuerDirty) missing.push('salvar as alterações cadastrais do emitente')
    return missing
  }

  function getNfePreparationMissingFields(sale: NfeTestSale | null) {
    const missing = [...getNfeConnectionMissingFields()]
    if (issuerDirty) missing.push('salvar as alterações cadastrais do emitente')
    if (!nfeEnabled || nfeAuthorizationMode !== 'homologacao') {
      missing.push('habilitação explícita de emissão em homologação (atualmente bloqueada)')
    }
    if (!sale) missing.push('selecionar uma venda concluída')
    if (!form.nfeNatureOperation.trim()) missing.push('natureza da operação confirmada')
    if (!['0', '1'].includes(form.nfeConsumerFinal)) missing.push('indicador de consumidor final')
    if (!['0', '1', '2', '3', '4', '5', '9'].includes(form.nfeBuyerPresence)) missing.push('presença do comprador')
    const recipientDocument = onlyDigits(recipient.document)
    if (recipientDocument.length === 11 && !validCpf(recipientDocument)) {
      missing.push('CPF válido do destinatário')
    } else if (recipientDocument.length === 14 && !validCnpj(recipientDocument)) {
      missing.push('CNPJ válido do destinatário')
    } else if (![11, 14].includes(recipientDocument.length)) {
      missing.push('CPF/CNPJ válido do destinatário')
    }
    if (!recipient.name.trim()) missing.push('nome ou razão social do destinatário')
    if (!recipient.indicatorIe) missing.push('indicador de inscrição estadual do destinatário')
    if (!recipient.street.trim()) missing.push('logradouro do destinatário')
    if (!recipient.number.trim()) missing.push('número do endereço do destinatário')
    if (!recipient.neighborhood.trim()) missing.push('bairro do destinatário')
    if (!/^\d{7}$/.test(recipient.municipalityCode)) missing.push('código IBGE do município do destinatário')
    if (!recipient.city.trim()) missing.push('município do destinatário')
    if (!/^[A-Z]{2}$/.test(recipient.uf)) missing.push('UF do destinatário')
    if (!/^\d{8}$/.test(recipient.postalCode)) missing.push('CEP do destinatário com 8 dígitos')
    if (sale) {
      const needsDestinationTax = recipient.uf !== form.uf &&
        form.nfeConsumerFinal === '1' && recipient.indicatorIe === '9'
      for (const item of sale.sale_items) {
        const profile = salesProfileFor(item.products)
        const profileMissing = getNfeSalesProfileMissingFields(profile, form.nfeCrt, needsDestinationTax)
        missing.push(...profileMissing.map(field => `${item.name}: ${field}`))
      }
      if (!sale.sale_payments.length) missing.push('forma de pagamento da venda')
      if (sale.sale_payments.some(payment => !['cash', 'credit', 'debit', 'pix'].includes(payment.method))) {
        missing.push('forma de pagamento compatível com NF-e')
      }
    }
    return [...new Set(missing)]
  }

  function updateIssuerField<K extends keyof EmitterFiscalProfile>(
    field: K,
    value: EmitterFiscalProfile[K],
  ) {
    setIssuerForm(current => ({ ...current, [field]: value }))
    setIssuerDirty(true)
    if (field === 'taxRegime') setForm(current => ({ ...current, nfeCrt: '' }))
  }

  async function saveIssuerProfile() {
    if (!supabase) return
    setSaving(true)
    setMessage('')
    try {
      const cnpj = onlyDigits(issuerForm.cnpj)
      const responsibleCpf = onlyDigits(issuerForm.responsibleCpf)
      if (!validCnpj(cnpj)) throw new Error('Informe um CNPJ válido para o emitente.')
      if (responsibleCpf && !validCpf(responsibleCpf)) throw new Error('CPF do responsável inválido.')
      if (!issuerForm.legalName.trim() || !issuerForm.tradeName.trim()) {
        throw new Error('Razão social e nome fantasia são obrigatórios.')
      }
      if (!['mei', 'simples', 'presumido', 'real'].includes(issuerForm.taxRegime)) {
        throw new Error('Selecione o regime tributário confirmado.')
      }
      if (issuerForm.stateCode && !/^[A-Z]{2}$/.test(issuerForm.stateCode.toUpperCase())) {
        throw new Error('UF do cadastro deve conter duas letras.')
      }
      const { error } = await supabase.rpc('update_company', {
        p_legal_name: issuerForm.legalName.trim(),
        p_trade_name: issuerForm.tradeName.trim(),
        p_cnpj: cnpj,
        p_responsible_name: issuerForm.responsibleName.trim(),
        p_responsible_cpf: responsibleCpf,
        p_state_registration: issuerForm.stateRegistration.trim(),
        p_tax_regime: issuerForm.taxRegime,
        p_email: issuerForm.email.trim(),
        p_phone: issuerForm.phone.trim(),
        p_postal_code: onlyDigits(issuerForm.postalCode),
        p_street: issuerForm.street.trim(),
        p_number: issuerForm.number.trim(),
        p_complement: issuerForm.complement.trim(),
        p_neighborhood: issuerForm.neighborhood.trim(),
        p_city: issuerForm.city.trim(),
        p_state_code: issuerForm.stateCode.toUpperCase(),
      })
      if (error) throw new Error(error.message)
      setCompany(current => current ? {
        ...current,
        legal_name: issuerForm.legalName.trim(),
        trade_name: issuerForm.tradeName.trim(),
        cnpj,
        responsible_name: issuerForm.responsibleName.trim() || null,
        responsible_cpf: responsibleCpf || null,
        state_registration: issuerForm.stateRegistration.trim() || null,
        tax_regime: issuerForm.taxRegime,
        email: issuerForm.email.trim() || null,
        phone: issuerForm.phone.trim() || null,
        cep: onlyDigits(issuerForm.postalCode) || null,
        street: issuerForm.street.trim() || null,
        number: issuerForm.number.trim() || null,
        complement: issuerForm.complement.trim() || null,
        neighborhood: issuerForm.neighborhood.trim() || null,
        city: issuerForm.city.trim() || null,
        state_code: issuerForm.stateCode.toUpperCase() || null,
      } : current)
      setForm(current => ({
        ...current,
        uf: issuerForm.stateCode.toUpperCase(),
        municipalityName: issuerForm.city.trim(),
      }))
      setIssuerDirty(false)
      setMessage('Dados cadastrais do emitente salvos. O CRT continua pendente até confirmação no campo próprio.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível salvar o cadastro do emitente.')
    } finally {
      setSaving(false)
    }
  }

  async function checkLocalBridge() {
    setBridgeError('')
    try {
      const healthResponse = await bridgeFetch('/health')
      if (!healthResponse.ok) throw new Error('O aplicativo desktop respondeu com erro no endpoint de saúde.')
      const health = await healthResponse.json() as { port?: number }
      const fiscalResponse = await bridgeFetch('/fiscal/status')
      if (!fiscalResponse.ok) throw new Error('O serviço fiscal do aplicativo desktop não respondeu corretamente.')
      const status = await fiscalResponse.json() as Record<string, unknown>
      setBridgeFiscalStatus({ ...status, port: health.port })
      setBridgeOnline(true)
      setBridgeError('')
    } catch (error) {
      setBridgeOnline(false)
      setBridgeError(error instanceof Error ? error.message : 'Local Bridge indisponível.')
      setBridgeFiscalStatus({ status: 'bridge_offline' })
    }
  }

  async function loadNfceCscStatus() {
    setNfceCscMessage('')
    try {
      const response = await bridgeFetch('/fiscal/nfce/csc/status')
      const result = await response.json() as { configured?: boolean; cscId?: string; error?: string }
      if (!response.ok) throw new Error(result.error || 'Não foi possível consultar o CSC local.')
      setNfceCscConfigured(Boolean(result.configured))
      setNfceCscStatusCscId(result.cscId || '')
    } catch (error) {
      setNfceCscConfigured(false)
      setNfceCscStatusCscId('')
      setNfceCscMessage(error instanceof Error ? error.message : 'Não foi possível consultar o CSC local.')
    }
  }

  async function saveNfceCsc() {
    if (!/^\d+$/.test(nfceCscId.trim()) || nfceCsc.trim().length < 8) {
      setNfceCscMessage('Informe o identificador CSC numérico e o código CSC.')
      return
    }
    try {
      const response = await bridgeFetch('/fiscal/nfce/csc/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cscId: nfceCscId.trim(), csc: nfceCsc }),
      })
      const result = await response.json() as { success?: boolean; cscId?: string; error?: string }
      if (!response.ok || !result.success) throw new Error(result.error || 'Não foi possível salvar o CSC local.')
      setNfceCscConfigured(true)
      setNfceCscStatusCscId(result.cscId || nfceCscId.trim())
      setNfceCsc('')
      setNfceCscMessage('CSC salvo criptografado neste computador e pronto para a emissão NFC-e.')
    } catch (error) {
      setNfceCscMessage(error instanceof Error ? error.message : 'Não foi possível salvar o CSC local.')
    }
  }

  async function clearNfceCsc() {
    try {
      const response = await bridgeFetch('/fiscal/nfce/csc/clear', { method: 'POST' })
      const result = await response.json() as { success?: boolean; error?: string }
      if (!response.ok || !result.success) throw new Error(result.error || 'Não foi possível remover o CSC local.')
      setNfceCscConfigured(false)
      setNfceCscStatusCscId('')
      setNfceCscId('')
      setNfceCsc('')
      setNfceCscMessage('CSC removido deste computador.')
    } catch (error) {
      setNfceCscMessage(error instanceof Error ? error.message : 'Não foi possível remover o CSC local.')
    }
  }

  function productionConfirmationFlag() {
    return nfceEnvironment === 'producao' && nfceProductionConfirmed
  }

  async function testNfceConnection() {
    setNfceConnectionMessage('')
    try {
      if (!company) throw new Error('Configure os dados da empresa antes de testar a NFC-e.')
      if (nfceEnvironment === 'producao' && !nfceProductionConfirmed) {
        throw new Error('Marque a confirmação explícita de produção antes de consultar a SEFAZ em produção.')
      }
      const response = await bridgeFetch('/fiscal/nfce/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          environment: nfceEnvironment,
          productionConfirmed: productionConfirmationFlag(),
          cnpj: company.cnpj,
          uf: company?.state_code || 'MA',
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.error || result.message || 'Não foi possível conectar ao serviço NFC-e da SEFAZ.')
      }
      setNfceConnectionMessage(
        `Serviço NFC-e modelo 65 respondeu em ${nfceEnvironment} (cStat ${result.sefazStatus || result.status}). ` +
        'Isso não comprova credenciamento nem autoriza emissão.',
      )
      return true
    } catch (error) {
      setNfceConnectionMessage(
        error instanceof Error ? error.message : 'Local Bridge fiscal indisponível.',
      )
      return false
    }
  }

  async function setNfceActivation(enabled: boolean) {
    if (!supabase) return
    try {
      const membership = await getCurrentStoreMembership()
      if (membership.role !== 'owner') {
        setMessage('Somente o proprietário pode habilitar ou bloquear a emissão NFC-e.')
        return
      }
    } catch (membershipError) {
      setMessage(membershipError instanceof Error
        ? `Não foi possível verificar a permissão do proprietário: ${membershipError.message}`
        : 'Não foi possível verificar a permissão do proprietário.')
      return
    }
    if (enabled && nfceEnvironment === 'producao') {
      if (!nfceProductionConfirmed) {
        setMessage('Marque a confirmação explícita de produção antes de habilitar a NFC-e em produção.')
        return
      }
      if (!window.confirm(
        'ATENÇÃO: isso habilita a emissão de NFC-e em PRODUÇÃO, com valor fiscal real. ' +
        'Confirme que a loja está credenciada para NFC-e na SEFAZ da UF, que o CSC e o ' +
        'certificado A1 são os da loja e que os perfis tributários foram validados com o contador.',
      )) return
    } else if (enabled && !window.confirm(
      'Habilitar a transmissão de NFC-e somente em homologação? Nenhuma nota será enviada agora.',
    )) return
    if (!enabled && !window.confirm(
      'Bloquear novas emissões de NFC-e? Transmissões pendentes ainda exigem consulta antes de qualquer nova tentativa.',
    )) return

    setSaving(true)
    const { error } = await supabase.rpc('set_nfce_emission_enabled', {
      p_environment: nfceEnvironment,
      p_enabled: enabled,
      p_production_confirmed: productionConfirmationFlag(),
      p_series: Number(nfceSeries) || null,
      p_next_number: Number(nfceNextNumber) || null,
      p_nature_operation: nfceNatureOperation.trim() || null,
    })
    if (error) {
      setMessage(`Não foi possível ${enabled ? 'habilitar' : 'bloquear'} a NFC-e: ${error.message}. Confirme se a migration 202612240009 foi aplicada.`)
    } else {
      setNfceEnabled(enabled)
      setNfceAuthorizationMode(enabled ? nfceEnvironment : 'blocked')
      setMessage(enabled
        ? `Emissão NFC-e habilitada em ${nfceEnvironment}. Nenhuma nota foi transmitida ainda.`
        : 'Novas emissões de NFC-e bloqueadas. Consulte qualquer transmissão pendente antes de tentar novamente.')
    }
    setSaving(false)
  }

  async function emitNfceForSelectedSale() {
    if (!supabase || emittingNfce) return
    const sale = testSales.find(item => item.id === selectedTestSaleId)
    if (!sale || !company) {
      setMessage('Selecione uma venda concluída e configure os dados da empresa.')
      return
    }
    if (!nfceEnabled || nfceAuthorizationMode !== nfceEnvironment) {
      setMessage(`Habilite explicitamente a emissão NFC-e em ${nfceEnvironment} antes de emitir.`)
      return
    }
    if (!hasCertificate) {
      setMessage('Configure o certificado A1 neste computador antes de emitir NFC-e.')
      return
    }
    if (!nfceCscConfigured) {
      setMessage('Salve o CSC da NFC-e neste computador antes de emitir.')
      return
    }
    if (nfceEnvironment === 'producao') {
      if (!nfceProductionConfirmed) {
        setMessage('Marque a confirmação explícita de produção antes de emitir NFC-e em produção.')
        return
      }
      if (!window.confirm(
        `Emitir NFC-e em PRODUÇÃO para a venda ${sale.number} ` +
        `(${Number(sale.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})? ` +
        'A nota terá valor fiscal real e a numeração será consumida.',
      )) return
    }

    setEmittingNfce(true)
    setLastNfceResult(null)
    setMessage('Testando o serviço NFC-e da SEFAZ antes de reservar numeração...')
    let documentId: string | null = null
    let documentResultRecorded = false
    try {
      const membership = await getCurrentStoreMembership()
      if (membership.role !== 'owner') {
        throw new Error('Somente o proprietário pode transmitir NFC-e.')
      }
      const { data: fiscalConfiguration, error: fiscalConfigurationError } = await supabase
        .from('fiscal_configurations')
        .select('nfce_enabled,nfce_environment,nfce_authorization_mode')
        .eq('store_id', membership.store_id)
        .maybeSingle()
      if (fiscalConfigurationError) throw new Error(fiscalConfigurationError.message)
      if (fiscalConfiguration?.nfce_enabled !== true ||
          fiscalConfiguration.nfce_environment !== nfceEnvironment ||
          fiscalConfiguration.nfce_authorization_mode !== nfceEnvironment) {
        throw new Error(`Emissão bloqueada: habilite explicitamente a NFC-e em ${nfceEnvironment}.`)
      }
      // C10 (web): em producao, perfil tributario confirmado e CEST definido
      // sao exigidos ANTES de reservar numeracao (banco e bridge repetem).
      if (nfceEnvironment === 'producao') {
        const profileMissing: string[] = []
        for (const item of sale.sale_items) {
          const missing = getNfeSalesProfileMissingFields(
            salesProfileFor(item.products), form.nfeCrt,
          )
          profileMissing.push(...missing.map(field => `${item.name}: ${field}`))
        }
        if (profileMissing.length) {
          throw new Error(
            'NFC-e de produção bloqueada: perfil tributário não confirmado. ' +
            `Pendências: ${[...new Set(profileMissing)].join(', ')}. ` +
            'Nenhuma numeração foi reservada.',
          )
        }
      }
      // A16: unicidade fiscal por venda entre modelos e ambientes.
      const { data: existingDocuments, error: existingError } = await supabase
        .from('fiscal_documents')
        .select('id,status,document_type,environment')
        .eq('sale_id', sale.id)
        .in('status', ['pending', 'transmitting', 'authorized', 'contingency'])
        .limit(1)
      if (existingError) throw new Error(`Não foi possível verificar duplicidade da venda: ${existingError.message}`)
      if (existingDocuments && existingDocuments.length > 0) {
        throw new Error('Esta venda já possui documento fiscal pendente ou autorizado. Consulte o documento em vez de retransmitir.')
      }

      if (!await testNfceConnection()) {
        throw new Error('O serviço NFC-e da SEFAZ não respondeu; nenhuma numeração foi reservada.')
      }

      const { data: reservationData, error: reservationError } = await supabase.rpc(
        'reserve_nfce_document',
        {
          p_sale_id: sale.id,
          p_environment: nfceEnvironment,
          p_production_confirmed: productionConfirmationFlag(),
        },
      )
      if (reservationError) throw new Error(reservationError.message)
      const reservation = Array.isArray(reservationData) ? reservationData[0] : reservationData
      if (!reservation?.document_id || !reservation.series || !reservation.number) {
        throw new Error('A reserva da numeração NFC-e retornou dados inválidos.')
      }
      const reservedDocumentId = String(reservation.document_id)
      documentId = reservedDocumentId
      setNfceNextNumber(String(Number(reservation.number) + 1))

      const response = await bridgeFetch('/fiscal/nfce/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: reservedDocumentId,
          supabase: await getBridgeSupabaseSession(),
          ...buildNfeRequestPayload(sale, company, {
            environment: nfceEnvironment,
            productionConfirmed: productionConfirmationFlag(),
            crt: form.nfeCrt,
            series: reservation.series,
            number: reservation.number,
            naturezaOperacao: nfceNatureOperation.trim() || 'VENDA AO CONSUMIDOR',
            uf: company?.state_code || 'MA',
          }, {
            document: onlyDigits(nfceConsumerDocument),
            name: nfceConsumerName.trim(),
          }),
        }),
      }, 120000)
      const result = await response.json()
      if (!response.ok || !result.success) {
        const status = result.status === 'denied'
          ? 'denied'
          : result.status === 'rejected'
            ? 'rejected'
          : result.status === 'transmission_error' || result.status === 'not_authorized'
            ? 'transmitting'
            : 'not_transmitted'
        const { error: recordError } = await supabase.rpc('record_nfce_result', {
          p_document_id: documentId,
          p_status: status,
          p_access_key: result.accessKey || null,
          p_xml_signed: result.signedXml || null,
          p_sefaz_status: status === 'transmitting' && ['100', '150'].includes(result.sefazStatus)
            ? null
            : result.sefazStatus || null,
          p_sefaz_message: result.error || result.message || 'Resultado da transmissão não confirmado.',
          p_qr_code: result.qrCode || null,
        })
        if (recordError) {
          throw new Error(`${result.error || 'Falha ao transmitir NFC-e.'} Não foi possível registrar o resultado: ${recordError.message}`)
        }
        documentResultRecorded = true
        await loadFiscalDocuments()
        setMessage(status === 'transmitting'
          ? `${result.error || 'Resposta da SEFAZ não confirmada.'} Não tente novamente com esta numeração até consultar seu estado.`
          : status === 'not_transmitted'
            ? result.missing?.length
              ? `Nenhuma nota transmitida. Pendências: ${result.missing.join(', ')}.`
              : result.error || 'Nenhuma nota foi transmitida.'
            : `NFC-e ${result.status === 'denied' ? 'denegada' : 'rejeitada'} pela SEFAZ (cStat ${result.sefazStatus || '—'}): ${result.error || result.message || ''}`)
        return
      }

      documentResultRecorded = true
      const saved = await persistAuthorizedFiscal(
        reservedDocumentId,
        membership.store_id,
        result as NfceAuthorizedResult,
        'nfce',
      )
      setLastNfceResult({
        accessKey: result.accessKey,
        protocol: result.protocol,
        qrCode: result.qrCode,
        environment: result.environment,
      })
      if (!saved.uploadErrorMessage) downloadNfeDanfe(saved.danfe, result.accessKey)
      await loadFiscalDocuments()
      setMessage(saved.uploadErrorMessage
        ? `NFC-e autorizada pela SEFAZ, mas o upload dos documentos falhou: ${saved.uploadErrorMessage}.`
        : `NFC-e autorizada em ${result.environment}. Protocolo ${result.protocol}; chave ${result.accessKey}. O DANFE NFC-e foi baixado em PDF.`)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível emitir a NFC-e.'
      if (documentId && !documentResultRecorded) {
        const { error: recordError } = await supabase.rpc('record_nfce_result', {
          p_document_id: documentId,
          p_status: 'transmitting',
          p_sefaz_message: message,
        })
        if (recordError) setMessage(`${message} Não foi possível atualizar o documento reservado: ${recordError.message}`)
        else setMessage(`${message} A numeração foi reservada; consulte o estado antes de tentar novamente.`)
      } else {
        setMessage(message)
      }
    } finally {
      setEmittingNfce(false)
    }
  }

  async function consultNfceDocument(document: typeof documents[number]) {
    if (!supabase || emittingNfce || !document.access_key) return
    const environment = document.environment === 'producao' ? 'producao' : 'homologacao'
    if (environment === 'producao' && !window.confirm(
      'Consultar a situação desta NFC-e de produção diretamente na SEFAZ?',
    )) return
    setEmittingNfce(true)
    setMessage('Consultando a situação da NFC-e diretamente na SEFAZ...')
    try {
      const { data: savedDocument, error: documentError } = await supabase.from('fiscal_documents')
        .select('xml_signed,status')
        .eq('id', document.id)
        .single()
      if (documentError) throw new Error(documentError.message)
      if (savedDocument.status !== 'transmitting' || !savedDocument.xml_signed) {
        throw new Error('O documento não está pendente de consulta ou não possui XML assinado.')
      }
      const response = await bridgeFetch('/fiscal/nfce/consult', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: document.id,
          accessKey: document.access_key,
          signedXml: savedDocument.xml_signed,
          environment,
          productionConfirmed: environment === 'producao',
          uf: company?.state_code || 'MA',
          supabase: await getBridgeSupabaseSession(),
        }),
      }, 120000)
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'A consulta à SEFAZ falhou.')
      if (!result.success) {
        const { error: updateError } = await supabase.rpc('record_nfce_result', {
          p_document_id: document.id,
          p_status: result.status === 'denied' ? 'denied' : 'transmitting',
          p_access_key: document.access_key,
          p_xml_signed: savedDocument.xml_signed,
          p_sefaz_status: ['100', '150'].includes(result.sefazStatus)
            ? null
            : result.sefazStatus || null,
          p_sefaz_message: result.message || result.error || 'A SEFAZ ainda não confirmou autorização.',
          p_qr_code: result.qrCode || null,
        })
        if (updateError) throw new Error(updateError.message)
        await loadFiscalDocuments()
        setMessage(`SEFAZ cStat ${result.sefazStatus || 'indisponível'}: ${result.message || 'a situação continua pendente.'}`)
        return
      }
      const membership = await getCurrentStoreMembership()
      if (membership.role !== 'owner') {
        throw new Error('Somente o proprietário pode registrar a autorização consultada.')
      }
      const saved = await persistAuthorizedFiscal(
        document.id,
        membership.store_id,
        result as NfceAuthorizedResult,
        'nfce',
      )
      setLastNfceResult({
        accessKey: result.accessKey,
        protocol: result.protocol,
        qrCode: result.qrCode,
        environment: result.environment,
      })
      if (!saved.uploadErrorMessage) downloadNfeDanfe(saved.danfe, result.accessKey)
      await loadFiscalDocuments()
      setMessage(`Autorização NFC-e confirmada pela SEFAZ. Protocolo ${result.protocol}; DANFE baixado.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível consultar a NFC-e.')
    } finally {
      setEmittingNfce(false)
    }
  }


  useEffect(() => {
    if (!supabase) return
    async function load() {
      const { data: storeId, error: storeError } = await supabase!.rpc('current_store_id')
      if (storeError || !storeId) {
        setMessage(storeError?.message || 'Estabelecimento não encontrado para este usuário.')
        setDocumentsLoaded(true)
        setDocumentsLoadError(storeError?.message || 'Estabelecimento não encontrado para este usuário.')
        setLoading(false)
        return
      }
      const [storeResult, fiscalResult, taxProductsResult] = await Promise.all([
        supabase!.from('stores').select('trade_name,legal_name,cnpj,responsible_name,responsible_cpf,state_registration,tax_regime,email,phone,cep:postal_code,street,number,complement,neighborhood,city,state_code').eq('id', storeId).maybeSingle(),
        supabase!.from('fiscal_configurations').select('*').eq('store_id', storeId).maybeSingle(),
        supabase!.from('products').select('id,name,status,product_nfe_sales_profiles(*)').eq('store_id', storeId),
      ])
      const store = storeResult.data
      const fiscal = fiscalResult.data
      if (taxProductsResult.error) {
        setTaxProfileSummary({ active: 0, incomplete: 0, error: 'Não foi possível consultar os perfis fiscais dos produtos.' })
      } else {
        const activeProducts = ((taxProductsResult.data || []) as NfeFiscalProduct[])
          .filter(product => product.status === 'active')
        const incompleteProducts = activeProducts.filter(product =>
          getNfeSalesProfileMissingFields(salesProfileFor(product), fiscal?.nfe_crt || '').length > 0
        )
        setTaxProfileSummary({
          active: activeProducts.length,
          incomplete: incompleteProducts.length,
          error: '',
        })
      }
      const { data: fiscalDocuments, error: fiscalDocumentsError } = await supabase!
        .from('fiscal_documents')
        .select('id,document_type,number,series,status,environment,created_at,access_key,protocol,sale_id,sefaz_status,sefaz_message,reconciliation_status')
        .order('created_at', { ascending: false })
        .limit(50)
      setDocumentsLoaded(true)
      setDocumentsLoadError(fiscalDocumentsError?.message || '')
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
      setIssuerForm({
        legalName: store?.legal_name || '',
        tradeName: store?.trade_name || '',
        cnpj: store?.cnpj || '',
        responsibleName: store?.responsible_name || '',
        responsibleCpf: store?.responsible_cpf || '',
        stateRegistration: store?.state_registration || '',
        taxRegime: store?.tax_regime || '',
        email: store?.email || '',
        phone: store?.phone || '',
        postalCode: store?.cep || '',
        street: store?.street || '',
        number: store?.number || '',
        complement: store?.complement || '',
        neighborhood: store?.neighborhood || '',
        city: store?.city || '',
        stateCode: store?.state_code || '',
      })
      await loadNfeTestSales()
      setNfeEnabled(Boolean(fiscal?.nfe_enabled))
      setNfeAuthorizationMode(fiscal?.nfe_authorization_mode || 'blocked')
      setNfceEnabled(Boolean(fiscal?.nfce_enabled))
      setNfceAuthorizationMode(fiscal?.nfce_authorization_mode || 'blocked')
      setNfceEnvironment(fiscal?.nfce_environment === 'producao' ? 'producao' : 'homologacao')
      setNfceSeries(String(fiscal?.nfce_series || 1))
      setNfceNextNumber(String(fiscal?.nfce_next_number || 1))
      setNfceNatureOperation(fiscal?.nfce_nature_operation || 'VENDA AO CONSUMIDOR')
      if (dfeStateResult.error || incomingDocumentsResult.error) {
        setMessage('Aplique a migration 016 para habilitar o armazenamento seguro da sincronização DF-e.')
      } else {
        setDfeSyncState(dfeStateResult.data)
        setIncomingDocuments((incomingDocumentsResult.data || []) as typeof incomingDocuments)
      }
      if (fiscal) {
        setForm({
          environment: fiscal.environment || 'homologacao',
          nfeSeries: String(fiscal.nfe_series || 1),
          nfeNextNumber: String(fiscal.nfe_next_number || 1),
          nfeCrt: fiscal.nfe_crt || '',
          nfeNatureOperation: fiscal.nfe_nature_operation || '',
          nfeConsumerFinal: '',
          nfeBuyerPresence: '',
          uf: fiscal.uf || store?.state_code || '',
          municipalityCode: fiscal.ibge_municipality_code || '',
          municipalityName: store?.city || '',
          municipalRegistration: fiscal.municipal_registration || '',
        })
      }
      setDocuments((fiscalDocuments || []) as Array<{id:string;document_type:'nfce'|'nfe';number:number;series:number;status:string;environment:string;created_at:string;access_key:string|null;protocol:string|null}>)
      void checkLocalBridge()
      void loadNfceCscStatus()
      void bridgeFetch('/fiscal/nfe/certificate/status')
        .then(async response => {
          const result = await response.json()
          if (!response.ok) throw new Error(result.error || 'Não foi possível verificar o certificado local.')
          return result
        })
        .then((status: { configured?: boolean; certificate?: NfeLocalCertificateStatus }) => {
          const metadata = status.certificate || null
          const matchesIssuer = metadata?.cnpj === onlyDigits(store?.cnpj || '')
          setCertificateMetadata(metadata)
          setHasCertificate(status.configured === true && metadata?.valid === true &&
            metadata.hasClientAuth === true && matchesIssuer)
        })
        .catch(error => {
          setCertificateMetadata(null)
          setHasCertificate(false)
          const errorMessage = error instanceof Error ? error.message : ''
          setBridgeError(errorMessage && errorMessage !== 'Failed to fetch'
            ? errorMessage
            : 'Não foi possível verificar o certificado. Confirme se o Desktop está aberto e se o chaveiro seguro do sistema está disponível.')
        })
      setLoading(false)
    }
    void load()
  }, [])

  async function saveNfe(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSaving(true)
    setMessage('')
    const missingFields: string[] = []
    if (issuerDirty) missingFields.push('salvar primeiro os dados cadastrais do emitente')
    if (issuerForm.taxRegime === 'mei') {
      missingFields.push('provedor compatível com CRT 4 do MEI, não suportado nesta versão')
    } else if (issuerForm.taxRegime === 'simples' && !['1', '2'].includes(form.nfeCrt)) {
      missingFields.push('CRT 1 ou 2 confirmado pelo contador')
    } else if (['real', 'presumido'].includes(issuerForm.taxRegime) && form.nfeCrt !== '3') {
      missingFields.push('CRT 3 confirmado pelo contador')
    } else if (!['1', '2', '3'].includes(form.nfeCrt)) {
      missingFields.push('CRT confirmado pelo contador')
    }
    if (form.environment !== 'homologacao') missingFields.push('ambiente de homologação')
    if (form.uf !== 'MA') missingFields.push('UF MA')
    if (!/^\d{7}$/.test(form.municipalityCode)) missingFields.push('código IBGE municipal com 7 dígitos')
    if (!/^\d{1,3}$/.test(form.nfeSeries) || Number(form.nfeSeries) < 1 || Number(form.nfeSeries) > 999) {
      missingFields.push('série entre 1 e 999')
    }
    if (!/^\d+$/.test(form.nfeNextNumber) || Number(form.nfeNextNumber) < 1) {
      missingFields.push('próximo número NF-e')
    }
    if (missingFields.length) {
      setMessage(`Complete estes dados antes de salvar a configuração bloqueada: ${missingFields.join(', ')}.`)
      setSaving(false)
      return
    }

    const { error } = await supabase.rpc('save_nfe_connection_profile', {
      p_crt: form.nfeCrt,
      p_series: Number(form.nfeSeries),
      p_next_number: Number(form.nfeNextNumber),
      p_uf: form.uf,
      p_ibge_municipality_code: form.municipalityCode,
    })
    if (error) {
      setMessage(`Não foi possível salvar a configuração NF-e: ${error.message}`)
      setSaving(false)
      return
    }
    setNfeConnectionStatus('not_tested')
    setNfeEnabled(false)
    setNfeAuthorizationMode('blocked')
    const { error: natureOperationError } = await supabase.rpc('save_nfe_nature_operation', {
      p_nature_operation: form.nfeNatureOperation.trim() || null,
    })
    if (natureOperationError) {
      setMessage(`Configuração básica salva, mas a natureza da operação não foi persistida: ${natureOperationError.message}`)
      setSaving(false)
      return
    }

    setMessage('Dados fiscais salvos. A emissão continua bloqueada até a habilitação explícita em homologação; o A1 não foi enviado.')
    setSaving(false)
  }

  async function setHomologationActivation(enabled: boolean) {
    if (!supabase) return
    try {
      const membership = await getCurrentStoreMembership()
      if (membership.role !== 'owner') {
        setMessage('Somente o proprietário pode habilitar ou bloquear a emissão em homologação.')
        return
      }
    } catch (membershipError) {
      setMessage(membershipError instanceof Error
        ? `Não foi possível verificar a permissão do proprietário: ${membershipError.message}`
        : 'Não foi possível verificar a permissão do proprietário.')
      return
    }
    if (enabled) {
      const blockers = [...getNfeConnectionMissingFields()]
      if (issuerDirty) blockers.push('salvar as alterações cadastrais do emitente')
      if (!form.nfeNatureOperation.trim()) blockers.push('natureza da operação confirmada e salva')
      if (!taxProfileSummary || taxProfileSummary.error || taxProfileSummary.active === 0 ||
          taxProfileSummary.incomplete > 0) {
        blockers.push('revisar e confirmar os perfis fiscais de todos os produtos ativos')
      }
      if (nfeConnectionStatus !== 'status_service_responded') {
        blockers.push('testar e confirmar a disponibilidade do serviço SEFAZ em homologação')
      }
      if (blockers.length) {
        setMessage(`Homologação continua bloqueada: ${[...new Set(blockers)].join('; ')}.`)
        return
      }
      if (!window.confirm(
        'Isso habilitará somente a transmissão de NF-e de teste para homologação. ' +
        'Nenhuma nota será enviada agora. Confirme que os dados fiscais foram revisados ' +
        'e que você está autorizado a habilitar homologação. Produção continuará bloqueada.',
      )) return
    } else if (!window.confirm(
      'Bloquear novas emissões de NF-e em homologação? Transmissões pendentes ainda exigem consulta antes de qualquer nova tentativa.',
    )) {
      return
    }

    setSaving(true)
    setMessage('')
    const { error } = await supabase.rpc('set_nfe_homologation_enabled', {
      p_enabled: enabled,
    })
    if (error) {
      setMessage(`Não foi possível ${enabled ? 'habilitar' : 'bloquear'} homologação: ${error.message}. Confirme se a migration 202612200006 foi aplicada.`)
    } else {
      setNfeEnabled(enabled)
      setNfeAuthorizationMode(enabled ? 'homologacao' : 'blocked')
      setMessage(enabled
        ? 'Homologação habilitada pelo proprietário. Nenhuma NF-e foi transmitida; produção continua bloqueada.'
        : 'Novas emissões em homologação bloqueadas. Consulte qualquer transmissão pendente antes de tentar novamente.')
    }
    setSaving(false)
  }

  if (loading) return <><div className="title-row"><div><h1>Integração Fiscal</h1></div></div><section className="panel placeholder"><Settings size={38}/><p>Carregando configuração...</p></section></>
  const nfeMissingFields = getNfeConnectionMissingFields()
  const selectedSale = testSales.find(sale => sale.id === selectedTestSaleId) || null
  const nfePreparationMissingFields = getNfePreparationMissingFields(selectedSale)
  const nfeSignatureDiagnosticMissingFields = getNfeSignatureDiagnosticMissingFields(selectedSale)
  const crtOptions = issuerForm.taxRegime === 'simples'
    ? [
      { value: '1', label: '1 — Simples Nacional' },
      { value: '2', label: '2 — Simples Nacional, excesso de sublimite' },
    ]
    : ['real', 'presumido'].includes(issuerForm.taxRegime)
      ? [{ value: '3', label: '3 — Regime normal' }]
      : issuerForm.taxRegime === 'mei'
        ? []
        : [
          { value: '1', label: '1 — Simples Nacional' },
          { value: '2', label: '2 — Simples Nacional, excesso de sublimite' },
          { value: '3', label: '3 — Regime normal' },
        ]
  const displayedDocuments = documents
  const hasAuthorizedHomologationNfe = displayedDocuments.some(document =>
    document.environment === 'homologacao' &&
    document.status === 'authorized' &&
    Boolean(document.access_key && document.protocol)
  )
  const productionChecks = [
    {
      label: 'Cadastro e configuração do emitente',
      complete: nfeMissingFields.length === 0,
      detail: nfeMissingFields.length
        ? `Pendências: ${nfeMissingFields.join(', ')}`
        : 'Campos obrigatórios e certificado local verificados.',
    },
    {
      label: 'Perfis tributários dos produtos ativos',
      complete: Boolean(taxProfileSummary && !taxProfileSummary.error &&
        taxProfileSummary.active > 0 && taxProfileSummary.incomplete === 0),
      detail: !taxProfileSummary
        ? 'Consulta ainda não concluída.'
        : taxProfileSummary.error
          ? taxProfileSummary.error
          : taxProfileSummary.active === 0
            ? 'Nenhum produto ativo encontrado; revisão fiscal necessária.'
            : `${taxProfileSummary.incomplete} de ${taxProfileSummary.active} produto(s) com pendências ou sem confirmação fiscal.`,
    },
    {
      label: 'Comunicação com serviço da SEFAZ em homologação',
      complete: nfeConnectionStatus === 'status_service_responded',
      detail: nfeConnectionStatus === 'status_service_responded'
        ? 'O serviço de status respondeu; isso não comprova credenciamento nem autorização.'
        : nfeConnectionStatus === 'connection_failed'
          ? 'Último teste falhou; execute novamente após verificar certificado e rede.'
          : 'Teste de comunicação ainda não executado.',
    },
    {
      label: 'NF-e autorizada oficialmente em homologação',
      complete: hasAuthorizedHomologationNfe,
      detail: documentsLoadError
        ? 'Falha ao consultar documentos fiscais; não é possível determinar o estado.'
        : !documentsLoaded
          ? 'Consulta ainda não concluída.'
          : hasAuthorizedHomologationNfe
        ? 'Há documento autorizado com chave e protocolo registrados.'
        : 'Nenhuma autorização de homologação foi localizada neste estabelecimento.',
    },
    {
      label: 'Credenciamento da empresa para NF-e modelo 55',
      complete: false,
      detail: 'Confirmação externa da SEFAZ-MA ou do contador necessária; não inferida por testes técnicos.',
    },
    {
      label: 'Autorização expressa do responsável para produção',
      complete: false,
      detail: 'Ainda não registrada. A produção permanece bloqueada.',
    },
  ]
  const productionReady = productionChecks.every(check => check.complete)
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><CreditCard size={21}/></span><div>      <h1>Configuração Fiscal</h1><p>NF-e modelo 55 — homologação</p></div></div></div>
      <form className="panel fiscal-panel" onSubmit={saveNfe}>
        <div className="fiscal-company">
          <span>Empresa</span>
          <strong>{company?.trade_name || company?.legal_name || '-'}</strong>
          <small>CNPJ {company?.cnpj || '-'} • IE {company?.state_registration || 'Não informado'} • {company?.tax_regime || '-'}</small>
        </div>
        <section className="nfe-issuer-profile">
          <div className="nfe-profile-editor-heading">
            <div><h2>Cadastro fiscal do emitente</h2><p>Salve os dados confirmados da empresa sem precisar configurar ou enviar o certificado.</p></div>
            {issuerDirty && <span className="pending">Alterações não salvas</span>}
          </div>
          <div className="form-grid fiscal-grid">
            <label>Razão social<input value={issuerForm.legalName} onChange={event => updateIssuerField('legalName', event.target.value)} /></label>
            <label>Nome fantasia<input value={issuerForm.tradeName} onChange={event => updateIssuerField('tradeName', event.target.value)} /></label>
            <label>CNPJ<input value={issuerForm.cnpj} onChange={event => updateIssuerField('cnpj', onlyDigits(event.target.value))} maxLength={14} /></label>
            <label>Inscrição estadual<input value={issuerForm.stateRegistration} onChange={event => updateIssuerField('stateRegistration', event.target.value)} /></label>
            <label>Regime tributário
              <select value={issuerForm.taxRegime} onChange={event => updateIssuerField('taxRegime', event.target.value)}>
                <option value="">Selecione conforme contador</option>
                <option value="mei">MEI</option><option value="simples">Simples Nacional</option>
                <option value="presumido">Lucro Presumido</option><option value="real">Lucro Real</option>
              </select>
            </label>
            <label>CEP<input value={issuerForm.postalCode} onChange={event => updateIssuerField('postalCode', onlyDigits(event.target.value))} maxLength={8} /></label>
            <label>Logradouro<input value={issuerForm.street} onChange={event => updateIssuerField('street', event.target.value)} /></label>
            <label>Número<input value={issuerForm.number} onChange={event => updateIssuerField('number', event.target.value)} /></label>
            <label>Complemento<input value={issuerForm.complement} onChange={event => updateIssuerField('complement', event.target.value)} /></label>
            <label>Bairro<input value={issuerForm.neighborhood} onChange={event => updateIssuerField('neighborhood', event.target.value)} /></label>
            <label>Município<input value={issuerForm.city} onChange={event => updateIssuerField('city', event.target.value)} /></label>
            <label>UF<input value={issuerForm.stateCode} maxLength={2} onChange={event => updateIssuerField('stateCode', event.target.value.toUpperCase())} /></label>
            <label>Responsável fiscal/legal<input value={issuerForm.responsibleName} onChange={event => updateIssuerField('responsibleName', event.target.value)} /></label>
            <label>CPF do responsável<input value={issuerForm.responsibleCpf} onChange={event => updateIssuerField('responsibleCpf', onlyDigits(event.target.value))} maxLength={11} /></label>
            <label>E-mail fiscal<input type="email" value={issuerForm.email} onChange={event => updateIssuerField('email', event.target.value)} /></label>
            <label>Telefone<input value={issuerForm.phone} onChange={event => updateIssuerField('phone', event.target.value)} /></label>
          </div>
          <small>Regime e endereço são salvos no cadastro da loja. Somente o proprietário pode confirmar alterações cadastrais.</small>
          <button type="button" className="secondary-button" disabled={saving || !issuerDirty} onClick={() => void saveIssuerProfile()}>
            {saving ? 'Salvando...' : 'Salvar cadastro do emitente'}
          </button>
        </section>
        <section className="panel production-readiness">
          <div className="production-readiness-heading">
            <div><h2>Ativação de produção</h2><p>{productionReady ? 'Pré-requisitos verificados.' : 'Produção bloqueada até a conclusão de todos os requisitos.'}</p></div>
            <strong className={productionReady ? 'readiness-ready' : 'readiness-blocked'}>{productionReady ? 'PRÉ-REQUISITOS CONCLUÍDOS' : 'BLOQUEADA'}</strong>
          </div>
          <ul>{productionChecks.map(check => <li className={check.complete ? 'complete' : ''} key={check.label}>
            {check.complete ? <CircleCheck size={17}/> : <CircleAlert size={17}/>}
            <div><strong>{check.label}</strong><small>{check.detail}</small></div>
          </li>)}</ul>
          <button type="button" className="secondary-button" onClick={onOpenTaxReview}>Revisar perfis tributários</button>
          <p>Mesmo com os requisitos locais concluídos, produção não será habilitada automaticamente. Credenciamento e autorização do responsável precisam ser confirmados; nenhuma nota real será transmitida por este checklist.</p>
        </section>
        <div className="fiscal-shared-fields">
          <div className="form-grid fiscal-grid">
          <label>Ambiente<select value={form.environment} onChange={e => setForm({...form,environment:e.target.value})}><option value="homologacao">Homologação</option><option value="producao" disabled>Produção (bloqueada)</option></select></label>
          <label>UF<input value={form.uf} maxLength={2} onChange={e => setForm({...form,uf:e.target.value.toUpperCase()})} placeholder="MA" /></label>
          <label>Código IBGE do município<input value={form.municipalityCode} onChange={e => setForm({...form,municipalityCode:onlyDigits(e.target.value)})} placeholder="7 dígitos" maxLength={7} /></label>
          <label>Nome do município<input value={form.municipalityName} onChange={e => setForm({...form,municipalityName:e.target.value})} placeholder="Ex.: Açailândia" /></label>
          <div className="nfe-certificate-config">
            <strong>Certificado digital A1</strong>
            <button type="button" className="secondary-button" disabled={saving || !bridgeOnline || !company} onClick={() => void handleConfigureNfeCertificate()}>
              {saving ? 'Validando...' : hasCertificate ? 'Trocar certificado A1' : 'Selecionar certificado A1'}
            </button>
            {hasCertificate && <button type="button" className="secondary-button" disabled={saving || !bridgeOnline} onClick={() => void handleClearNfeCertificate()}>
              Remover certificado deste computador
            </button>}
            {!bridgeOnline && <small>Abra o SuperMarket Desktop para selecionar o arquivo e informar a senha em uma janela local.</small>}
            {certificateMetadata && <div className="nfe-certificate-metadata">
              <span>{hasCertificate ? 'A1 validado localmente' : 'A1 configurado, mas inválido ou incompatível'}</span>
              <small>Titular: {certificateMetadata.subject || 'Não identificado'}</small>
              <small>CNPJ: {certificateMetadata.cnpj}</small>
              <small>Válido de {certificateMetadata.validFrom ? new Date(certificateMetadata.validFrom).toLocaleDateString('pt-BR') : '—'} até {certificateMetadata.expiresAt ? new Date(certificateMetadata.expiresAt).toLocaleDateString('pt-BR') : '—'}</small>
              <small>Autenticação TLS: {certificateMetadata.hasClientAuth ? 'disponível' : 'ausente'}</small>
              {certificateMetadata.errors?.map(error => <small className="fiscal-warning" key={error}>{error}</small>)}
              {certificateMetadata.warnings?.map(warning => <small className="fiscal-warning" key={warning}>{warning}</small>)}
            </div>}
          </div>
          </div>
          <small className="fiscal-shared-hint">O seletor de arquivo e a senha abrem em janela nativa do Electron; o PFX/P12 e a senha não passam pelo frontend remoto nem pelo Supabase. O A1 é criptografado pelo sistema operacional.</small>
        </div>
        <section className="nfce-csc-section">
          <h2>NFC-e modelo 65 — emissão e conexão SEFAZ</h2>
          <p>
            Emissão síncrona com QR Code, certificado A1 e CSC locais. Produção só é
            liberada com habilitação explícita do proprietário e confirmação nesta tela;
            nada é transmitido sem você clicar em emitir.
          </p>
          <div className="form-grid fiscal-grid">
            <label>Ambiente NFC-e
              <select
                value={nfceEnvironment}
                onChange={event => {
                  setNfceEnvironment(event.target.value as 'homologacao' | 'producao')
                  setNfceProductionConfirmed(false)
                }}
              >
                <option value="homologacao">Homologação (sem valor fiscal)</option>
                <option value="producao">Produção (valor fiscal real)</option>
              </select>
            </label>
            <label>Série NFC-e<input type="number" min="1" max="999" value={nfceSeries} onChange={event => setNfceSeries(event.target.value)} /></label>
            <label>Próximo número NFC-e<input type="number" min="1" value={nfceNextNumber} onChange={event => setNfceNextNumber(event.target.value)} /></label>
            <label>Natureza da operação<input value={nfceNatureOperation} onChange={event => setNfceNatureOperation(event.target.value)} /></label>
            <label>CSC ID
              <input value={nfceCscId} onChange={event => setNfceCscId(event.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="ID informado pela SEFAZ" />
            </label>
            <label>Código CSC
              <input type="password" value={nfceCsc} onChange={event => setNfceCsc(event.target.value)} placeholder="Código secreto" autoComplete="off" />
            </label>
            <label>CPF/CNPJ do consumidor (opcional)<input value={nfceConsumerDocument} onChange={event => setNfceConsumerDocument(onlyDigits(event.target.value))} maxLength={14} /></label>
            <label>Nome do consumidor (opcional)<input value={nfceConsumerName} onChange={event => setNfceConsumerName(event.target.value)} /></label>
            <label className="wide">Venda concluída
              <select value={selectedTestSaleId} onChange={event => setSelectedTestSaleId(event.target.value)}>
                <option value="">Selecione uma venda</option>
                {testSales.map(sale => (
                  <option key={sale.id} value={sale.id}>
                    {sale.number} • {new Date(sale.created_at).toLocaleString('pt-BR')} • {Number(sale.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {nfceEnvironment === 'producao' && (
            <label className="nfce-production-confirmation">
              <input
                type="checkbox"
                checked={nfceProductionConfirmed}
                onChange={event => setNfceProductionConfirmed(event.target.checked)}
              />
              Confirmo a emissão em PRODUÇÃO: loja credenciada para NFC-e na SEFAZ,
              CSC e certificado A1 da loja, e perfis tributários validados com o contador.
            </label>
          )}
          <div className="nfe-connection-actions">
            <button type="button" disabled={!bridgeOnline} onClick={() => void saveNfceCsc()}>Salvar CSC neste computador</button>
            {nfceCscConfigured && <button type="button" className="secondary-button" onClick={() => void clearNfceCsc()}>Remover CSC deste computador</button>}
            <button type="button" className="secondary-button" onClick={() => void loadNfceCscStatus()}>Consultar configuração local</button>
            <button type="button" className="secondary-button" disabled={!bridgeOnline || !hasCertificate} onClick={() => void testNfceConnection()}>
              Testar conexão SEFAZ NFC-e ({nfceEnvironment})
            </button>
            <button
              type="button"
              className={nfceEnabled && nfceAuthorizationMode === nfceEnvironment ? 'secondary-button' : 'auth-submit'}
              disabled={saving}
              onClick={() => void setNfceActivation(!(nfceEnabled && nfceAuthorizationMode === nfceEnvironment))}
            >
              {nfceEnabled && nfceAuthorizationMode === nfceEnvironment
                ? `Bloquear emissão NFC-e em ${nfceEnvironment}`
                : `Habilitar emissão NFC-e em ${nfceEnvironment}`}
            </button>
            <button
              type="button"
              disabled={emittingNfce || !selectedTestSaleId || !nfceEnabled || nfceAuthorizationMode !== nfceEnvironment}
              onClick={() => void emitNfceForSelectedSale()}
            >
              {emittingNfce ? 'Emitindo...' : `Emitir NFC-e da venda em ${nfceEnvironment}`}
            </button>
          </div>
          <small>
            Estado: {nfceEnabled && nfceAuthorizationMode === nfceEnvironment
              ? `habilitada em ${nfceEnvironment}`
              : 'bloqueada'} •
            CSC configurado: {nfceCscConfigured ? `sim (ID ${nfceCscStatusCscId || nfceCscId || 'não informado'})` : 'não'} •
            Certificado A1: {hasCertificate ? 'validado neste computador' : 'não configurado'}.
            O CSC é criptografado pelo sistema operacional e não é enviado ao Supabase.
          </small>
          {nfceConnectionMessage && <p className="fiscal-warning">{nfceConnectionMessage}</p>}
          {nfceCscMessage && <p className="fiscal-warning">{nfceCscMessage}</p>}
          {lastNfceResult && (
            <div className="nfe-required-fields" role="status" aria-live="polite">
              <strong>NFC-e autorizada em {lastNfceResult.environment}</strong>
              <small>Protocolo: <code>{lastNfceResult.protocol}</code></small>
              <small>Chave de acesso: <code>{lastNfceResult.accessKey}</code></small>
              <small>QR Code: <code>{lastNfceResult.qrCode}</code></small>
            </div>
          )}
        </section>
        <section className="nfe-connection">
            <h2>NF-e modelo 55 — conexão com a SEFAZ</h2>
            <p>O teste consulta o serviço de status em homologação. Não transmite nem autoriza uma nota. CSC não é necessário.</p>
            <section className="nfe-homologation-control" aria-labelledby="nfe-homologation-control-title">
              <div>
                <h3 id="nfe-homologation-control-title">Autorização de transmissão em homologação</h3>
                <p>{nfeEnabled && nfeAuthorizationMode === 'homologacao'
                  ? 'Habilitada pelo responsável para testes. Isso não habilita produção.'
                  : 'Bloqueada por padrão. Preencha e valide os requisitos antes de habilitar.'}</p>
              </div>
              <strong className={nfeEnabled && nfeAuthorizationMode === 'homologacao' ? 'readiness-ready' : 'readiness-blocked'}>
                {nfeEnabled && nfeAuthorizationMode === 'homologacao' ? 'HOMOLOGAÇÃO HABILITADA' : 'BLOQUEADA'}
              </strong>
              <button
                type="button"
                className={nfeEnabled && nfeAuthorizationMode === 'homologacao' ? 'secondary-button' : 'auth-submit'}
                disabled={saving}
                onClick={() => void setHomologationActivation(!(nfeEnabled && nfeAuthorizationMode === 'homologacao'))}
              >
                {saving
                  ? 'Salvando...'
                  : nfeEnabled && nfeAuthorizationMode === 'homologacao'
                    ? 'Bloquear homologação'
                    : 'Habilitar somente homologação'}
              </button>
              <small>A ativação exige proprietário, emitente e configuração completos, A1 válido, perfis fiscais confirmados e teste do serviço. O credenciamento continua sendo confirmação externa; produção permanece bloqueada.</small>
            </section>
            <div className="nfe-configuration-status">
              <div>
                <strong>Credenciamento NF-e 55</strong>
                <span>Não verificado pelo aplicativo</span>
                <small>Consulte o credenciamento específico de NF-e 55 com a SEFAZ-MA. Certificado A1 válido e serviço online não comprovam credenciamento.</small>
              </div>
              <div>
                <strong>Conexão do webservice</strong>
                <span>
                  {nfeConnectionStatus === 'status_service_responded'
                    ? `Respondeu em homologação (cStat ${nfeConnectionResult?.status || '—'})`
                    : nfeConnectionStatus === 'connection_failed' ? 'Falhou — veja o diagnóstico' : 'Ainda não testada'}
                </span>
                {nfeConnectionResult && <small>{nfeConnectionResult.message}</small>}
              </div>
            </div>
            <div className="form-grid fiscal-grid">
              <label>CRT NF-e (confirme com o contador)
                <select value={form.nfeCrt} disabled={issuerForm.taxRegime === 'mei'} onChange={e => setForm({...form,nfeCrt:e.target.value})}>
                  <option value="">Selecione</option>
                  {crtOptions.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label>Série NF-e<input type="number" min="1" max="999" value={form.nfeSeries} onChange={e => setForm({...form,nfeSeries:e.target.value})}/></label>
              <label>Próximo número NF-e<input type="number" min="1" value={form.nfeNextNumber} onChange={e => setForm({...form,nfeNextNumber:e.target.value})}/></label>
              <label>Natureza da operação<input value={form.nfeNatureOperation} onChange={e => setForm({...form,nfeNatureOperation:e.target.value})} placeholder="Conforme orientação da contabilidade" /></label>
              <label>Consumidor final
                <select value={form.nfeConsumerFinal} onChange={e => setForm({...form,nfeConsumerFinal:e.target.value})}>
                  <option value="">Selecione</option><option value="0">Não</option><option value="1">Sim</option>
                </select>
              </label>
              <label>Presença do comprador
                <select value={form.nfeBuyerPresence} onChange={e => setForm({...form,nfeBuyerPresence:e.target.value})}>
                  <option value="">Selecione</option>
                  <option value="0">Não se aplica</option><option value="1">Presencial</option>
                  <option value="2">Internet</option><option value="3">Teleatendimento</option>
                  <option value="4">Entrega em domicílio</option><option value="5">Presencial fora do estabelecimento</option>
                  <option value="9">Outros</option>
                </select>
              </label>
            </div>
            {issuerForm.taxRegime === 'mei' && <p className="fiscal-warning">O MEI utiliza CRT 4, não suportado pelo gerador NF-e atual. Não selecione outro CRT para contornar essa limitação.</p>}
            <div className="nfe-required-fields">
              <strong>{nfeMissingFields.length ? 'Pendências da configuração de emissão' : 'Dados básicos preenchidos'}</strong>
              {nfeMissingFields.length > 0 && <ul>{nfeMissingFields.map(field => <li key={field}>{field}</li>)}</ul>}
              <small>Razão social, CNPJ e endereço vêm do cadastro da empresa em Configurações. O certificado precisa ser A1 válido e corresponder ao CNPJ.</small>
            </div>
            <div className="nfe-connection-actions">
              <button type="button" disabled={saving || !bridgeOnline || !hasCertificate} onClick={() => void testNfeConnection()}>Testar comunicação com SEFAZ-MA (homologação; sem emissão)</button>
              <span>Status: {
                nfeConnectionStatus === 'status_service_responded'
                  ? 'respondeu ao teste'
                  : nfeConnectionStatus === 'connection_failed' ? 'falhou' : 'não testado'
              }</span>
            </div>
            {nfeConnectionResult?.diagnostic && <div className="nfe-required-fields" role="status" aria-live="polite">
              <strong>Diagnóstico de conexão — sem emissão</strong>
              <small>Endpoint consultado: <code>{nfeConnectionResult.diagnostic.endpoint}</code></small>
              <ul>
                {nfeConnectionResult.diagnostic.checks.map(check => (
                  <li key={check.name}>
                    {check.name}: {nfeDiagnosticStatusLabels[check.status] || check.status}
                    {check.cStat ? ` (cStat ${check.cStat})` : ''}
                  </li>
                ))}
              </ul>
              {nfeConnectionResult.diagnostic.errorCategory && (
                <small>Tipo de falha: {nfeDiagnosticErrorLabels[nfeConnectionResult.diagnostic.errorCategory] || nfeConnectionResult.diagnostic.errorCategory}</small>
              )}
              <small>Transmissão: não • Numeração reservada: não • Dados fiscais alterados: não • Autorização alterada: não.</small>
            </div>}
            <div className="nfe-bridge-status">
              <div><strong>Bridge desktop:</strong> {bridgeOnline ? `conectado na porta ${String(bridgeFiscalStatus?.port || 'local')}` : 'sem resposta'}</div>
              {bridgeError && <small>{bridgeError}</small>}
              <button type="button" onClick={() => void checkLocalBridge()}>Verificar comunicação</button>
            </div>
            <section className="nfe-test-emission" aria-labelledby="nfe-test-emission-title">
              <h3 id="nfe-test-emission-title">Transmitir uma venda de teste em homologação</h3>
              <p>A transmissão é real para a SEFAZ de homologação. O sistema não envia notas para produção nem reutiliza impostos da compra.</p>
              <div className="form-grid fiscal-grid">
                <label className="wide">Venda concluída
                  <select value={selectedTestSaleId} onChange={e => setSelectedTestSaleId(e.target.value)}>
                    <option value="">Selecione uma venda</option>
                    {testSales.map(sale => (
                      <option key={sale.id} value={sale.id}>
                        {sale.number} • {new Date(sale.created_at).toLocaleString('pt-BR')} • {Number(sale.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={() => void loadNfeTestSales()}>Atualizar vendas</button>
                <label>CPF/CNPJ destinatário<input value={recipient.document} onChange={e => setRecipient({...recipient,document:onlyDigits(e.target.value)})} maxLength={14} /></label>
                <label>Nome/Razão social destinatário<input value={recipient.name} onChange={e => setRecipient({...recipient,name:e.target.value})} /></label>
                <label>Indicador IE
                  <select value={recipient.indicatorIe} onChange={e => setRecipient({...recipient,indicatorIe:e.target.value})}>
                    <option value="">Selecione</option>
                    <option value="1">Contribuinte ICMS</option>
                    <option value="2">Contribuinte isento</option>
                    <option value="9">Não contribuinte</option>
                  </select>
                </label>
                <label>Logradouro destinatário<input value={recipient.street} onChange={e => setRecipient({...recipient,street:e.target.value})} /></label>
                <label>Número<input value={recipient.number} onChange={e => setRecipient({...recipient,number:e.target.value})} /></label>
                <label>Bairro<input value={recipient.neighborhood} onChange={e => setRecipient({...recipient,neighborhood:e.target.value})} /></label>
                <label>Código IBGE município<input value={recipient.municipalityCode} onChange={e => setRecipient({...recipient,municipalityCode:onlyDigits(e.target.value)})} maxLength={7} /></label>
                <label>Município<input value={recipient.city} onChange={e => setRecipient({...recipient,city:e.target.value})} /></label>
                <label>UF<input value={recipient.uf} onChange={e => setRecipient({...recipient,uf:e.target.value.toUpperCase()})} maxLength={2} /></label>
                <label>CEP<input value={recipient.postalCode} onChange={e => setRecipient({...recipient,postalCode:onlyDigits(e.target.value)})} maxLength={8} /></label>
              </div>
              <div className="nfe-required-fields">
                <strong>{nfePreparationMissingFields.length ? 'Pendências — NF-e continua bloqueada' : 'Dados preenchidos'}</strong>
                {nfePreparationMissingFields.length > 0 && <ul>{nfePreparationMissingFields.map(field => <li key={field}>{field}</li>)}</ul>}
              </div>
              <small>Certificado A1: {hasCertificate ? 'salvo criptografado neste computador' : 'não configurado localmente'}.</small>
              <section className="nfe-signature-diagnostic" aria-labelledby="nfe-signature-diagnostic-title">
                <h3 id="nfe-signature-diagnostic-title">Diagnóstico local de XML e assinatura</h3>
                <p>Gera e valida um XML de diagnóstico em homologação, assina com o A1 local e salva o resultado neste computador. Não transmite, não reserva numeração fiscal e não altera a autorização da venda. A validação é offline: não consulta a cadeia ICP-Brasil nem a revogação do certificado e não equivale à autorização da SEFAZ.</p>
                <div className="nfe-required-fields">
                  <strong>{nfeSignatureDiagnosticMissingFields.length ? 'Pendências para o diagnóstico local' : 'Pré-requisitos do diagnóstico preenchidos'}</strong>
                  {nfeSignatureDiagnosticMissingFields.length > 0 && <ul>{nfeSignatureDiagnosticMissingFields.map(field => <li key={field}>{field}</li>)}</ul>}
                </div>
                <button type="button" disabled={runningSignatureDiagnostic || nfeSignatureDiagnosticMissingFields.length > 0} onClick={() => void runNfeSignatureDiagnostic()}>
                  {runningSignatureDiagnostic ? 'Validando e assinando localmente...' : 'Gerar, validar e assinar XML local'}
                </button>
                {signatureDiagnostic && <div className={`nfe-signature-result ${signatureDiagnostic.success ? 'success' : 'failure'}`} role="status" aria-live="polite">
                  <strong>{signatureDiagnostic.success ? 'Diagnóstico local concluído' : 'Diagnóstico local não concluído'}</strong>
                  {signatureDiagnostic.error && <p>{signatureDiagnostic.error}</p>}
                  {signatureDiagnostic.steps && <ol>
                    {signatureDiagnostic.steps.map((step, index) => (
                      <li key={`${step.stage}-${index}`} className={step.status}>
                        <b>{step.stage}</b> — {step.message}
                      </li>
                    ))}
                  </ol>}
                  {signatureDiagnostic.accessKey && <p>Chave verificada: <code>{signatureDiagnostic.accessKey}</code></p>}
                  {signatureDiagnostic.number !== undefined && <p>Número diagnóstico local (não reservado): <code>{signatureDiagnostic.number}</code></p>}
                  {(signatureDiagnostic.sha256 || signatureDiagnostic.localArtifact?.sha256) && <p>SHA-256: <code>{signatureDiagnostic.sha256 || signatureDiagnostic.localArtifact?.sha256}</code></p>}
                  {signatureDiagnostic.localArtifact && <>
                    <p>XML salvo localmente: <code>{signatureDiagnostic.localArtifact.xmlPath}</code></p>
                    <p>Manifesto: <code>{signatureDiagnostic.localArtifact.manifestPath}</code></p>
                  </>}
                  <small>Nenhuma transmissão: sim • Numeração reservada: não • Estado de autorização alterado: não.</small>
                </div>}
              </section>
              <button type="button" disabled={emittingTestNfe || nfePreparationMissingFields.length > 0} onClick={() => void emitTestNfe()}>
                {emittingTestNfe ? 'Preparando...' : 'Preparar e transmitir NF-e 55 em homologação'}
              </button>
            </section>
          </section>
        {message && <div className="auth-message">{message}</div>}
        <button className="auth-submit fiscal-save" disabled={saving}>{saving ? 'Salvando...' : 'Salvar configuração NF-e'}</button>
        <div className="fiscal-documents">
          <h2>Documentos fiscais recentes</h2>
          <button type="button" onClick={() => void loadFiscalDocuments().catch(error => setMessage(error instanceof Error ? error.message : 'Não foi possível atualizar os documentos fiscais.'))}>
            Atualizar documentos
          </button>
          <p><small>Documento autorizado com reconciliação pendente ainda não foi confirmado por consulta direta à SEFAZ/DF-e; a atestação do desktop, sozinha, não é prova de autorização.</small></p>
          {displayedDocuments.length === 0 ? (
            <p>{documentsLoadError ? `Falha ao carregar documentos fiscais: ${documentsLoadError}` : documentsLoaded ? 'Nenhum documento fiscal gerado.' : 'Carregando documentos fiscais...'}</p>
          ) : (
            <table>
              <thead><tr><th>Documento</th><th>Série/Número</th><th>Ambiente</th><th>Status</th><th>Chave / Protocolo</th><th>Reconciliação</th><th>Motivo SEFAZ</th><th>Ação</th></tr></thead>
              <tbody>{displayedDocuments.map(document => (
                <tr key={document.id}>
                  <td>{document.document_type === 'nfe' ? 'NF-e' : 'NFC-e'}</td>
                  <td>{document.series}/{document.number}</td>
                  <td>{document.environment}</td>
                  <td>{document.status}</td>
                  <td><small>{document.access_key || 'sem chave'}{document.protocol ? ` / ${document.protocol}` : ''}</small></td>
                  <td>{document.status === 'authorized'
                    ? (document.reconciliation_status === 'reconciled' ? 'reconciliado' : 'não reconciliado')
                    : '-'}</td>
                  <td><small>{document.sefaz_status ? `cStat ${document.sefaz_status} ` : ''}{document.sefaz_message || ''}</small></td>
                  <td>
                    {document.status === 'transmitting' && document.access_key
                        ? <button type="button" disabled={emittingTestNfe || emittingNfce} onClick={() => void (document.document_type === 'nfce' ? consultNfceDocument(document) : consultNfeDocument(document))}>Consultar SEFAZ</button>
                        : document.status === 'transmitting'
                          ? <small>Pendente sem chave: não retransmita; verifique no portal da SEFAZ e com o suporte antes de liberar a venda.</small>
                        : document.status === 'authorized' && document.access_key
                          ? <button type="button" onClick={() => void downloadStoredNfeDanfe(document)}>Ver DANFE (PDF)</button>
                        : '-'}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </form>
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
          <h2 id="nfe-readiness-title">NF-e modelo 55 — homologação</h2>
          <p>A emissão usa o perfil fiscal separado de venda, o certificado A1 criptografado localmente e a resposta real da SEFAZ. O ambiente de produção permanece bloqueado.</p>
          <strong>Antes de transmitir</strong>
          <ul>
            <li>Cadastre NCM, CFOP, origem e tributos da venda com valores confirmados pela contabilidade.</li>
            <li>Informe os dados fiscais e o endereço do destinatário usados no teste de homologação.</li>
            <li>Uma nota só será registrada como autorizada após a SEFAZ confirmar cStat 100.</li>
          </ul>
          <p className="nfe-next-step">O certificado e sua senha nunca são enviados ao Supabase: ficam criptografados pelo armazenamento seguro do sistema operacional deste computador.</p>
        </section>
    </>
  )
}

export function StockPage() {
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  async function loadStock() {
    if (!supabase) return
    const { data } = await supabase.from('products').select('*,categories!products_category_id_fkey(name)').order('name')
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
    else {
      setLoading(true)
      await loadStock()
    }
  }
  function refreshStock() {
    setLoading(true)
    void loadStock()
  }
  return <><div className="title-row"><div><span className="title-icon"><Warehouse size={21}/></span><div><h1>Estoque</h1><p>Posição atual dos produtos</p></div></div><button className="period" onClick={refreshStock}><Settings size={14}/> Atualizar</button></div><section className="panel report-panel"><table><thead><tr><th>Produto</th><th>Categoria</th><th>Estoque</th><th>Mínimo</th><th>Situação</th><th>Ação</th></tr></thead><tbody>{loading ? <tr><td colSpan={6}>Carregando...</td></tr> : products.map(product => <tr key={product.id}><td>{product.name}</td><td>{product.categories?.name || '-'}</td><td>{Number(product.stock).toLocaleString('pt-BR')}</td><td>{Number(product.minimum_stock).toLocaleString('pt-BR')}</td><td><span className={`status ${Number(product.stock) <= Number(product.minimum_stock) ? 'low' : 'active'}`}>{Number(product.stock) <= Number(product.minimum_stock) ? 'Baixo' : 'Normal'}</span></td><td><button className="table-action" onClick={()=>void adjustStock(product)} title="Ajustar estoque"><Edit3 size={15}/></button></td></tr>)}</tbody></table>{!loading && products.length === 0 && <div className="table-empty">Nenhum produto cadastrado.</div>}</section></>
}

export function ReportsPage() {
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

function Placeholder({ setPage }: { setPage: (page: Page) => void }) {
  const storeItems: { page: Page; title: string; description: string; icon: typeof Settings; action: string }[] = [
    {
      page: 'Integração Fiscal',
      title: 'Empresa e NF-e',
      description: 'Razão social, CNPJ, certificado A1 e emissão em homologação.',
      icon: CreditCard,
      action: 'Abrir',
    },
    {
      page: 'Perfil Tributário',
      title: 'Impostos dos produtos',
      description: 'Revise NCM, CFOP, ICMS, PIS e COFINS dos itens.',
      icon: Receipt,
      action: 'Abrir',
    },
    {
      page: 'Equipamentos',
      title: 'Equipamentos',
      description: 'Impressora térmica, leitor de código de barras e balança.',
      icon: Printer,
      action: 'Abrir',
    },
  ]
  const technicalItems: { page: Page; title: string; description: string; icon: typeof Settings; action: string }[] = [
    {
      page: 'Diagnóstico',
      title: 'Diagnóstico do sistema',
      description: 'Verificações técnicas, certificado e histórico local.',
      icon: ShieldCheck,
      action: 'Abrir',
    },
    {
      page: 'Conexão e Banco de Dados',
      title: 'Conexão e banco',
      description: 'Status da conexão com o Supabase e estrutura de tabelas.',
      icon: Database,
      action: 'Abrir',
    },
    {
      page: 'Implantação',
      title: 'Guia de instalação',
      description: 'Passo a passo inicial para colocar a loja em uso.',
      icon: ClipboardCheck,
      action: 'Abrir',
    },
  ]
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><Settings size={21}/></span><div><h1>Configurações</h1><p>Ajustes da loja e ferramentas técnicas</p></div></div></div>
      <h2 className="settings-section-title">Loja e fiscal</h2>
      <div className="settings-grid">
        {storeItems.map(({ page, title, description, icon: Icon, action }) => (
          <section className="panel settings-card" key={page}>
            <span className="settings-icon"><Icon size={22}/></span>
            <div><h2>{title}</h2><p>{description}</p></div>
            <button onClick={() => setPage(page)}>{action}</button>
          </section>
        ))}
      </div>
      <h2 className="settings-section-title">Suporte técnico</h2>
      <div className="settings-grid">
        {technicalItems.map(({ page, title, description, icon: Icon, action }) => (
          <section className="panel settings-card" key={page}>
            <span className="settings-icon"><Icon size={22}/></span>
            <div><h2>{title}</h2><p>{description}</p></div>
            <button onClick={() => setPage(page)}>{action}</button>
          </section>
        ))}
      </div>
    </>
  )
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([buildProductsCsvTemplate()], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'modelo_produtos.csv'
  link.click()
  URL.revokeObjectURL(url)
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
  const [csvRows, setCsvRows] = useState<ProductCsvRow[]>([])
  const [csvErrors, setCsvErrors] = useState<Array<{ row: number; reason: string }>>([])
  const [existing, setExisting] = useState<Array<{ id: string; barcode: string | null; name: string; salePrice: number }>>([])
  const [filename, setFilename] = useState('')
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState('')
  const [failedRows, setFailedRows] = useState<Array<{row:number;reason:string}>>([])

  useEffect(() => {
    if (!supabase) return
    void supabase.from('products').select('id,barcode,name,sale_price').then(({ data }) => {
      setExisting((data || []).map(product => ({
        id: product.id as string,
        barcode: product.barcode as string | null,
        name: product.name as string,
        salePrice: Number(product.sale_price),
      })))
    })
  }, [])

  const csvPlan = useMemo(
    () => csvRows.length ? planProductCsvImport(csvRows, existing) : null,
    [csvRows, existing],
  )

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
    setResult('')
    setFailedRows([])
    setFilename(file.name)
    try {
      if (/\.csv$/i.test(file.name)) {
        const parsed = parseProductsCsv(await file.text())
        setRows([])
        setCsvRows(parsed.rows)
        setCsvErrors(parsed.errors)
        if (parsed.rows.length === 0 && parsed.errors.length) setError(parsed.errors[0].reason)
      } else {
        setCsvRows([])
        setCsvErrors([])
        const { readSheet } = await import('read-excel-file/browser')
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
    if (!supabase) return
    setImporting(true)
    setError('')
    setResult('')
    setFailedRows([])
    try {
      if (csvPlan) {
        // Prévia confirmada: novos cadastram, existentes atualizam cadastro
        // e fiscal — o preço de venda de quem já existe não se mexe.
        const payload = [
          ...csvPlan.created.map(row => productCsvRowToImportPayload(row, null)),
          ...csvPlan.updated.map(({ row, existing: match }) =>
            productCsvRowToImportPayload(row, match.id)),
        ]
        if (payload.length === 0) return
        const { data, error: importError } = await supabase.rpc('import_products_spreadsheet', {
          p_filename: filename,
          p_rows: payload,
        })
        if (importError) {
          setError(importError.message)
          return
        }
        const summary = data as { created_rows?: number; updated_rows?: number; error_rows?: number; errors?: Array<{ row: number; reason: string }> } | null
        if (!summary || typeof summary.created_rows !== 'number') {
          setError('O servidor retornou um resultado de importação inválido.')
          return
        }
        setFailedRows(summary.errors || [])
        setResult(`${summary.created_rows} produto(s) novo(s), ${summary.updated_rows ?? 0} atualizado(s) sem mexer no preço de venda, ${summary.error_rows ?? 0} com erro. Perfil tributário importado aguarda confirmação do contador.`)
        return
      }
      if (rows.length === 0) return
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
    const all = [...csvErrors, ...failedRows]
    if (all.length === 0) return
    const csv = '\uFEFFlinha;motivo\r\n' + all.map(item => `${item.row};"${item.reason.replaceAll('"','""')}"`).join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type:'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'erros_importacao.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  const canImport = csvPlan
    ? csvPlan.created.length + csvPlan.updated.length > 0
    : rows.length > 0

  return <div className="modal-backdrop" onClick={close}><div className="modal import-modal" onClick={event=>event.stopPropagation()}><button className="modal-close" onClick={close}><X size={18}/></button><div className="modal-icon"><CloudUpload size={34}/></div><h2>Importar Produtos</h2><p>Selecione a planilha CSV de produtos (ou XLSX antigo) com até 10 MB. Nada é gravado antes da sua confirmação.</p><label className="file-picker"><input type="file" accept=".xlsx,.xls,.csv" onChange={event=>void readFile(event.target.files?.[0])}/><strong>{filename || 'Escolher arquivo'}</strong></label>{csvPlan && <div className="import-preview"><strong>Prévia da importação</strong><span>{csvPlan.created.length} produto(s) novo(s) serão cadastrados</span><span>{csvPlan.updated.length} produto(s) existentes serão atualizados — sem mexer no preço de venda</span>{csvPlan.duplicates.length > 0 && <span>{csvPlan.duplicates.length} linha(s) repetida(s) na planilha serão ignoradas</span>}{csvErrors.length > 0 && <span>{csvErrors.length} linha(s) com erro não entram</span>}<small>Perfil tributário importado entra aguardando confirmação do contador.</small></div>}{!csvPlan && rows.length > 0 && <div className="import-preview">{rows.length} registro(s) encontrado(s)</div>}{csvErrors.length > 0 && <div className="import-errors">{csvErrors.slice(0, 5).map(item => <span key={item.row}>Linha {item.row}: {item.reason}</span>)}</div>}<button className="template-download" onClick={downloadTemplate}><Download size={14}/> Baixar modelo CSV</button>{error && <div className="auth-message">{error}</div>}{result && <div className="auth-message import-result">{result}</div>}{(csvErrors.length > 0 || failedRows.length > 0) && <button className="template-download" onClick={exportErrors}><Download size={14}/> Baixar erros</button>}<button className="auth-submit" disabled={importing || !canImport} onClick={()=>void importRows()}>{importing ? 'Importando...' : csvPlan ? 'Confirmar importação' : 'Importar produtos'}</button></div></div>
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

const diagnosticGroupLabels: Record<DiagnosticGroup, string> = {
  technical: 'Testes técnicos',
  homologation: 'Homologação',
  accreditation: 'Credenciamento',
  tax: 'Revisão tributária',
  production: 'Produção',
}

const diagnosticStatusLabels: Record<DiagnosticStatus, string> = {
  passed: 'APROVADO',
  failed: 'REPROVADO',
  warning: 'PENDENTE',
  not_run: 'NÃO EXECUTADO',
  blocked: 'PENDENTE',
}

const diagnosticStatusIcons: Record<DiagnosticStatus, typeof CircleCheck> = {
  passed: CircleCheck,
  failed: CircleX,
  warning: CircleAlert,
  not_run: Clock3,
  blocked: ShieldCheck,
}

function diagnosticCheckLabel(check: DiagnosticCheck) {
  if (check.group === 'accreditation' && check.status === 'blocked') {
    return 'AGUARDANDO CONFIRMAÇÃO EXTERNA'
  }
  return diagnosticStatusLabels[check.status]
}

const initialDiagnosticChecks: DiagnosticCheck[] = [
  { id: 'windows_os', group: 'technical', label: 'Windows da empresa', status: 'not_run', message: 'Execute as verificações para confirmar o ambiente.' },
  { id: 'electron_runtime', group: 'technical', label: 'Electron e Node.js', status: 'not_run', message: 'A versão do runtime ainda não foi verificada.' },
  { id: 'fiscal_dependencies', group: 'technical', label: 'Dependências fiscais', status: 'not_run', message: 'As dependências ainda não foram verificadas.' },
  { id: 'secure_storage', group: 'technical', label: 'Armazenamento seguro local', status: 'not_run', message: 'O armazenamento seguro ainda não foi verificado.' },
  { id: 'supabase_config', group: 'technical', label: 'Configuração Supabase', status: 'not_run', message: 'A configuração Supabase ainda não foi verificada.' },
  { id: 'migration_history', group: 'technical', label: 'Histórico de migrations', status: 'not_run', message: 'O estado completo das migrations ainda não foi verificado.' },
  { id: 'a1_rpc_security', group: 'technical', label: 'Segurança das RPCs A1', status: 'not_run', message: 'As sobrecargas antigas e os grants A1 ainda não foram verificados no catálogo.' },
  { id: 'supabase_session', group: 'technical', label: 'Login e sessão', status: 'not_run', message: 'A sessão ainda não foi verificada.' },
  { id: 'supabase_store', group: 'technical', label: 'Backend e leitura da loja', status: 'not_run', message: 'A disponibilidade do backend e a leitura da loja ainda não foram verificadas.' },
  { id: 'company_profile', group: 'technical', label: 'Cadastro da empresa', status: 'not_run', message: 'Os dados obrigatórios da empresa ainda não foram verificados.' },
  { id: 'supabase_fiscal_configuration', group: 'technical', label: 'Configuração fiscal no banco', status: 'not_run', message: 'A configuração fiscal ainda não foi lida.' },
  { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NF-e', status: 'not_run', message: 'A série e a numeração ainda não foram verificadas.' },
  { id: 'operations_schema', group: 'technical', label: 'Caixa e idempotência de vendas', status: 'not_run', message: 'As estruturas de caixa e idempotência ainda não foram verificadas.' },
  { id: 'homologation_control', group: 'homologation', label: 'Habilitação de homologação', status: 'not_run', message: 'A emissão está bloqueada até a validação explícita dos requisitos.' },
  { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'not_run', message: 'A leitura dos produtos ainda não foi verificada.' },
  { id: 'local_certificate', group: 'technical', label: 'Certificado A1 local', status: 'not_run', message: 'O certificado ainda não foi verificado.' },
  { id: 'certificate_expiry', group: 'technical', label: 'Validade do certificado', status: 'not_run', message: 'A validade ainda não foi verificada.' },
  { id: 'certificate_private_key', group: 'technical', label: 'Assinatura local', status: 'not_run', message: 'A chave privada ainda não foi testada.' },
  { id: 'local_schemas', group: 'technical', label: 'Schemas XML NF-e', status: 'not_run', message: 'Os schemas locais ainda não foram verificados.' },
  { id: 'fiscal_module', group: 'technical', label: 'Módulo fiscal', status: 'not_run', message: 'O módulo fiscal ainda não foi verificado.' },
  { id: 'printer_detection', group: 'technical', label: 'Impressora térmica', status: 'not_run', message: 'A impressora ainda não foi detectada.' },
  { id: 'printer_output_test', group: 'technical', label: 'Impressão térmica de teste', status: 'not_run', message: 'A impressão física ainda não foi testada.' },
  { id: 'sefaz_tls_public', group: 'homologation', label: 'TLS público SEFAZ-MA', status: 'not_run', message: 'A conexão TLS ainda não foi verificada.' },
  { id: 'mtls_soap', group: 'homologation', label: 'mTLS e SOAP', status: 'not_run', message: 'A consulta SOAP com A1 ainda não foi executada.' },
  { id: 'sefaz_status', group: 'homologation', label: 'Serviço de status', status: 'not_run', message: 'O status do serviço ainda não foi consultado.' },
  { id: 'nfe_authorization', group: 'homologation', label: 'Autorização real NF-e 55', status: 'blocked', message: 'Diagnósticos não transmitem NF-e nem comprovam autorização.' },
  { id: 'accreditation', group: 'accreditation', label: 'Credenciamento NF-e 55', status: 'blocked', message: 'Confirme o credenciamento com a SEFAZ-MA ou o contador.' },
  { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'not_run', message: 'A revisão tributária ainda não foi executada.' },
  { id: 'production', group: 'production', label: 'Emissão em produção', status: 'blocked', message: 'Produção permanece bloqueada.' },
]

function diagnosticErrorDetail(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return ''
  return ` (${error.code ? `${error.code}: ` : ''}${error.message || 'erro sem detalhes'})`
}

function diagnosticSchemaError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return 'erro sem detalhes'
  const detail = diagnosticErrorDetail(error)
  if (error.code === 'PGRST205') {
    return `não está visível no cache PostgREST; confirme se tabela/schema existem e se o cache foi atualizado${detail}`
  }
  if (error.code === 'PGRST204') {
    return `colunas esperadas não estão visíveis no cache PostgREST${detail}`
  }
  if (error.code === '42501' || error.code === '401' || error.code === '403') {
    return `acesso negado; confira privilégios, sessão e políticas RLS${detail}`
  }
  if (error.code === 'PGRST202') {
    return `RPC não está visível no cache PostgREST; confira função, schema exposto e privilégios${detail}`
  }
  return `falha de consulta${detail}`
}

async function collectSupabaseDiagnostic(): Promise<{
  checks: DiagnosticCheck[]
  expectedCnpj: string
}> {
  const checks: DiagnosticCheck[] = []
  if (!supabase) {
    return {
      expectedCnpj: '',
      checks: [
        { id: 'supabase_config', group: 'technical', label: 'Configuração Supabase', status: 'failed', message: 'Supabase não está configurado neste build.' },
        { id: 'migration_history', group: 'technical', label: 'Histórico de migrations', status: 'blocked', message: 'O aplicativo não tem acesso seguro ao catálogo nem a um histórico central confiável de migrations.' },
        { id: 'a1_rpc_security', group: 'technical', label: 'Segurança das RPCs A1', status: 'blocked', message: 'A verificação remota das RPCs exige acesso autenticado ao catálogo PostgreSQL.' },
        { id: 'supabase_session', group: 'technical', label: 'Login e sessão', status: 'blocked', message: 'Configure o Supabase e entre no sistema para verificar a sessão.' },
        { id: 'supabase_store', group: 'technical', label: 'Backend e leitura da loja', status: 'blocked', message: 'A leitura do backend depende de uma sessão autenticada.' },
        { id: 'company_profile', group: 'technical', label: 'Cadastro da empresa', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
        { id: 'supabase_fiscal_configuration', group: 'technical', label: 'Configuração fiscal no banco', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
        { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NF-e', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
        { id: 'operations_schema', group: 'technical', label: 'Caixa e idempotência de vendas', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
        { id: 'homologation_control', group: 'homologation', label: 'Habilitação de homologação', status: 'blocked', message: 'A emissão está bloqueada por padrão.' },
        { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'blocked', message: 'A leitura dos produtos depende de uma sessão autenticada.' },
        { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'blocked', message: 'A revisão requer acesso autenticado aos produtos e à configuração fiscal.' },
      ],
    }
  }

  checks.push({
    id: 'supabase_config',
    group: 'technical',
    label: 'Configuração Supabase',
    status: 'passed',
    message: 'URL e chave pública do Supabase estão configuradas no aplicativo.',
  })
  checks.push({
    id: 'migration_history',
    group: 'technical',
    label: 'Histórico de migrations',
    status: 'blocked',
    message: 'O app não enumera migrations pelo catálogo PostgreSQL. Estruturas visíveis não comprovam a lista completa nem a ordem de aplicação; um responsável deve conferir o estado remoto.',
  })
  checks.push({
    id: 'a1_rpc_security',
    group: 'technical',
    label: 'Segurança das RPCs A1',
    status: 'blocked',
    message: 'O app não usa nem envia senha A1 ao Supabase. A ausência das sobrecargas antigas, dos grants antigos e de funções de armazenamento remota só pode ser confirmada pelo catálogo PostgreSQL autorizado.',
  })

  let session: Session | null = null
  try {
    const result = await supabase.auth.getSession()
    session = result.data.session
    checks.push({
      id: 'supabase_session',
      group: 'technical',
      label: 'Login e sessão',
      status: result.error ? 'failed' : session ? 'passed' : 'blocked',
      message: result.error
        ? `Não foi possível consultar a sessão autenticada.${diagnosticErrorDetail(result.error)}`
        : session
          ? 'Sessão autenticada disponível.'
          : 'Entre no sistema para executar as verificações do banco.',
    })
  } catch {
    checks.push({
      id: 'supabase_session',
      group: 'technical',
      label: 'Login e sessão',
      status: 'failed',
      message: 'Não foi possível consultar a sessão autenticada.',
    })
  }

  if (!session) {
    checks.push(
      { id: 'supabase_store', group: 'technical', label: 'Backend e leitura da loja', status: 'blocked', message: 'A leitura do backend depende de uma sessão autenticada.' },
      { id: 'company_profile', group: 'technical', label: 'Cadastro da empresa', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
      { id: 'supabase_fiscal_configuration', group: 'technical', label: 'Configuração fiscal no banco', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
      { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NF-e', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
      { id: 'operations_schema', group: 'technical', label: 'Caixa e idempotência de vendas', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
      { id: 'homologation_control', group: 'homologation', label: 'Habilitação de homologação', status: 'blocked', message: 'A emissão está bloqueada por padrão.' },
      { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'blocked', message: 'A leitura dos produtos depende de uma sessão autenticada.' },
      { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'blocked', message: 'A revisão requer acesso autenticado aos produtos e à configuração fiscal.' },
    )
    return { checks, expectedCnpj: '' }
  }

  try {
    const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
    if (storeError || !storeId) {
      checks.push(
        { id: 'supabase_store', group: 'technical', label: 'Backend e leitura da loja', status: 'failed', message: 'Não foi possível localizar uma loja acessível para esta conta.' },
        { id: 'company_profile', group: 'technical', label: 'Cadastro da empresa', status: 'failed', message: 'Não foi possível localizar o cadastro da loja autenticada.' },
        { id: 'supabase_fiscal_configuration', group: 'technical', label: 'Configuração fiscal no banco', status: 'blocked', message: 'A configuração fiscal depende de uma loja acessível.' },
        { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NF-e', status: 'blocked', message: 'A configuração fiscal depende de uma loja acessível.' },
        { id: 'operations_schema', group: 'technical', label: 'Caixa e idempotência de vendas', status: 'blocked', message: 'A verificação depende de uma loja acessível.' },
        { id: 'homologation_control', group: 'homologation', label: 'Habilitação de homologação', status: 'blocked', message: 'A emissão permanece bloqueada.' },
        { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'blocked', message: 'A leitura dos produtos depende de uma loja acessível.' },
        { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'blocked', message: 'A revisão requer uma loja e configuração fiscal acessíveis.' },
      )
      return { checks, expectedCnpj: '' }
    }

    const [
      storeResult,
      fiscalResult,
      productResult,
      cashRegisterSessionsResult,
      cashRegisterMovementsResult,
      saleIdempotencyResult,
    ] = await Promise.all([
      supabase.from('stores')
        .select('legal_name,cnpj,state_registration,postal_code,street,number,neighborhood,city,state_code')
        .eq('id', storeId)
        .maybeSingle(),
      supabase.from('fiscal_configurations')
        .select('environment,nfe_enabled,nfe_authorization_mode,nfe_crt,nfe_series,nfe_next_number,uf,ibge_municipality_code,nfe_nature_operation,nfe_homologation_enabled_at,nfe_homologation_enabled_by')
        .eq('store_id', storeId)
        .maybeSingle(),
      supabase.from('products')
        .select('id,status,product_nfe_sales_profiles(*)')
        .eq('store_id', storeId)
        .eq('status', 'active'),
      supabase.from('cash_register_sessions').select('*').limit(0),
      supabase.from('cash_register_movements').select('*').limit(0),
      supabase.from('sale_idempotency_requests').select('*').limit(0),
    ])
    const operationSchemaResults = [
      ['cash_register_sessions', cashRegisterSessionsResult],
      ['cash_register_movements', cashRegisterMovementsResult],
      ['sale_idempotency_requests', saleIdempotencyResult],
    ] as const
    checks.push({
      id: 'supabase_store',
      group: 'technical',
      label: 'Backend e leitura da loja',
      status: storeResult.error || !storeResult.data ? 'failed' : 'passed',
      message: storeResult.error || !storeResult.data
        ? `A conexão respondeu, mas a leitura dos dados da loja falhou: ${diagnosticSchemaError(storeResult.error)}.`
        : 'A loja autenticada foi lida do banco sem alterações.',
    })
    const companyFields = storeResult.data
      ? ['legal_name', 'state_registration', 'street', 'number', 'neighborhood', 'city']
        .filter(field => !String(storeResult.data?.[field as keyof typeof storeResult.data] || '').trim())
      : ['dados cadastrais']
    if (storeResult.data && !validCnpj(onlyDigits(String(storeResult.data.cnpj || '')))) companyFields.push('CNPJ válido')
    if (storeResult.data && onlyDigits(String(storeResult.data.postal_code || '')).length !== 8) companyFields.push('CEP válido')
    if (storeResult.data && String(storeResult.data.state_code || '').toUpperCase() !== 'MA') companyFields.push('UF MA')
    checks.push({
      id: 'company_profile',
      group: 'technical',
      label: 'Cadastro da empresa',
      status: storeResult.error ? 'failed' : companyFields.length ? 'blocked' : 'passed',
      message: storeResult.error
        ? `Não foi possível verificar os dados cadastrais obrigatórios: ${diagnosticSchemaError(storeResult.error)}.`
        : companyFields.length
          ? `Dados pendentes: ${companyFields.join(', ')}.`
          : 'Dados cadastrais e endereço do emitente encontrados.',
    })
    const fiscal = fiscalResult.data
    const fiscalProfileComplete = Boolean(
      fiscal?.environment === 'homologacao' &&
      ['1', '2', '3'].includes(String(fiscal.nfe_crt || '')) &&
      Number(fiscal.nfe_series) >= 1 && Number(fiscal.nfe_series) <= 999 &&
      Number(fiscal.nfe_next_number) >= 1 &&
      fiscal.uf === 'MA' &&
      /^\d{7}$/.test(String(fiscal.ibge_municipality_code || '')) &&
      String(fiscal.nfe_nature_operation || '').trim(),
    )
    checks.push({
      id: 'supabase_fiscal_configuration',
      group: 'technical',
      label: 'Configuração fiscal no banco',
      status: fiscalResult.error ? 'failed' : fiscalProfileComplete ? 'passed' : 'blocked',
      message: fiscalResult.error
        ? `Não foi possível ler toda a configuração fiscal: ${diagnosticSchemaError(fiscalResult.error)}.`
        : fiscalProfileComplete
          ? 'Dados do emitente, natureza da operação, CRT e configuração de homologação encontrados.'
          : 'Confirme os dados fiscais e a natureza da operação com o responsável fiscal.',
    })
    const validSeries = Number.isInteger(Number(fiscal?.nfe_series)) &&
      Number(fiscal?.nfe_series) >= 1 && Number(fiscal?.nfe_series) <= 999
    const validNextNumber = Number.isInteger(Number(fiscal?.nfe_next_number)) &&
      Number(fiscal?.nfe_next_number) >= 1
    checks.push({
      id: 'nfe_numbering',
      group: 'technical',
      label: 'Série e numeração NF-e',
      status: fiscalResult.error ? 'failed' : validSeries && validNextNumber ? 'passed' : 'blocked',
      message: fiscalResult.error
        ? `A série e a numeração não puderam ser lidas do banco: ${diagnosticSchemaError(fiscalResult.error)}.`
        : validSeries && validNextNumber
          ? 'Série e próxima numeração fiscal foram encontradas.'
          : 'Série deve estar entre 1 e 999 e a próxima numeração deve ser positiva.',
    })
    const operationSchemaErrors = operationSchemaResults.filter(([, result]) => result.error)
    checks.push({
      id: 'operations_schema',
      group: 'technical',
      label: 'Caixa e idempotência de vendas',
      status: operationSchemaErrors.length ? 'failed' : 'passed',
      message: operationSchemaErrors.length
        ? `Falhas em tabelas consultadas: ${operationSchemaErrors.map(([table, result]) => `${table}: ${diagnosticSchemaError(result.error)}`).join('; ')}.`
        : 'Tabelas de sessão de caixa, movimentações e idempotência disponíveis; consulta somente leitura sem linhas.',
    })
    const unsafeFiscalConfiguration = fiscal?.environment === 'producao' ||
      fiscal?.nfe_authorization_mode === 'producao' ||
      (fiscal?.nfe_enabled === true && fiscal?.nfe_authorization_mode !== 'homologacao')
    const homologationStatus: DiagnosticStatus = fiscalResult.error
      ? 'failed'
      : unsafeFiscalConfiguration
        ? 'failed'
        : fiscal?.environment === 'homologacao' &&
            fiscal?.nfe_enabled === true &&
            fiscal?.nfe_authorization_mode === 'homologacao'
          ? 'passed'
          : 'blocked'
    checks.push({
      id: 'homologation_control',
      group: 'homologation',
      label: 'Habilitação de homologação',
      status: homologationStatus,
      message: fiscalResult.error
        ? 'Não foi possível verificar o estado de habilitação.'
        : homologationStatus === 'failed'
          ? 'Configuração insegura ou divergente detectada; emissão bloqueada. Revise o ambiente e o modo de autorização.'
          : homologationStatus === 'passed'
            ? 'Homologação habilitada explicitamente. Produção continua bloqueada.'
            : 'Bloqueada por padrão; habilite somente após conferir os requisitos na tela fiscal.',
    })

    const products = productResult.data as Array<{
      status: string
      product_nfe_sales_profiles?: NfeSalesProfile | NfeSalesProfile[] | null
    }> | null
    checks.push({
      id: 'supabase_products',
      group: 'technical',
      label: 'Produtos ativos',
      status: productResult.error ? 'failed' : products?.length ? 'passed' : 'warning',
      message: productResult.error
        ? `Não foi possível ler os produtos ativos: ${diagnosticSchemaError(productResult.error)}.`
        : `${products?.length || 0} produto(s) ativo(s) lido(s) em modo somente leitura.`,
      value: productResult.error ? undefined : `${products?.length || 0} produto(s)`,
    })

    if (storeResult.error || !storeResult.data || productResult.error || !products?.length ||
        fiscalResult.error || !fiscalResult.data?.nfe_crt) {
      checks.push({
        id: 'tax_review',
        group: 'tax',
        label: 'Perfis fiscais dos produtos',
        status: storeResult.error || productResult.error || fiscalResult.error ? 'failed' : 'blocked',
        message: storeResult.error || productResult.error || fiscalResult.error
          ? `Não foi possível carregar loja, produtos ou configuração fiscal: ${diagnosticSchemaError(storeResult.error || productResult.error || fiscalResult.error)}.`
          : !products?.length
            ? 'Não há produtos ativos para revisar.'
            : 'O CRT do emitente não está confirmado na configuração fiscal.',
      })
    } else {
      const crt = String(fiscalResult.data.nfe_crt)
      const readyCount = products.filter(product =>
        getNfeSalesProfileMissingFields(
          salesProfileFor({ product_nfe_sales_profiles: product.product_nfe_sales_profiles || null }),
          crt,
        ).length === 0
      ).length
      checks.push({
        id: 'tax_review',
        group: 'tax',
        label: 'Perfis fiscais dos produtos',
        status: readyCount === products.length ? 'passed' : 'warning',
        message: readyCount === products.length
          ? 'Todos os produtos ativos têm perfil fiscal completo e confirmação registrada.'
          : `${products.length - readyCount} de ${products.length} produto(s) ativo(s) ainda precisam de revisão ou confirmação fiscal.`,
        value: `${readyCount}/${products.length} pronto(s)`,
      })
    }

    return {
      checks,
      expectedCnpj: storeResult.data?.cnpj ? onlyDigits(String(storeResult.data.cnpj)) : '',
    }
  } catch {
    checks.push(
      { id: 'supabase_store', group: 'technical', label: 'Backend e leitura da loja', status: 'failed', message: 'A leitura da loja no backend falhou.' },
      { id: 'company_profile', group: 'technical', label: 'Cadastro da empresa', status: 'failed', message: 'A leitura do cadastro da empresa falhou.' },
      { id: 'supabase_fiscal_configuration', group: 'technical', label: 'Configuração fiscal no banco', status: 'failed', message: 'A leitura da configuração fiscal falhou.' },
      { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NF-e', status: 'failed', message: 'A leitura da série e da numeração falhou.' },
      { id: 'operations_schema', group: 'technical', label: 'Caixa e idempotência de vendas', status: 'failed', message: 'Não foi possível verificar as tabelas de caixa e idempotência.' },
      { id: 'homologation_control', group: 'homologation', label: 'Habilitação de homologação', status: 'blocked', message: 'A emissão permanece bloqueada.' },
      { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'failed', message: 'A leitura dos produtos ativos falhou.' },
      { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'blocked', message: 'A revisão tributária depende da leitura autenticada do banco.' },
    )
    return { checks, expectedCnpj: '' }
  }
}

const supabaseConnectionCheckIds = [
  'supabase_config',
  'migration_history',
  'a1_rpc_security',
  'supabase_session',
  'supabase_store',
  'company_profile',
  'supabase_fiscal_configuration',
  'nfe_numbering',
  'operations_schema',
  'supabase_products',
  'tax_review',
  'homologation_control',
]

function SupabaseConnectionPage({ onOpenDiagnostics, onOpenFiscal }: {
  onOpenDiagnostics: () => void
  onOpenFiscal: () => void
}) {
  const [checks, setChecks] = useState(() => initialDiagnosticChecks.filter(check =>
    supabaseConnectionCheckIds.includes(check.id)
  ))
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [checkedAt, setCheckedAt] = useState('')

  async function checkConnection() {
    setChecking(true)
    setError('')
    try {
      const result = await collectSupabaseDiagnostic()
      const relevantChecks = result.checks.filter(check =>
        supabaseConnectionCheckIds.includes(check.id)
      )
      setChecks(relevantChecks)
      setCheckedAt(new Date().toLocaleString('pt-BR'))
    } catch (checkError) {
      setError(checkError instanceof Error
        ? `Falha ao testar o Supabase: ${checkError.message}`
        : 'Falha inesperada ao testar o Supabase.')
    } finally {
      setChecking(false)
    }
  }

  const connectionChecks = checks.filter(check => ['supabase_store', 'supabase_session'].includes(check.id))
  const structuralChecks = checks.filter(check => [
    'migration_history',
    'company_profile',
    'supabase_fiscal_configuration',
    'nfe_numbering',
    'operations_schema',
    'supabase_products',
  ].includes(check.id))
  const connectionStatus: DiagnosticStatus = checks.some(check =>
    check.id === 'supabase_config' && check.status === 'failed'
  ) || connectionChecks.some(check => check.status === 'failed')
    ? 'failed'
    : connectionChecks.length === 2 && connectionChecks.every(check => check.status === 'passed')
      ? 'passed'
      : connectionChecks.some(check => check.status === 'not_run')
        ? 'not_run'
        : 'blocked'
  const structureStatus: DiagnosticStatus = structuralChecks.some(check => check.status === 'failed')
    ? 'failed'
    : structuralChecks.length === 6 && structuralChecks.every(check => check.status === 'passed')
      ? 'passed'
      : structuralChecks.length > 0 && structuralChecks.every(check => check.status === 'not_run')
        ? 'not_run'
        : 'blocked'

  return (
    <div className="supabase-connection-page">
      <div className="title-row">
        <div>
          <span className="title-icon"><Database size={21}/></span>
          <div><h1>Conexão e Banco de Dados</h1><p>Teste somente leitura do Supabase usado pelo Zenira Desktop</p></div>
        </div>
        <button type="button" className="auth-submit diagnostic-run" onClick={() => void checkConnection()} disabled={checking}>
          <RefreshCw size={15}/>{checking ? 'Testando conexão...' : 'Testar conexão e estruturas'}
        </button>
      </div>

      <section className="panel supabase-connection-summary">
        <div>
          <strong>Conexão</strong>
          <span className={`diagnostic-status diagnostic-status--${connectionStatus}`}>
            {connectionStatus === 'passed' ? 'CONECTADO' : diagnosticStatusLabels[connectionStatus]}
          </span>
        </div>
        <div>
          <strong>Estruturas verificadas</strong>
          <span className={`diagnostic-status diagnostic-status--${structureStatus}`}>
            {diagnosticStatusLabels[structureStatus]}
          </span>
        </div>
        <div><strong>Última verificação</strong><span>{checkedAt || 'Ainda não executada'}</span></div>
      </section>

      {error && <div className="diagnostic-error" role="alert">{error}</div>}
      <section className="panel supabase-connection-checks">
        <div className="diagnostic-group-heading">
          <h2>Autenticação, permissões e estruturas usadas pelo aplicativo</h2>
          <span className="diagnostic-muted">Nenhuma escrita ou alteração de dados</span>
        </div>
        {checks.map(check => {
          const Icon = diagnosticStatusIcons[check.status]
          return (
            <div className="diagnostic-check" key={check.id}>
              <Icon size={18} className={`diagnostic-status-icon diagnostic-status-icon--${check.status}`}/>
              <div className="diagnostic-check-copy">
                <div className="diagnostic-check-title"><strong>{check.label}</strong>{check.value && <span>{check.value}</span>}</div>
                <p>{check.message}</p>
              </div>
              <span className={`diagnostic-status diagnostic-status--${check.status}`}>{diagnosticStatusLabels[check.status]}</span>
            </div>
          )
        })}
      </section>

      <p className="diagnostic-external-note">
        O app verifica as tabelas, colunas e permissões que consegue utilizar com a sessão atual.
        Ele não consegue enumerar com segurança todas as migrations aplicadas: scripts executados
        manualmente no SQL Editor podem não ter registro central. Esta tela não aplica migrations,
        não inspeciona o catálogo PostgreSQL nem verifica todas as RPCs, não mostra URL/chaves e
        não usa credenciais administrativas.
      </p>
      <div className="supabase-connection-actions">
        <button type="button" className="secondary-button" onClick={onOpenDiagnostics}>Abrir Central de Validação</button>
        <button type="button" className="secondary-button" onClick={onOpenFiscal}>Abrir configuração fiscal</button>
      </div>
    </div>
  )
}

function DiagnosticCenter({
  onOpenTaxReview,
  onOpenFiscal,
}: {
  onOpenTaxReview: () => void
  onOpenFiscal: () => void
}) {
  const [report, setReport] = useState<DiagnosticReport | null>(null)
  const [history, setHistory] = useState<DiagnosticReport[]>([])
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [running, setRunning] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [error, setError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [printerTest, setPrinterTest] = useState<DiagnosticCheck | null>(null)

  async function loadHistory() {
    try {
      const response = await bridgeFetch('/diagnostics/history')
      const result = await response.json() as { reports?: DiagnosticReport[]; error?: string }
      if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o histórico local.')
      const reports = Array.isArray(result.reports) ? result.reports : []
      setHistory(reports)
      setReport(current => current || reports[0] || null)
    } catch (loadError) {
      setHistoryError(loadError instanceof Error ? loadError.message : 'Histórico local indisponível.')
    } finally {
      setLoadingHistory(false)
    }
  }

  useEffect(() => { void loadHistory() }, [])

  async function runDiagnostics(additionalChecks: DiagnosticCheck[] = []) {
    setRunning(true)
    setError('')
    try {
      const context = await collectSupabaseDiagnostic()
      const response = await bridgeFetch('/diagnostics/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedCnpj: context.expectedCnpj,
          contextChecks: [...context.checks, ...additionalChecks],
        }),
      })
      const result = await response.json() as {
        success?: boolean
        report?: DiagnosticReport
        reports?: DiagnosticReport[]
        error?: string
      }
      if (!response.ok || !result.success || !result.report) {
        throw new Error(result.error || 'O diagnóstico não foi concluído.')
      }
      setReport(result.report)
      setHistory(Array.isArray(result.reports) ? result.reports : [result.report])
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : 'Não foi possível concluir o diagnóstico.')
    } finally {
      setRunning(false)
    }
  }

  async function runPrinterTest() {
    if (!window.confirm('O sistema enviará uma linha de teste para a impressora selecionada. Continuar?')) return
    setPrinting(true)
    setPrinterTest(null)
    let check: DiagnosticCheck
    try {
      const response = await bridgeFetch('/printer/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const result = await response.json() as { success?: boolean; printer?: string; error?: string }
      if (!response.ok || !result.success) throw new Error(result.error || 'Impressão de teste não concluída.')
      const physicallyPrinted = window.confirm('O aplicativo enviou o teste à fila. Você viu a linha de teste sair na impressora?')
      check = {
        id: 'printer_output_test',
        group: 'technical',
        label: 'Impressão térmica de teste',
        status: physicallyPrinted ? 'passed' : 'warning',
        message: physicallyPrinted
          ? 'Fila aceita e saída física confirmada pelo operador.'
          : 'Fila aceita, mas a saída física não foi confirmada.',
        value: physicallyPrinted ? 'Confirmado pelo operador' : 'Aguardando confirmação',
      }
    } catch {
      check = {
        id: 'printer_output_test',
        group: 'technical',
        label: 'Impressão térmica de teste',
        status: 'failed',
        message: 'Não foi possível enviar o teste à impressora. Verifique a fila, conexão e configuração local.',
      }
    } finally {
      setPrinting(false)
    }
    setPrinterTest(check)
    await runDiagnostics([check])
  }

  function downloadReport() {
    if (!report) return
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `zenira-diagnostico-${report.completedAt.slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const displayedChecks = report?.checks || initialDiagnosticChecks
  const reportTime = report
    ? new Date(report.completedAt).toLocaleString('pt-BR')
    : 'Nenhum diagnóstico concluído'

  return (
    <div className="diagnostic-page">
      <div className="title-row">
        <div>
          <span className="title-icon"><ShieldCheck size={21}/></span>
          <div><h1>Central de Validação</h1><p>Diagnóstico local guiado • sem transmitir NF-e</p></div>
        </div>
        <div className="diagnostic-actions">
          {report && <button className="secondary-button" onClick={downloadReport}><Download size={15}/> Baixar relatório</button>}
          <button className="auth-submit diagnostic-run" onClick={() => void runDiagnostics()} disabled={running}>
            {running ? <><RefreshCw size={15} className="diagnostic-spin"/> Verificando...</> : <><RefreshCw size={15}/> Executar verificações</>}
          </button>
        </div>
      </div>

      <section className="panel diagnostic-summary">
        <div><strong>Última execução</strong><span>{reportTime}</span></div>
        <div><strong>Ambiente</strong><span>Homologação somente</span></div>
        <div><strong>Emissão / produção</strong><span>Esta execução não transmite NF-e • Produção bloqueada</span></div>
      </section>

      {error && <div className="diagnostic-error" role="alert">{error}</div>}
      {historyError && <div className="diagnostic-error" role="alert">{historyError}</div>}
      {loadingHistory && <p className="diagnostic-muted">Carregando histórico local...</p>}

      <div className="diagnostic-groups">
        {(Object.keys(diagnosticGroupLabels) as DiagnosticGroup[]).map(group => {
          const checks = displayedChecks.filter(check => check.group === group)
          return (
            <section className={`panel diagnostic-group diagnostic-group--${group}`} key={group}>
              <div className="diagnostic-group-heading">
                <h2>{diagnosticGroupLabels[group]}</h2>
                {group === 'tax' && <button className="secondary-button" onClick={onOpenTaxReview}>Revisar produtos</button>}
                {group === 'technical' && <button className="text-button" onClick={onOpenFiscal}>Configurar A1</button>}
              </div>
              {checks.length === 0
                ? <p className="diagnostic-muted">Esta etapa ainda não foi avaliada.</p>
                : checks.map(check => {
                  const StatusIcon = diagnosticStatusIcons[check.status]
                  return (
                    <div className="diagnostic-check" key={`${check.id}-${check.status}`}>
                      <StatusIcon size={18} className={`diagnostic-status-icon diagnostic-status-icon--${check.status}`}/>
                      <div className="diagnostic-check-copy">
                        <div className="diagnostic-check-title">
                          <strong>{check.label}</strong>
                          {check.value && <span>{check.value}</span>}
                        </div>
                        <p>{check.message}</p>
                      </div>
                      <span className={`diagnostic-status diagnostic-status--${check.status}`}>
                        {diagnosticCheckLabel(check)}
                      </span>
                    </div>
                  )
                })}
              {group === 'technical' && (
                <div className="diagnostic-print-action">
                  <button className="secondary-button" onClick={() => void runPrinterTest()} disabled={printing || running}>
                    <Printer size={15}/>{printing ? 'Enviando teste...' : 'Imprimir teste térmico'}
                  </button>
                  {printerTest && <span className={`diagnostic-status diagnostic-status--${printerTest.status}`}>{diagnosticStatusLabels[printerTest.status]}</span>}
                </div>
              )}
              {group === 'accreditation' && <p className="diagnostic-external-note">Pendência externa: peça ao contador ou à SEFAZ-MA a confirmação formal do credenciamento para NF-e modelo 55.</p>}
              {group === 'tax' && <p className="diagnostic-external-note">Não são sugeridos nem preenchidos NCM, CFOP, CST/CSOSN ou alíquotas. A confirmação deve ser feita pelo responsável fiscal na tela de revisão.</p>}
              {group === 'production' && <p className="diagnostic-external-note">Nenhum botão desta central habilita produção fiscal.</p>}
            </section>
          )
        })}
      </div>

      <section className="panel diagnostic-history">
        <h2>Histórico local de diagnósticos</h2>
        {history.length === 0
          ? <p className="diagnostic-muted">{loadingHistory ? 'Carregando...' : 'Nenhuma execução salva neste computador.'}</p>
          : history.map(item => {
            const failed = item.checks.filter(check => check.status === 'failed').length
            const pending = item.checks.filter(check => check.status === 'blocked' || check.status === 'not_run').length
            return (
              <button className="diagnostic-history-row" key={item.id} onClick={() => setReport(item)}>
                <span>{new Date(item.completedAt).toLocaleString('pt-BR')}</span>
                <span>{item.checks.length} verificações</span>
                <span>{failed} falha(s) • {pending} pendência(s)</span>
              </button>
            )
          })}
      </section>
    </div>
  )
}

const installationSteps: {
  title: string
  description: string
  page: Page
  action: string
  checks: string[]
}[] = [
  { title: 'Boas-vindas e computador', description: 'Verifique o Windows, o aplicativo desktop, os componentes fiscais e o armazenamento protegido.', page: 'Diagnóstico', action: 'Verificar computador', checks: ['windows_os', 'electron_runtime', 'fiscal_dependencies', 'secure_storage'] },
  { title: 'Conexão Supabase', description: 'Valide a configuração pública do aplicativo, a sessão autenticada e o acesso ao banco remoto.', page: 'Conexão e Banco de Dados', action: 'Abrir teste de conexão', checks: ['supabase_config', 'supabase_session', 'supabase_store', 'operations_schema'] },
  { title: 'Cadastro da empresa', description: 'Confira os dados cadastrais do estabelecimento no banco.', page: 'Integração Fiscal', action: 'Abrir dados da empresa', checks: ['company_profile'] },
  { title: 'Inscrição estadual e dados fiscais', description: 'Confirme CRT, UF e município com o responsável fiscal. Não use dados presumidos.', page: 'Integração Fiscal', action: 'Configurar dados fiscais', checks: ['supabase_fiscal_configuration'] },
  { title: 'Certificado A1', description: 'Importe o A1 pelo seletor nativo. A senha e o arquivo permanecem protegidos neste computador.', page: 'Integração Fiscal', action: 'Configurar certificado', checks: ['local_certificate', 'certificate_expiry'] },
  { title: 'Assinatura digital', description: 'Execute o teste local da chave privada sem transmitir documentos.', page: 'Diagnóstico', action: 'Ver diagnóstico', checks: ['certificate_private_key'] },
  { title: 'Ambiente SEFAZ', description: 'Verifique serviço e conectividade de homologação. Conectividade não comprova credenciamento.', page: 'Diagnóstico', action: 'Testar ambiente', checks: ['sefaz_tls_public', 'mtls_soap', 'sefaz_status', 'accreditation'] },
  { title: 'Série e numeração fiscal', description: 'Confira os dados salvos. A emissão em produção permanece bloqueada.', page: 'Integração Fiscal', action: 'Configurar numeração', checks: ['nfe_numbering', 'homologation_control'] },
  { title: 'Perfis fiscais dos produtos', description: 'O contador ou responsável fiscal deve revisar e confirmar todos os perfis, sem inferência de códigos ou alíquotas.', page: 'Perfil Tributário', action: 'Revisar produtos', checks: ['tax_review'] },
  { title: 'Impressora', description: 'Selecione a impressora e confirme a impressão física de teste.', page: 'Equipamentos', action: 'Configurar impressora', checks: ['printer_detection', 'printer_output_test'] },
  { title: 'Testes gerais', description: 'Revise os resultados técnicos, as pendências e as verificações ainda não executadas.', page: 'Diagnóstico', action: 'Executar testes gerais', checks: ['supabase_store', 'operations_schema', 'local_certificate', 'certificate_private_key', 'sefaz_status', 'tax_review', 'printer_output_test'] },
  { title: 'Resumo da implantação', description: 'Consulte o que foi aprovado e o que ainda depende da empresa, do contador ou da SEFAZ.', page: 'Diagnóstico', action: 'Abrir central de validação', checks: ['accreditation', 'nfe_authorization', 'production'] },
]

function InstallationWizard({
  onOpenPage,
  onClose,
}: {
  onOpenPage: (page: Page) => void
  onClose: () => void
}) {
  const [stepIndex, setStepIndex] = useState(() => {
    const stored = Number(localStorage.getItem('zenira-installation-step') || 0)
    return Number.isInteger(stored) && stored >= 0 && stored < installationSteps.length ? stored : 0
  })
  const [report, setReport] = useState<DiagnosticReport | null>(null)
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [storageError, setStorageError] = useState('')

  async function loadHistory() {
    try {
      const response = await bridgeFetch('/diagnostics/history')
      const result = await response.json() as { reports?: DiagnosticReport[]; error?: string }
      if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o diagnóstico salvo.')
      setReport(Array.isArray(result.reports) ? result.reports[0] || null : null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Histórico local indisponível.')
    } finally {
      setLoadingHistory(false)
    }
  }

  useEffect(() => { void loadHistory() }, [])

  async function runDiagnostics() {
    setRunning(true)
    setError('')
    try {
      const context = await collectSupabaseDiagnostic()
      const response = await bridgeFetch('/diagnostics/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedCnpj: context.expectedCnpj,
          contextChecks: context.checks,
        }),
      })
      const result = await response.json() as { success?: boolean; report?: DiagnosticReport; error?: string }
      if (!response.ok || !result.success || !result.report) {
        throw new Error(result.error || 'O diagnóstico não foi concluído.')
      }
      setReport(result.report)
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : 'Não foi possível concluir o diagnóstico.')
    } finally {
      setRunning(false)
    }
  }

  function changeStep(next: number) {
    setStepIndex(next)
    try {
      localStorage.setItem('zenira-installation-step', String(next))
      setStorageError('')
    } catch {
      setStorageError('O navegador não permitiu salvar localmente a etapa atual; o restante do aplicativo continua disponível.')
    }
  }

  function statusForStep(checkIds: string[]) {
    if (!report) return 'not_run'
    const checks = checkIds.map(id => report.checks.find(check => check.id === id)).filter((check): check is DiagnosticCheck => Boolean(check))
    if (!checks.length || checks.every(check => check.status === 'not_run')) return 'not_run'
    if (checks.some(check => check.status === 'failed')) return 'failed'
    if (checks.some(check => check.status !== 'passed')) return 'blocked'
    return 'passed'
  }

  const step = installationSteps[stepIndex]
  const stepStatus = statusForStep(step.checks)
  const statusLabels: Record<DiagnosticStatus, string> = {
    passed: 'APROVADO',
    failed: 'REPROVADO',
    warning: 'PENDENTE',
    blocked: 'PENDENTE',
    not_run: 'NÃO EXECUTADO',
  }
  const stepChecks = report?.checks.filter(check => step.checks.includes(check.id)) || []
  const StatusIcon = diagnosticStatusIcons[stepStatus]

  return (
    <div className="installation-page">
      <header className="title-row">
        <div>
          <span className="title-icon"><ClipboardCheck size={21}/></span>
          <div><h1>Assistente de implantação</h1><p>Configuração guiada para este computador • NF-e em homologação somente</p></div>
        </div>
        <div className="installation-actions">
          <button type="button" className="secondary-button" onClick={() => void runDiagnostics()} disabled={running}>
            <RefreshCw size={15}/>{running ? 'Verificando...' : 'Executar verificações'}
          </button>
          <button type="button" className="text-button" onClick={onClose}>Ir para o sistema</button>
        </div>
      </header>

      <section className="panel installation-progress" aria-label="Progresso da implantação">
        <div className="installation-progress-copy">
          <strong>Etapa {stepIndex + 1} de {installationSteps.length}</strong>
          <span>O progresso indica apenas a etapa aberta, não aprovação.</span>
        </div>
        <div className="installation-progress-track"><span style={{ width: `${((stepIndex + 1) / installationSteps.length) * 100}%` }}/></div>
        <nav className="installation-step-list" aria-label="Etapas">
          {installationSteps.map((item, index) => {
            const itemStatus = statusForStep(item.checks)
            return (
              <button
                type="button"
                key={item.title}
                aria-current={index === stepIndex ? 'step' : undefined}
                className={index === stepIndex ? 'active' : ''}
                onClick={() => changeStep(index)}
                title={`${item.title}: ${statusLabels[itemStatus]}`}
              >
                <span>{index + 1}</span><small>{item.title}</small>
              </button>
            )
          })}
        </nav>
      </section>

      {error && <div className="diagnostic-error" role="alert">{error}</div>}
      {storageError && <div className="diagnostic-error" role="alert">{storageError}</div>}
      {loadingHistory && <p className="diagnostic-muted">Carregando verificações existentes deste computador...</p>}

      <section className="panel installation-current-step">
        <div className="installation-step-heading">
          <div><span className="installation-step-number">{stepIndex + 1}</span><div><h2>{step.title}</h2><p>{step.description}</p></div></div>
          <span className={`diagnostic-status diagnostic-status--${stepStatus}`}>
            <StatusIcon size={15}/>{statusLabels[stepStatus]}
          </span>
        </div>
        {stepChecks.length > 0 ? (
          <div className="installation-check-list">
            {stepChecks.map(check => {
              const CheckIcon = diagnosticStatusIcons[check.status]
              return <div key={check.id} className="installation-check">
                <CheckIcon size={17} className={`diagnostic-status-icon--${check.status}`}/>
                <div><strong>{check.label}</strong><p>{check.message}</p></div>
                <span className={`diagnostic-status diagnostic-status--${check.status}`}>{diagnosticCheckLabel(check)}</span>
              </div>
            })}
          </div>
        ) : <p className="diagnostic-muted">{report ? 'Esta etapa ainda não possui uma verificação associada.' : 'Execute as verificações para exibir evidências. Abrir uma tela não marca a etapa como aprovada.'}</p>}
        {stepIndex === 6 && <p className="diagnostic-external-note">O diagnóstico de disponibilidade não comprova credenciamento fiscal. Solicite confirmação formal à SEFAZ ou ao contador.</p>}
        {stepIndex === 8 && <p className="diagnostic-external-note">Não são preenchidos automaticamente NCM, CFOP, CST/CSOSN ou alíquotas. Confirme cada perfil com o responsável fiscal.</p>}
        {stepIndex === 11 && <p className="diagnostic-external-note">Este resumo não libera produção. Credenciamento, certificado da empresa, validação do contador e autorização da SEFAZ são confirmações externas.</p>}
        <div className="installation-step-actions">
          <button type="button" className="secondary-button" onClick={() => onOpenPage(step.page)}>{step.action}</button>
          <div>
            <button type="button" className="text-button" disabled={stepIndex === 0} onClick={() => changeStep(stepIndex - 1)}>Anterior</button>
            {stepIndex < installationSteps.length - 1
              ? <button type="button" className="auth-submit" onClick={() => changeStep(stepIndex + 1)}>Próxima etapa</button>
              : <button type="button" className="auth-submit" onClick={onClose}>Concluir guia</button>}
          </div>
        </div>
      </section>

      <div className="installation-footnote">O sistema preserva as vendas se a internet cair, mas não transmite NF-e sem conexão. Produção permanece bloqueada.</div>
    </div>
  )
}

function AuthenticatedApp({ user }: { user: User }) {
  const [page, setPage] = useState<Page>(() =>
    localStorage.getItem('zenira-installation-guide-dismissed') === 'true' ? 'Vendas' : 'Implantação'
  )
  const [importOpen, setImportOpen] = useState(false)
  const [nfeHandoff, setNfeHandoff] = useState<{
    saleId: string
    recipient: NfeRecipientHandoff
  } | null>(null)
  function closeInstallationGuide() {
    try {
      localStorage.setItem('zenira-installation-guide-dismissed', 'true')
    } catch {
      setPage('Vendas')
      return
    }
    setPage('Vendas')
  }
  const inSettingsArea = settingsSubPages.has(page)
  let content
  if (page === 'Dashboard') content = <Dashboard onOpenDiagnostics={() => setPage('Diagnóstico')} onOpenSales={() => setPage('Relatórios')}/>
  else if (page === 'Produtos') content = <Products openImport={()=>setImportOpen(true)}/>
  else if (page === 'Estoque') content = <StockPage/>
  else if (page === 'Perfil Tributário') content = <ProductNfeProfilesPage onOpenIssuerSettings={() => setPage('Integração Fiscal')}/>
  else if (page === 'Vendas') content = <PDV
    onOpenCashRegister={() => setPage('Controle de Caixa')}
    onOpenNfeForSale={(saleId, recipient) => {
      setNfeHandoff({ saleId, recipient })
      setPage('Integração Fiscal')
    }}
  />
  else if (page === 'Controle de Caixa') content = <CashRegisterPage/>
  else if (page === 'Compras') content = <PurchasesPage/>
  else if (page === 'Fornecedores') content = <SuppliersPage/>
  else if (page === 'Financeiro') content = <FinancePage/>
  else if (page === 'Relatórios') content = <ReportsPage/>
  else if (page === 'Equipamentos') content = <Equipment/>
  else if (page === 'Configurações') content = <Placeholder setPage={setPage}/>
  else if (page === 'Integração Fiscal') content = <FiscalPage
    onOpenTaxReview={() => setPage('Perfil Tributário')}
    initialSaleId={nfeHandoff?.saleId || ''}
    initialRecipient={nfeHandoff?.recipient}
  />
  else if (page === 'Diagnóstico') content = <DiagnosticCenter onOpenTaxReview={() => setPage('Perfil Tributário')} onOpenFiscal={() => setPage('Integração Fiscal')}/>
  else if (page === 'Conexão e Banco de Dados') content = <SupabaseConnectionPage onOpenDiagnostics={() => setPage('Diagnóstico')} onOpenFiscal={() => setPage('Integração Fiscal')}/>
  else if (page === 'Implantação') content = <InstallationWizard onOpenPage={setPage} onClose={closeInstallationGuide}/>
  return (
    <div className="app">
      <Sidebar page={page} setPage={setPage} user={user}/>
      <main>
        <div className="content">
          {inSettingsArea && (
            <div className="settings-back-bar">
              <button type="button" className="settings-back-button" onClick={() => setPage('Configurações')}>
                ← Voltar para Configurações
              </button>
            </div>
          )}
          {content}
        </div>
      </main>
      {importOpen && <ImportModal close={()=>setImportOpen(false)}/>}
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [hasStore, setHasStore] = useState(false)
  const [storeLoading, setStoreLoading] = useState(false)
  const [existingCompany, setExistingCompany] = useState<Record<string, unknown> | null>(null)
  const storeRefreshSequence = useRef(0)

  async function refreshStore(showLoading = false) {
    if (!supabase) return
    const sequence = ++storeRefreshSequence.current
    if (showLoading) setStoreLoading(true)
    try {
      const { data: storeId, error } = await supabase.rpc('current_store_id')
      if (sequence !== storeRefreshSequence.current) return
      const hasMembership = !error && Boolean(storeId)
      setHasStore(hasMembership)
      if (hasMembership && storeId) {
        const { data: store } = await supabase
          .from('stores')
          .select('name,legal_name,trade_name,cnpj,responsible_name,responsible_cpf,state_registration,tax_regime,email,phone,postal_code,street,number,complement,neighborhood,city,state_code')
          .eq('id', storeId)
          .maybeSingle()
        if (sequence !== storeRefreshSequence.current) return
        setExistingCompany(store?.cnpj ? null : (store as Record<string, unknown> | null))
      } else {
        setExistingCompany(null)
      }
    } finally {
      if (showLoading && sequence === storeRefreshSequence.current) setStoreLoading(false)
    }
  }

  useEffect(() => {
    if (!supabase) return
    let disposed = false
    void supabase.auth.getSession().then(async ({ data }) => {
      if (disposed) return
      setSession(data.session)
      if (data.session?.user) await refreshStore(true)
      setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (disposed) return
      if (event !== 'SIGNED_IN' && event !== 'SIGNED_OUT') return
      setSession(nextSession)
      if (nextSession?.user) {
        void refreshStore(true)
      } else {
        storeRefreshSequence.current += 1
        setStoreLoading(false)
        setHasStore(false)
        setExistingCompany(null)
      }
    })
    return () => {
      disposed = true
      data.subscription.unsubscribe()
    }
  }, [])

  if (!supabase) return <AuthScreen />
  if (loading || storeLoading) return <div className="auth-page"><div className="auth-loading">Carregando...</div></div>
  if (!session?.user) return <AuthScreen />
  if (!hasStore || existingCompany) return <StoreSetup user={session.user} existingCompany={existingCompany} onCreated={() => void refreshStore()} />
  return <AuthenticatedApp user={session.user} />
}
