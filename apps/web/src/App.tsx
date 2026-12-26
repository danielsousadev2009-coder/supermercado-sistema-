import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import {
  BarChart3, ChevronDown, CircleCheck, CloudUpload, Download, Database,
  Edit3, Home, Package, Printer, Scale, Search, Settings,
  ShoppingCart, Trash2, TrendingUp, Warehouse, Plus, ScanLine,
  X, Users, CreditCard, Monitor, ChevronRight, Building2, Receipt, Wallet,
  CircleAlert, CircleX, Clock3, RefreshCw, ShieldCheck, ClipboardCheck, Info,
} from 'lucide-react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase, supabaseConnection } from './lib/supabase'
import { formatReceiptMoney, parseReceiptMoney, wrapReceiptLine } from './receipt-format'
import { saveNfceCscLocal } from './nfce-csc'
import {
  checkCep, checkCnpj, checkConsumerDocument, checkCscCode, checkCscId, checkIbge,
  checkNfceNextNumber, checkNfceSeries, checkStateRegistration, checkUf,
} from './fiscal-field-checks'
import type { FieldCheck } from './fiscal-field-checks'
import {
  BRAZIL_UFS, buildNfceReadiness, ibgeMatchesUf, isValidUf, NFCE_MAX_NUMBER,
  resolveUf, suggestIbgeCode,
} from './fiscal-uf'
import {
  activationNumberingPayload, classifyNfceRecordStatus, mergeFiscalDocuments,
  nextNumberAfterReservation, numberingByEnvironment,
  numberingChangeNeedsConfirmation, pendingRecoveryAction,
} from './fiscal-nfce-numbering'
import type { NfceEnvironment, NfceNumberingByEnvironment } from './fiscal-nfce-numbering'
import { validateSaleForNfce } from './fiscal-sale-prevalidate'
import { decidePdvNfce, pdvNfceFailureMessage } from './pdv-nfce'
import {
  createSaleEmissionQueue, resolveEmitOptOut, shouldApplyNfceResult,
} from './pdv-nfce-queue'
import { fetchAllPages } from './pagination'
import {
  confirmEntryBlockReason, manifestationConfirmMessage, manifestationStatusLabel,
} from './dfe-guards'
import { createAttemptKeyTracker } from './operation-idempotency'
import { addProductToCart, findScannedProduct, normalizeForSearch, parseCartQuantity } from './pdv-cart'
import {
  calculateChange,
  calculateInstallmentsTotal,
  calculatePdvTotals,
  roundMoney,
} from './pdv-calculations'
import {
  buildProductsCsv, buildProductsCsvTemplate, decodeCsvBytes, isValidGtin,
  parseProductsCsv, planProductCsvImport, productCsvRowToImportPayload,
} from './product-csv'
import type { ProductCsvRow } from './product-csv'
import {
  applyCatalogToFiscalForm, applyCatalogToProductForm, catalogBarcodeProblem,
  catalogFoundMessage, catalogNotFoundMessage, parseCatalogLookup,
} from './product-catalog'
import {
  PRODUCT_IMAGE_BUCKET, productImagePath, productImagePathFromUrl,
  productInitials, productPlaceholderColors, validateProductImageFile,
} from './product-image'
import {
  PASSWORD_MIN_LENGTH, parseRecoveryLink, recoveryErrorMessage,
  recoveryRedirectUrl, validateNewPassword,
} from './password-recovery'
import {
  authErrorMessage, decimalPlacesOf, parseLooseNumber, productPriceError, productSaveErrorMessage,
  productStockError, productUpdatePayload,
} from './first-use'
import {
  checkCfop, checkCest, checkFiscalRate, checkNcm, CSOSN_500_CFOPS,
  isAcceptedNfceCfop, NFCE_FORBIDDEN_CSOSN, productFiscalChanged,
  productFiscalErrors, productFiscalFormFromProfile, productFiscalProfilePayload,
  simplesNacionalFiscalSuggestion,
} from './product-fiscal'
import type { ProductFiscalForm } from './product-fiscal'
import { diagnosticStructureStatus } from './diagnostic-checks'
import {
  friendlyDbErrorMessage, parseProductRemovalResult,
  productRemovalConfirmMessage, productRemovalSuccessMessage,
} from './product-removal'
import {
  localDayRange, localToday, lowStockProducts, payablesDueSoon, summarizeDaySales,
} from './day-panel'
import type { DayPayable, DayProduct, DaySale } from './day-panel'
import {
  daysUntilDue, effectiveSubscriptionStatus, subscriptionStatusLabel,
} from './subscription'
import type { EffectiveSubscriptionStatus } from './subscription'
import './App.css'

type Page =
  | 'Dashboard'
  | 'Produtos'
  | 'Estoque'
  | 'Vendas'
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
  | 'Administração'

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

type DiagnosticStatus = 'passed' | 'failed' | 'warning' | 'not_run' | 'blocked' | 'info'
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
  { label: 'Produtos', icon: Package },
  { label: 'Estoque', icon: Warehouse },
  { label: 'Compras', icon: ShoppingCart },
  { label: 'Fornecedores', icon: Building2 },
  { label: 'Financeiro', icon: Wallet },
  { label: 'Relatórios', icon: BarChart3 },
  { label: 'Equipamentos', icon: Printer },
  { label: 'Integração Fiscal', icon: CreditCard },
  { label: 'Perfil Tributário', icon: Receipt },
  { label: 'Diagnóstico', icon: ShieldCheck },
  { label: 'Conexão e Banco de Dados', icon: Database },
  { label: 'Configurações', icon: Settings },
  { label: 'Administração', icon: ShieldCheck, dividerBefore: true },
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
  clockWarning?: string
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
      // DANFE regenerado na consulta muda de bytes (metadados do PDF) sem
      // mudar o conteudo fiscal: o ja armazenado vale, nao trava a
      // recuperacao. XML so com declaracao <?xml?>/formatacao diferente
      // tambem vale; conteudo fiscal divergente continua erro grave.
      if (path.endsWith('/danfe.pdf')) return
      if (path.endsWith('.xml')) {
        const normalizeXml = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
          .replace(/^\s*<\?xml[^>]*\?>\s*/, '')
          .replace(/>\s+</g, '><')
          .trim()
        if (normalizeXml(storedArray) === normalizeXml(expectedArray)) return
      }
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
    // supabase-js esconde o corpo do erro da Edge Function em
    // error.context: sem ler, a tela mostrava so "non-2xx status code"
    // e o motivo real da recusa se perdia.
    let serverReason = ''
    try {
      const context = (recordError as { context?: Response } | null)?.context
      if (context && typeof context.json === 'function') {
        const body = await context.clone().json().catch(() => null)
        if (body?.error) serverReason = String(body.error)
      }
    } catch { /* mantem mensagem generica */ }
    const message = `A atestação da autorização não foi validada pelo servidor: ${serverReason || recordError?.message || 'resposta inválida.'}`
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
  options: { requireConfirmation?: boolean } = {},
) {
  const requireConfirmation = options.requireConfirmation !== false
  const missing: string[] = []
  if (!['1', '2', '3'].includes(crt)) missing.push('CRT confirmado do emitente')
  if (!profile) {
    // Homologacao exige os campos do perfil (o XML precisa deles), mas nao
    // a confirmacao do contador nem a aplicabilidade do CEST: isso e
    // trava de producao (regra C10).
    return [
      ...missing,
      'perfil fiscal próprio da venda (preencha no cadastro do produto ou no Perfil Tributário)',
      'NCM',
      'CFOP',
      'origem da mercadoria',
      ...(requireConfirmation
        ? ['confirmação da aplicabilidade do CEST', 'CEST, se aplicável']
        : []),
      crt === '1' ? 'ICMS CSOSN' : crt === '2' || crt === '3' ? 'ICMS CST' : 'ICMS CST/CSOSN conforme CRT',
      'PIS CST e alíquota conforme CST',
      'COFINS CST e alíquota conforme CST',
      ...(requireConfirmation
        ? ['confirmação do contador ou responsável fiscal']
        : []),
    ]
  }
  if (!/^\d{8}$/.test(String(profile.ncm || ''))) missing.push('NCM')
  if (!/^\d{4}$/.test(String(profile.cfop || ''))) missing.push('CFOP')
  if (!/^[0-8]$/.test(String(profile.origin || ''))) missing.push('origem da mercadoria')
  if (requireConfirmation &&
      (profile.cest_applicable === null || profile.cest_applicable === undefined)) {
    missing.push('confirmação da aplicabilidade do CEST')
  } else if (profile.cest_applicable && !/^\d{7}$/.test(String(profile.cest || ''))) {
    missing.push('CEST confirmado pelo contador')
  }

  const cfop = String(profile.cfop || '')
  if (/^\d{4}$/.test(cfop) && !isAcceptedNfceCfop(cfop)) {
    missing.push(`CFOP ${cfop} não aceito na NFC-e (confirme o CFOP de venda com o contador)`)
  }
  const icms = fiscalGroupValue(profile.icms)
  // So CRT 1 usa CSOSN; CRT 2/3 usam CST. Perfil com CSOSN em CRT 2 nao
  // emite: a mensagem diz exatamente o que trocar, antes de reservar numero.
  const usesCsosn = crt === '1'
  const icmsCode = String(icms?.[usesCsosn ? 'csosn' : 'cst'] || '')
  if (!icmsCode) {
    if (!usesCsosn && icms?.csosn) {
      missing.push(
        `CRT ${crt} usa CST do ICMS (2 dígitos); o perfil está com CSOSN ${String(icms.csosn)}. ` +
        'Confirme o CST com o contador')
    } else if (usesCsosn && icms?.cst) {
      missing.push(
        `CRT 1 usa CSOSN (3 dígitos); o perfil está com CST ${String(icms.cst)}. ` +
        'Confirme o CSOSN com o contador')
    } else {
      missing.push(usesCsosn ? 'ICMS CSOSN' : 'ICMS CST')
    }
  } else if (usesCsosn && !/^\d{3}$/.test(icmsCode)) {
    missing.push('ICMS CSOSN com 3 dígitos')
  } else if (!usesCsosn && !/^\d{2}$/.test(icmsCode)) {
    missing.push('ICMS CST com 2 dígitos')
  } else {
    if ((NFCE_FORBIDDEN_CSOSN as readonly string[]).includes(icmsCode)) {
      missing.push(
        `CSOSN ${icmsCode} não é permitido na NFC-e modelo 65 (rejeição 383); ` +
        'confirme com o contador um CSOSN aceito (ex.: 102, 500 ou 900)')
    }
    if (icmsCode === '500' && /^\d{4}$/.test(cfop) &&
        !(CSOSN_500_CFOPS as readonly string[]).includes(cfop)) {
      missing.push(
        `CSOSN 500 exige CFOP ${CSOSN_500_CFOPS.join(', ')}; o perfil está com ${cfop}`)
    }
    const noIcmsCodes = usesCsosn ? ['102', '103', '300', '400', '500'] : ['40', '41', '50']
    const calculatedCodes = usesCsosn ? ['900'] : ['00', '20']
    if (!noIcmsCodes.includes(icmsCode) && !calculatedCodes.includes(icmsCode)) {
      missing.push(
        `cálculo do ICMS ${icmsCode} não suportado pelo gerador atual; ` +
        'confirme o CSOSN/CST com o contador antes de emitir',
      )
    } else if (icmsCode === '101' &&
        !hasValidRate(icms?.aliquotaCreditoSN ?? icms?.aliquota)) {
      missing.push('alíquota de crédito do Simples (pCredSN) do CSOSN 101')
    } else if (calculatedCodes.includes(icmsCode) && icmsCode !== '101' &&
        !hasValidRate(icms?.aliquota)) {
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
  if (requireConfirmation && (!profile.tax_confirmed_at || !profile.tax_confirmed_by)) {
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

// Papel fail-closed: enquanto o papel nao carrega (ou nao e reconhecido),
// o menu e minimo (so Vendas) e nenhuma tela restrita monta. Operador ve
// Vendas/Produtos/Estoque/Equipamentos; proprietario/gerente, tudo.
const OPERATOR_PAGES: Page[] = ['Vendas', 'Produtos', 'Estoque', 'Equipamentos']

function pagesForRole(role: string | null, isPlatformAdmin = false): Page[] {
  // Administrador da plataforma (SaaS) e papel separado: sem loja, so o
  // painel de mensalidades; com loja propria, soma o painel ao menu.
  if (role === 'platform_admin') return ['Administração']
  const pages = role === 'owner' || role === 'manager'
    ? navItems.map(item => item.label).filter(label => label !== 'Administração')
    : role === 'operator' ? [...OPERATOR_PAGES] : ['Vendas' as Page]
  if (isPlatformAdmin) pages.push('Administração')
  return pages
}

function Sidebar({ page, setPage, user, role, isPlatformAdmin = false }: {
  page: Page
  setPage: (page: Page) => void
  user: User
  role: string | null
  isPlatformAdmin?: boolean
}) {
  const roleLabels: Record<string, string> = {
    owner: 'Proprietário',
    manager: 'Gerente',
    operator: 'Operador',
    platform_admin: 'Administrador da plataforma',
  }
  const roleLabel = role === null
    ? 'Verificando perfil...'
    : roleLabels[role] || 'Perfil não reconhecido'

  async function signOut() {
    if (!supabase) return
    // O perfil fica no rodape da barra lateral e parece um menu; sem
    // confirmacao, um clique sem querer deslogava no meio do trabalho.
    if (!window.confirm('Sair do sistema?')) return
    await supabase.auth.signOut()
  }
  return (
    <aside className="sidebar">
      <Logo />
      <nav>
        {navItems
          .filter(({ label }) => pagesForRole(role, isPlatformAdmin).includes(label))
          .map(({ label, display, icon: Icon, dividerBefore }) => {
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
  onOpenProducts,
  onOpenFinance,
}: {
  onOpenDiagnostics: () => void
  onOpenSales: () => void
  onOpenProducts: () => void
  onOpenFinance: () => void
}) {
  const [loading, setLoading] = useState(true)
  const [errors, setErrors] = useState({ sales: false, stock: false, payables: false })
  const [daySales, setDaySales] = useState<ReturnType<typeof summarizeDaySales> | null>(null)
  const [lowProducts, setLowProducts] = useState<DayProduct[]>([])
  const [lowTotal, setLowTotal] = useState(0)
  const [duePayables, setDuePayables] = useState<ReturnType<typeof payablesDueSoon>>([])
  useEffect(() => {
    let active = true
    let loadingPanel = false
    async function loadDayPanel() {
      if (loadingPanel) return
      loadingPanel = true
      try {
      if (!supabase) {
        setErrors({ sales: true, stock: true, payables: true })
        setLoading(false)
        return
      }
      const { startIso, endIso } = localDayRange()
      // Paginado com desempate por id: sem isso o PostgREST truncava em
      // 1.000 linhas e o painel subestimava vendas/estoque/contas.
      const [salesResult, stockResult, payablesResult] = await Promise.all([
        fetchAllPages<DaySale>((from, to) => supabase!
          .from('sales')
          .select('id,total,sale_payments(method,amount)')
          .eq('status', 'completed')
          .gte('created_at', startIso)
          .lt('created_at', endIso)
          .order('id')
          .range(from, to) as PromiseLike<{ data: DaySale[] | null; error: { message: string } | null }>),
        fetchAllPages<DayProduct>((from, to) => supabase!
          .from('products')
          .select('id,name,stock,minimum_stock,unit')
          .eq('status', 'active')
          .order('id')
          .range(from, to) as PromiseLike<{ data: DayProduct[] | null; error: { message: string } | null }>),
        fetchAllPages<DayPayable>((from, to) => supabase!
          .from('accounts_payable')
          .select('id,due_date,amount,paid_amount,status,purchases(invoice_number,suppliers(name))')
          .eq('status', 'pending')
          .order('due_date')
          .order('id')
          .range(from, to) as PromiseLike<{ data: DayPayable[] | null; error: { message: string } | null }>),
      ])
      if (!active) return
      setErrors({
        sales: Boolean(salesResult.error),
        stock: Boolean(stockResult.error),
        payables: Boolean(payablesResult.error),
      })
      if (!salesResult.error) {
        setDaySales(summarizeDaySales((salesResult.data || []) as DaySale[]))
      }
      if (!stockResult.error) {
        const products = (stockResult.data || []) as DayProduct[]
        setLowTotal(lowStockProducts(products, products.length).length)
        setLowProducts(lowStockProducts(products))
      }
      if (!payablesResult.error) {
        setDuePayables(payablesDueSoon(
          (payablesResult.data || []) as unknown as DayPayable[],
          localToday(),
          7,
        ))
      }
      setLoading(false)
      } finally {
        loadingPanel = false
      }
    }
    void loadDayPanel()
    // Painel nao fica velho: recarrega ao voltar para a janela e a cada
    // minuto com a tela aberta (bug 14 da varredura).
    const refresh = () => { if (!document.hidden) void loadDayPanel() }
    const timer = window.setInterval(refresh, 60_000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const dueTotal = duePayables.reduce((sum, payable) => sum + payable.balance, 0)
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><BarChart3 size={21} /></span><div><h1>Painel do dia</h1><p>O que a loja precisa ver hoje</p></div></div><span className="period">{new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
      <div className="metric-grid">
        <div className="metric-card"><div><span>Vendas de hoje</span><strong>{loading ? 'Carregando...' : errors.sales || !daySales ? 'Falha ao carregar' : money(daySales.total)}</strong><small className="up">{daySales ? `${daySales.count} venda(s) concluída(s) hoje` : 'Vendas concluídas de hoje'}</small></div><div className="metric-icon green"><TrendingUp size={22} /></div></div>
        <div className="metric-card"><div><span>Produtos acabando</span><strong>{loading ? 'Carregando...' : errors.stock ? 'Falha ao carregar' : String(lowTotal)}</strong><small className={lowTotal ? 'down' : 'up'}>{lowTotal ? 'No estoque mínimo ou zerados' : 'Nenhum produto acabando'}</small></div><div className="metric-icon orange"><Package size={22} /></div></div>
        <div className="metric-card"><div><span>Contas a pagar (7 dias)</span><strong>{loading ? 'Carregando...' : errors.payables ? 'Falha ao carregar' : money(dueTotal)}</strong><small className={duePayables.length ? 'down' : 'up'}>{duePayables.length ? `${duePayables.length} conta(s) vencendo ou vencida(s)` : 'Nada vencendo nos próximos 7 dias'}</small></div><div className="metric-icon blue"><Wallet size={22} /></div></div>
        <div className="metric-card"><div><span>Ticket médio de hoje</span><strong>{loading ? 'Carregando...' : errors.sales || !daySales ? 'Falha ao carregar' : money(daySales.count ? daySales.total / daySales.count : 0)}</strong><small className="up">Por venda de hoje</small></div><div className="metric-icon purple"><Users size={22} /></div></div>
      </div>
      <div className="dashboard-grid day-panel-grid">
        <section className="panel day-panel">
          <div className="panel-head"><h2>Vendas de hoje por forma de pagamento</h2><button className="text-button" onClick={onOpenSales}>Ver histórico</button></div>
          {loading ? <div className="table-empty">Carregando as vendas de hoje...</div>
            : errors.sales || !daySales ? <div className="table-empty">Não foi possível carregar as vendas de hoje. Verifique a conexão e abra o diagnóstico. <button className="text-button" onClick={onOpenDiagnostics}>Abrir diagnóstico</button></div>
            : daySales.count === 0 ? <div className="table-empty">Nenhuma venda hoje ainda. Quando vender no PDV, o total e as formas de pagamento aparecem aqui.</div>
            : <div className="day-list">{daySales.byMethod.map(item => <div key={item.method}><span>{item.label}</span><strong>{money(item.total)}</strong></div>)}</div>}
        </section>
        <section className="panel day-panel">
          <div className="panel-head"><h2>Produtos acabando</h2><button className="text-button" onClick={onOpenProducts}>Abrir Produtos</button></div>
          {loading ? <div className="table-empty">Carregando o estoque...</div>
            : errors.stock ? <div className="table-empty">Não foi possível carregar o estoque. Verifique a conexão e abra o diagnóstico.</div>
            : lowProducts.length === 0 ? <div className="table-empty">Nenhum produto no estoque mínimo ou zerado. Está tudo abastecido.</div>
            : <div className="day-list">{lowProducts.map(product => <button type="button" className="day-list-row" key={product.id} onClick={onOpenProducts}><span>{product.name}</span><strong className={Number(product.stock) <= 0 ? 'down' : ''}>{Number(product.stock) <= 0 ? 'Zerado' : `${Number(product.stock)} ${product.unit || 'UN'} (mín. ${Number(product.minimum_stock)})`}</strong></button>)}{lowTotal > lowProducts.length && <small className="day-list-more">e mais {lowTotal - lowProducts.length} produto(s) em Produtos.</small>}</div>}
        </section>
        <section className="panel day-panel">
          <div className="panel-head"><h2>Contas a pagar vencendo</h2><button className="text-button" onClick={onOpenFinance}>Abrir Financeiro</button></div>
          {loading ? <div className="table-empty">Carregando as contas...</div>
            : errors.payables ? <div className="table-empty">Não foi possível carregar as contas a pagar. Verifique a conexão e abra o diagnóstico.</div>
            : duePayables.length === 0 ? <div className="table-empty">Nenhuma conta vencendo nos próximos 7 dias.</div>
            : <div className="day-list">{duePayables.slice(0, 8).map(payable => <button type="button" className="day-list-row" key={payable.id} onClick={onOpenFinance}><span>{payable.purchases?.suppliers?.name || 'Fornecedor'}{payable.purchases?.invoice_number ? ` • nota ${payable.purchases.invoice_number}` : ''}<small className={payable.overdue ? 'down' : ''}>{payable.overdue ? 'Vencida em ' : 'Vence em '}{new Date(`${payable.due_date}T00:00:00`).toLocaleDateString('pt-BR')}</small></span><strong>{money(payable.balance)}</strong></button>)}</div>}
        </section>
      </div>
    </>
  )
}

function ProductModal({ product, close, onSaved, onOpenTaxReview }: { product: Product | null; close: () => void; onSaved: () => void; onOpenTaxReview: () => void }) {
  const [form, setForm] = useState({
    name: product?.name || '',
    description: product?.description || '',
    barcode: product?.barcode || '',
    category: product?.categories?.name || 'Outros',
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
  const [catalogFeedback, setCatalogFeedback] = useState('')
  const [catalogSearching, setCatalogSearching] = useState(false)
  const [savedProductId, setSavedProductId] = useState<string | null>(null)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(product?.image_url || null)
  const [removeImage, setRemoveImage] = useState(false)
  // Parte fiscal opcional: nome + valor bastam para cadastrar. Se preencher,
  // salva o perfil nao confirmado; confirmacao do contador e na tela
  // Perfil Tributario e so producao exige.
  const existingProfile = salesProfileFor(product)
  const [fiscalForm, setFiscalForm] = useState<ProductFiscalForm>(
    () => productFiscalFormFromProfile(existingProfile),
  )
  // CRT da loja (bug 5): filtrado pela loja atual, erro visivel e salvar
  // a parte fiscal bloqueado ate carregar — antes assumia CRT 1 em
  // silencio e podia gravar CSOSN/CST errado.
  const [fiscalCrt, setFiscalCrt] = useState('')
  const [fiscalCrtLoaded, setFiscalCrtLoaded] = useState(false)
  const [fiscalCrtError, setFiscalCrtError] = useState('')
  useEffect(() => {
    if (!supabase) return
    let active = true
    void (async () => {
      try {
        const membership = await getCurrentStoreMembership()
        const { data, error: crtError } = await supabase!
          .from('fiscal_configurations').select('nfe_crt')
          .eq('store_id', membership.store_id).maybeSingle()
        if (!active) return
        if (crtError) throw new Error(crtError.message)
        if (!data?.nfe_crt) {
          setFiscalCrtError('CRT da loja ainda não configurado na tela Fiscal. ' +
            'A parte fiscal do produto não pode ser salva até o CRT estar definido.')
          return
        }
        setFiscalCrt(String(data.nfe_crt))
        setFiscalCrtLoaded(true)
      } catch (crtLoadError) {
        if (active) {
          setFiscalCrtError('Não foi possível carregar o CRT da loja: ' +
            (crtLoadError instanceof Error ? crtLoadError.message : 'erro desconhecido') +
            '. A parte fiscal não será salva até recarregar.')
        }
      }
    })()
    return () => { active = false }
  }, [])
  const fiscalConfirmed = Boolean(
    existingProfile?.tax_confirmed_by && existingProfile?.tax_confirmed_at,
  )
  // Confirmacao explicita nesta tela (proprietario/gerente, fiscal
  // completo). Catalogo/CSV nunca marcam sozinhos.
  const [fiscalReviewed, setFiscalReviewed] = useState(fiscalConfirmed)
  const fiscalMissingForReview = getNfeSalesProfileMissingFields(
    productFiscalProfilePayload(fiscalForm, product?.id || 'novo', fiscalCrt,
      existingProfile as unknown as Record<string, unknown> | null) as never,
    fiscalCrt, false, { requireConfirmation: true },
  ).filter(field => field !== 'confirmação do contador ou responsável fiscal')

  // Lupinha do catalogo: bipou/digitou o EAN, clica e preenche nome,
  // marca, categoria, unidade e fiscal sugerido. Preco nao vem do
  // catalogo e o fiscal entra nao confirmado (contador valida).
  async function lookupCatalog() {
    if (!supabase) return
    const problem = catalogBarcodeProblem(form.barcode)
    if (problem) {
      setCatalogFeedback(problem)
      return
    }
    setCatalogSearching(true)
    setCatalogFeedback('')
    try {
      const { data, error: lookupError } = await supabase.rpc(
        'lookup_product_catalog',
        { p_ean: form.barcode.replace(/\D/g, '') },
      )
      if (lookupError) throw new Error(lookupError.message)
      const catalog = parseCatalogLookup(data)
      if (!catalog) {
        setCatalogFeedback(catalogNotFoundMessage)
        return
      }
      setForm(current => applyCatalogToProductForm(current, catalog))
      setFiscalForm(current => applyCatalogToFiscalForm(current, catalog))
      setFiscalReviewed(false)
      setCatalogFeedback(catalogFoundMessage(catalog))
    } catch (lookupError) {
      setCatalogFeedback(lookupError instanceof Error
        ? `Não foi possível buscar no catálogo: ${lookupError.message}`
        : 'Não foi possível buscar no catálogo agora.')
    } finally {
      setCatalogSearching(false)
    }
  }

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
    const priceError = productPriceError(form.cost_price, form.sale_price)
    if (priceError) {
      setError(priceError)
      return
    }
    const stockError = productStockError(form.stock, form.minimum_stock)
    if (stockError) {
      setError(stockError)
      return
    }
    const barcodeDigits = form.barcode.replace(/\D/g, '')
    if (form.barcode.trim() && (barcodeDigits !== form.barcode.trim() || !isValidGtin(barcodeDigits))) {
      setError('Código de barras inválido: use só números de um EAN/GTIN válido (8, 12, 13 ou 14 dígitos com dígito verificador), ou deixe vazio.')
      return
    }
    if (fiscalReviewed && fiscalMissingForReview.length) {
      setError(`Para marcar como revisado pelo contador, complete a parte fiscal: ${fiscalMissingForReview.join(', ')}.`)
      return
    }
    const fiscalTouched = productFiscalChanged(fiscalForm, existingProfile) ||
      fiscalReviewed !== fiscalConfirmed
    if (fiscalTouched && !fiscalCrtLoaded) {
      setError(fiscalCrtError ||
        'Aguarde carregar o CRT da loja antes de salvar a parte fiscal do produto.')
      return
    }
    const fiscalErrors = productFiscalErrors(fiscalForm, fiscalCrt || '1')
    if (fiscalErrors.length) {
      setError(`Confira a parte fiscal (ou apague os campos fiscais para cadastrar só com nome e valor): ${fiscalErrors.join(' ')}`)
      return
    }
    setSaving(true)
    setError('')
    try {
      const membership = await getCurrentStoreMembership()
      if (!['owner', 'manager'].includes(membership.role)) {
        throw new Error('Somente proprietários e gerentes podem cadastrar ou alterar produtos.')
      }

      const storeId = membership.store_id
      // Limpar categoria/marca salva null (antes mantinha o id antigo).
      // Nome igual com caixa diferente ("bebidas" x "Bebidas") reaproveita
      // a existente em vez de duplicar.
      async function resolveNamedId(table: 'categories' | 'brands', rawName: string) {
        const name = rawName.trim()
        if (!name) return null
        const { data: existingRows, error: lookupError } = await supabase!
          .from(table).select('id,name').eq('store_id', storeId).ilike('name', name)
        if (lookupError) throw new Error(lookupError.message)
        const existing = (existingRows || []).find(row =>
          String(row.name).trim().toLowerCase() === name.toLowerCase())
        if (existing) return existing.id as string
        const { data: created, error: createError } = await supabase!.from(table)
          .upsert({ store_id: storeId, name }, { onConflict: 'store_id,name' })
          .select('id').single()
        if (createError) throw new Error(createError.message)
        return created.id as string
      }
      const categoryId = await resolveNamedId('categories', form.category)
      const brandId = await resolveNamedId('brands', form.brand)
      const payload = {
        store_id: storeId,
        name: form.name.trim(),
        description: form.description.trim() || null,
        barcode: form.barcode.replace(/\D/g, '') || null,
        category_id: categoryId,
        brand_id: brandId,
        unit: form.is_weighed ? 'KG' : form.unit,
        cost_price: parseLooseNumber(form.cost_price),
        sale_price: parseLooseNumber(form.sale_price),
        minimum_stock: parseLooseNumber(form.minimum_stock),
        is_weighed: form.is_weighed,
        status: form.status,
      }
      const existingProductId = product?.id || savedProductId
      const result = existingProductId
        ? await supabase.from('products').update(productUpdatePayload(payload)).eq('id', existingProductId).eq('store_id', storeId).select('id').single()
        : await supabase.from('products').insert(payload).select('id').single()
      if (result.error) throw new Error(result.error.message)

      const productId = result.data.id
      setSavedProductId(productId)
      // Fiscal opcional preenchido/alterado: grava o perfil nao confirmado.
      // Falha aqui nao desfaz o produto; avisa e mantem o cadastro aberto.
      if (productFiscalChanged(fiscalForm, existingProfile) ||
          fiscalReviewed !== fiscalConfirmed) {
        const { data: authData } = await supabase.auth.getUser()
        const { error: fiscalError } = await supabase
          .from('product_nfe_sales_profiles')
          .upsert(
            productFiscalProfilePayload(
              fiscalForm, productId, fiscalCrt,
              existingProfile as unknown as Record<string, unknown> | null,
              fiscalReviewed ? authData.user?.id || null : null,
            ),
            { onConflict: 'product_id' },
          )
        if (fiscalError) {
          onSaved()
          setError(`Produto salvo, mas a parte fiscal não foi salva: ${fiscalError.message}`)
          return
        }
      }
      // Foto do produto: sobe para o bucket da loja e grava a URL pública.
      // Falha aqui não desfaz o produto; avisa e mantém o cadastro aberto.
      if (removeImage && product?.image_url) {
        const oldPath = productImagePathFromUrl(product.image_url)
        if (oldPath) {
          const { error: removeError } = await supabase.storage
            .from(PRODUCT_IMAGE_BUCKET).remove([oldPath])
          if (removeError) {
            onSaved()
            setError(`Produto salvo, mas a foto antiga não foi apagada do armazenamento: ${removeError.message}`)
            return
          }
        }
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
        // Troca de foto: apaga a antiga se o caminho mudou (extensao
        // diferente deixava arquivo orfao no bucket para sempre).
        const oldPath = product?.image_url ? productImagePathFromUrl(product.image_url) : null
        if (oldPath && oldPath !== path) {
          const { error: removeOldError } = await supabase.storage
            .from(PRODUCT_IMAGE_BUCKET).remove([oldPath])
          if (removeOldError) {
            onSaved()
            setError(`Produto e foto nova salvos, mas a foto antiga não foi apagada: ${removeOldError.message}`)
            return
          }
        }
      }
      const stockValue = parseLooseNumber(form.stock)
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
      // Catalogo da loja aprende com o cadastro (sem preco). Falha aqui
      // nao desfaz o produto salvo.
      if (form.barcode.trim()) {
        await supabase.rpc('remember_product_in_catalog', { p_product_id: productId })
      }
      onSaved()
      close()
    } catch (saveError) {
      setError(saveError instanceof Error
        ? productSaveErrorMessage(saveError.message)
        : 'Não foi possível salvar o produto.')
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
            <label>Código de barras<span className="barcode-lookup"><input value={form.barcode} onChange={e => setForm({...form, barcode:e.target.value})} placeholder="Bipe ou digite o EAN" /><button type="button" className="secondary-button barcode-lookup-button" disabled={catalogSearching} onClick={() => void lookupCatalog()} title="Buscar no catálogo de produtos" aria-label="Buscar no catálogo de produtos"><Search size={15}/>{catalogSearching ? 'Buscando...' : 'Buscar'}</button></span>{catalogFeedback && <small className="catalog-feedback" role="status">{catalogFeedback}</small>}</label>
            <label>Categoria<select value={form.category || 'Outros'} onChange={e => setForm({...form, category:e.target.value})}>{['Bebidas','Alimentos','Limpeza','Higiene','Escolar','Outros',...(form.category && !['Bebidas','Alimentos','Limpeza','Higiene','Escolar','Outros'].includes(form.category) ? [form.category] : [])].map(c => <option key={c} value={c}>{c}</option>)}</select></label>
            <label>Marca<input value={form.brand} onChange={e => setForm({...form, brand:e.target.value})} /></label>
            <label>Unidade<select value={form.is_weighed ? 'KG' : form.unit} disabled={form.is_weighed} onChange={e => setForm({...form, unit:e.target.value})}><option value="UN">Unidade</option><option value="KG">Quilograma</option><option value="LT">Litro</option><option value="CX">Caixa</option></select></label>
            <label>Preço de custo (opcional)<input inputMode="decimal" value={form.cost_price} onChange={e => setForm({...form, cost_price:e.target.value})} placeholder="Ex.: 5,00" /></label>
            <label>Preço de venda<input inputMode="decimal" value={form.sale_price} onChange={e => setForm({...form, sale_price:e.target.value})} placeholder="Ex.: 8,00" /></label>
            <label>{product ? 'Estoque atual na loja' : 'Estoque inicial (já existe na loja)'}<input inputMode="decimal" value={form.stock} onChange={e => setForm({...form, stock:e.target.value})} placeholder="Ex.: 9" /><FiscalFieldCheck check={productStockError(form.stock, form.minimum_stock) ? { ok: false, message: productStockError(form.stock, form.minimum_stock) } : { ok: true, message: `Estoque que será salvo: ${parseLooseNumber(form.stock).toLocaleString('pt-BR')}.` }} /></label>
            <label>Estoque mínimo<input inputMode="decimal" value={form.minimum_stock} onChange={e => setForm({...form, minimum_stock:e.target.value})} placeholder="0" /></label>
            <label>Status<select value={form.status} onChange={e => setForm({...form, status:e.target.value as 'active'|'inactive'})}><option value="active">Ativo</option><option value="inactive">Inativo</option></select></label>
            <label className="check-label wide"><input type="checkbox" checked={form.is_weighed} onChange={e => setForm({...form, is_weighed:e.target.checked})}/> Produto vendido por peso</label>
            <label className="wide">Descrição<textarea value={form.description} onChange={e => setForm({...form, description:e.target.value})}/></label>
            <fieldset className="wide product-fiscal-fields">
              <legend>Parte fiscal (opcional para cadastrar)</legend>
              <p>
                Só nome e preço de venda já cadastram o produto e ele vende no PDV.
                Preencha o fiscal quando tiver os dados do contador: ele fica salvo
                como <strong>não confirmado</strong>, serve para testar a NFC-e em
                homologação e a confirmação do contador é feita na tela Perfil
                Tributário. Produção só emite com perfil confirmado.
                {fiscalConfirmed && ' Este produto já tem perfil confirmado; alterar qualquer campo fiscal aqui derruba a confirmação.'}
              </p>
              {!fiscalCrtLoaded && (
                <small className="fiscal-field-error" role="alert">
                  {fiscalCrtError || 'Carregando o CRT da loja... a parte fiscal só salva depois disso.'}
                </small>
              )}
              <button type="button" className="secondary-button" disabled={!fiscalCrtLoaded} onClick={() => setFiscalForm(current => simplesNacionalFiscalSuggestion(current))}>
                Preencher padrão Simples Nacional (conferir com o contador)
              </button>
              <label className="check-label wide">
                <input type="checkbox" checked={fiscalReviewed}
                  disabled={!fiscalCrtLoaded || fiscalMissingForReview.length > 0}
                  onChange={e => setFiscalReviewed(e.target.checked)} />
                Já revisado pelo contador ou responsável fiscal
              </label>
              {fiscalMissingForReview.length > 0
                ? <small>Para marcar a revisão, complete: {fiscalMissingForReview.join(', ')}.</small>
                : <small>{fiscalReviewed
                    ? 'Ao salvar, a confirmação fica registrada em seu nome e a produção libera este produto.'
                    : 'Sem marcar, o perfil fica não confirmado e a produção não emite este produto.'}</small>}
              <button type="button" className="secondary-button" onClick={() => { if (window.confirm('A confirmação também pode ser feita na tela Perfil Tributário. Salve o produto antes: alterações não salvas serão perdidas. Continuar?')) onOpenTaxReview() }}>
                Abrir Perfil Tributário
              </button>
              <div className="form-grid">
                <label>NCM<input inputMode="numeric" maxLength={8} value={fiscalForm.ncm} onChange={e => setFiscalForm({...fiscalForm, ncm: onlyDigits(e.target.value)})} placeholder="8 números" /><FiscalFieldCheck check={checkNcm(fiscalForm.ncm)} /></label>
                <label>CFOP<input inputMode="numeric" maxLength={4} value={fiscalForm.cfop} onChange={e => setFiscalForm({...fiscalForm, cfop: onlyDigits(e.target.value)})} placeholder="5102" /><FiscalFieldCheck check={checkCfop(fiscalForm.cfop)} /></label>
                <label>Origem da mercadoria
                  <select value={fiscalForm.origin} onChange={e => setFiscalForm({...fiscalForm, origin: e.target.value})}>
                    <option value="">Não informado</option>
                    <option value="0">0 — Nacional</option>
                    <option value="1">1 — Importação direta</option>
                    <option value="2">2 — Importada adquirida no mercado interno</option>
                    <option value="3">3 — Nacional com conteúdo importado acima de 40% até 70%</option>
                    <option value="4">4 — Nacional conforme Processo Produtivo Básico</option>
                    <option value="5">5 — Nacional com conteúdo importado até 40%</option>
                    <option value="6">6 — Importação direta sem similar nacional</option>
                    <option value="7">7 — Importada no mercado interno sem similar nacional</option>
                    <option value="8">8 — Nacional com conteúdo importado acima de 70%</option>
                  </select>
                </label>
                <label>{fiscalCrt === '1' ? 'CSOSN (ICMS Simples Nacional)' : 'CST ICMS'}
                  <select value={fiscalForm.icmsCode} onChange={e => setFiscalForm({...fiscalForm, icmsCode: e.target.value})}>
                    <option value="">Não informado</option>
                    {(fiscalCrt === '1' ? icmsCsosnCodes : icmsCstCodes).map(code => <option value={code} key={code}>{code}</option>)}
                  </select>
                </label>
                {['101', '900', '00', '20'].includes(fiscalForm.icmsCode) && (
                  <label>{fiscalForm.icmsCode === '101' ? 'Alíquota de crédito do Simples (%)' : 'Alíquota ICMS (%)'}<input inputMode="decimal" value={fiscalForm.icmsRate} onChange={e => setFiscalForm({...fiscalForm, icmsRate: e.target.value})} placeholder="Ex.: 1,25" /><FiscalFieldCheck check={checkFiscalRate(fiscalForm.icmsRate, 'Alíquota ICMS')} /></label>
                )}
                <label>CST PIS
                  <select value={fiscalForm.pisCst} onChange={e => setFiscalForm({...fiscalForm, pisCst: e.target.value})}>
                    <option value="">Não informado</option>
                    {pisCofinsCstCodes.map(code => <option value={code} key={code}>{code}</option>)}
                  </select>
                </label>
                {fiscalForm.pisCst && !noTaxPisCofinsCodes.has(fiscalForm.pisCst) && fiscalForm.pisCst !== '03' && (
                  <label>Alíquota PIS (%)<input inputMode="decimal" value={fiscalForm.pisRate} onChange={e => setFiscalForm({...fiscalForm, pisRate: e.target.value})} placeholder="Ex.: 0,65" /><FiscalFieldCheck check={checkFiscalRate(fiscalForm.pisRate, 'Alíquota PIS')} /></label>
                )}
                <label>CST COFINS
                  <select value={fiscalForm.cofinsCst} onChange={e => setFiscalForm({...fiscalForm, cofinsCst: e.target.value})}>
                    <option value="">Não informado</option>
                    {pisCofinsCstCodes.map(code => <option value={code} key={code}>{code}</option>)}
                  </select>
                </label>
                {fiscalForm.cofinsCst && !noTaxPisCofinsCodes.has(fiscalForm.cofinsCst) && fiscalForm.cofinsCst !== '03' && (
                  <label>Alíquota COFINS (%)<input inputMode="decimal" value={fiscalForm.cofinsRate} onChange={e => setFiscalForm({...fiscalForm, cofinsRate: e.target.value})} placeholder="Ex.: 3,00" /><FiscalFieldCheck check={checkFiscalRate(fiscalForm.cofinsRate, 'Alíquota COFINS')} /></label>
                )}
                <label>CEST é aplicável?
                  <select value={fiscalForm.cestApplicable} onChange={e => setFiscalForm({...fiscalForm, cestApplicable: e.target.value as ProductFiscalForm['cestApplicable'], cest: e.target.value === 'no' ? '' : fiscalForm.cest})}>
                    <option value="">A confirmar com o contador</option>
                    <option value="yes">Sim, aplicável</option>
                    <option value="no">Não aplicável</option>
                  </select>
                </label>
                <label>CEST<input inputMode="numeric" maxLength={7} disabled={fiscalForm.cestApplicable === 'no'} value={fiscalForm.cest} onChange={e => setFiscalForm({...fiscalForm, cest: onlyDigits(e.target.value)})} placeholder="7 números" /><FiscalFieldCheck check={checkCest(fiscalForm.cest, fiscalForm.cestApplicable)} /></label>
              </div>
              <small>Sem fornecedor e sem nota também cadastra: a parte fiscal pode ficar para depois, com o contador.</small>
            </fieldset>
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
          {error && <div className="auth-message" role="alert">{error}</div>}
          <button className="auth-submit" disabled={saving}>{saving ? 'Salvando...' : 'Salvar produto'}</button>
        </form>
      </div>
    </div>
  )
}

function Products({ openImport, onOpenTaxReview, role }: { openImport: () => void; onOpenTaxReview: () => void; role: string | null }) {
  const canManageProducts = role === 'owner' || role === 'manager'
  const [query, setQuery] = useState('')
  const [productFilter, setProductFilter] = useState<'all' | 'active' | 'inactive' | 'low_stock'>('all')
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<Product | null | undefined>(undefined)

  async function load() {
    if (!supabase) return
    const { data, error: requestError } = await fetchAllPages<Product>((from, to) =>
      supabase!
        .from('products')
        .select('*,categories!products_category_id_fkey(name),brands!products_brand_id_fkey(name),product_nfe_sales_profiles(*)')
        .order('name')
        .order('id')
        .range(from, to) as PromiseLike<{ data: Product[] | null; error: { message: string } | null }>)
    if (requestError) setError(friendlyDbErrorMessage(requestError, 'Não foi possível carregar os produtos agora. Tente de novo.'))
    setProducts(data)
    setLoading(false)
  }

  useEffect(() => {
    if (supabase) void load()
  }, [])
  const filtered = useMemo(() => products.filter(p =>
    normalizeForSearch(p.name).includes(normalizeForSearch(query)) ||
    (p.barcode || '').includes(query) ||
    normalizeForSearch(p.categories?.name || '').includes(normalizeForSearch(query))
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
      const { data: createdItems } = await fetchAllPages<{ product_id: string; note_id: string }>((from, to) =>
        supabase!.from('incoming_nfe_items')
          .select('id,product_id,note_id')
          .eq('match_via', 'created')
          .not('product_id', 'is', null)
          .order('id')
          .range(from, to) as PromiseLike<{ data: Array<{ product_id: string; note_id: string }> | null; error: { message: string } | null }>)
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
          icmsCreditRate: rate(icms.aliquotaCreditoSN),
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
          fiscalOrigin: profile?.origin || '',
          imageUrl: product.image_url || '',
          sourceRow: 0,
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
    if (!supabase || !window.confirm(productRemovalConfirmMessage(product.name, product.status))) return
    setError('')
    setNotice('')
    // O banco decide: sem histórico exclui de vez; com histórico inativa
    // (some do PDV, histórico guardado). Nunca mostra erro cru de FK.
    const { data, error: requestError } = await supabase.rpc('remove_product', { p_product_id: product.id })
    if (requestError) {
      setError(friendlyDbErrorMessage(requestError, 'Não foi possível excluir o produto agora. Tente de novo.'))
      return
    }
    const action = parseProductRemovalResult(data)
    if (!action) {
      setError('Não foi possível confirmar a exclusão. Atualize a lista e confira o produto.')
      refreshProducts()
      return
    }
    setNotice(productRemovalSuccessMessage(product.name, action))
    refreshProducts()
  }

  return (
    <div className="products-grid">
      <section className="panel product-table-panel">
        <div className="product-title"><div><h1>Produtos</h1><p>Gerenciamento de produtos da loja</p></div><button className="new-product" disabled={!canManageProducts} title={canManageProducts ? undefined : 'Somente proprietário ou gerente cadastra produto'} onClick={() => setEditing(null)}><Plus size={16}/> Novo Produto <ChevronDown size={13}/></button></div>
        {!canManageProducts && <div className="auth-message import-result" role="status">Você está como operador: pode consultar os produtos, mas cadastrar, editar, excluir e importar é só com proprietário ou gerente.</div>}
        <div className="table-tools"><label><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar por nome, código ou categoria..."/></label><select className="filter" aria-label="Filtrar produtos" value={productFilter} onChange={event => {
          const value = event.target.value
          if (value === 'all' || value === 'active' || value === 'inactive' || value === 'low_stock') setProductFilter(value)
        }}><option value="all">Todos</option><option value="active">Ativos</option><option value="inactive">Inativos</option><option value="low_stock">Estoque baixo</option></select></div>
        {error && <div className="auth-message table-error" role="alert">{error}</div>}
        {notice && <div className="auth-message table-error import-result" role="status">{notice}</div>}
        {loading ? <div className="table-empty">Carregando produtos...</div> : (
          <table><thead><tr><th>Código</th><th>Produto</th><th>Categoria</th><th>Unidade</th><th>Preço Venda</th><th>Estoque</th><th>Status</th><th>Ações</th></tr></thead><tbody>{filtered.map(p => <tr key={p.id}><td>{p.barcode || '-'}</td><td><span className="product-name-cell"><ProductThumbnail imageUrl={p.image_url} name={p.name} category={p.categories?.name || ''}/><span>{p.name}</span></span></td><td>{p.categories?.name || '-'}</td><td>{p.unit}</td><td>{p.sale_price.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td><td>{Number(p.stock).toLocaleString('pt-BR')}</td><td><span className={`status ${p.status === 'inactive' ? 'low' : 'active'}`}>{p.status === 'inactive' ? 'Inativo' : 'Ativo'}</span></td><td><button className="table-action" disabled={!canManageProducts} title={canManageProducts ? 'Editar produto' : 'Somente proprietário ou gerente edita produto'} aria-label={`Editar ${p.name}`} onClick={() => setEditing(p)}><Edit3 size={15}/></button><button className="table-action danger" disabled={!canManageProducts} title={canManageProducts ? 'Excluir produto' : 'Somente proprietário ou gerente exclui produto'} aria-label={`Excluir ${p.name}`} onClick={() => void removeProduct(p)}><Trash2 size={15}/></button></td></tr>)}</tbody></table>
        )}
        {!loading && filtered.length === 0 && (products.length === 0
          ? <div className="table-empty">Nenhum produto cadastrado ainda. Clique em <strong>Novo Produto</strong> para cadastrar o primeiro, importe uma planilha ao lado, ou traga os produtos pela nota de entrada em Compras.</div>
          : <div className="table-empty">Nenhum produto encontrado para esta busca ou filtro.</div>)}
        <div className="table-footer"><span>{filtered.length} produto(s)</span></div>
      </section>
      <section className="panel import-panel"><div className="import-title"><h1>Importar Produtos</h1><p>Importe produtos em massa via Excel ou CSV</p></div><button className="dropzone" disabled={!canManageProducts} title={canManageProducts ? undefined : 'Somente proprietário ou gerente importa produtos'} onClick={openImport}><CloudUpload size={52} strokeWidth={1.4}/><strong>Arraste sua planilha aqui</strong><span>ou clique para selecionar</span><small>XLSX ou CSV • Máx. 10MB</small></button><button className="template" onClick={() => void exportProductsCsv()}><Download size={14}/> Exportar planilha CSV de produtos</button><button className="template" onClick={() => downloadTemplate()}><Download size={14}/> Baixar modelo CSV</button><p className="import-note">A planilha acumula todos os produtos, inclusive os criados das notas de entrada. Importar de volta cadastra e atualiza sem mexer no preço de venda de quem já existe.</p><div className="import-footer"><button disabled={!canManageProducts} title={canManageProducts ? undefined : 'Somente proprietário ou gerente importa produtos'} onClick={openImport}>Importar <ChevronRight size={15}/></button></div></section>
      {editing !== undefined && <ProductModal product={editing} close={() => setEditing(undefined)} onSaved={refreshProducts} onOpenTaxReview={onOpenTaxReview} />}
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
    normalizeForSearch(product.name).includes(normalizeForSearch(search))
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
        supabase!.from('store_members').select('role').eq('store_id', storeId).eq('user_id', (await supabase!.auth.getUser()).data.user?.id || '').maybeSingle(),
        supabase!.from('stores').select('tax_regime').eq('id', storeId).maybeSingle(),
        supabase!.from('fiscal_configurations').select('nfe_crt').eq('store_id', storeId).maybeSingle(),
        fetchAllPages<NfeFiscalProduct>((from, to) => supabase!
          .from('products')
          .select('id,name,status,product_nfe_sales_profiles(*)')
          .eq('store_id', storeId)
          .order('name')
          .order('id')
          .range(from, to) as PromiseLike<{ data: NfeFiscalProduct[] | null; error: { message: string } | null }>),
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
      const usesCsosn = crt === '1'
      // CSOSN 101 tambem precisa de aliquota (pCredSN): sem o campo na
      // tela, o perfil nunca confirmava.
      const needsRate = (usesCsosn && ['900', '101'].includes(code)) ||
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
      if (form.icmsCode && !new RegExp(`^\\d{${crt === '1' ? 3 : 2}}$`).test(form.icmsCode)) {
        throw new Error(crt === '1'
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

      const usesCsosn = crt === '1'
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
  const icmsCodeLabel = crt === '1' ? 'CSOSN' : 'CST ICMS'
  const icmsRateNeeded = (crt === '1')
    ? ['900', '101'].includes(form.icmsCode)
    : ['00', '20'].includes(form.icmsCode)

  return (
    <>
      <div className="title-row">
        <div><span className="title-icon"><Receipt size={21}/></span><div><h1>Perfil Tributário de Venda</h1><p>Dados independentes das notas de compra</p></div></div>
        <button className="period" onClick={onOpenIssuerSettings}>Configurar emitente e CRT</button>
      </div>
      <section className="panel nfe-profile-summary">
        <strong>{profileCount} de {activeProducts.length} produto(s) ativo(s) prontos para NFC-e modelo 65</strong>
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
                <div><h2>{selectedProduct.name}</h2><p>{selectedMissingFields.length ? 'Pendências antes de emitir a NFC-e:' : 'Perfil fiscal confirmado.'}</p></div>
                <span className={selectedMissingFields.length ? 'pending' : 'ready'}>{selectedMissingFields.length ? `${selectedMissingFields.length} pendência(s)` : 'Pronto'}</span>
              </div>
              {selectedMissingFields.length > 0 && <ul className="nfe-profile-pending">{selectedMissingFields.map(field => <li key={field}>{field}</li>)}</ul>}
              <p className="nfe-profile-note">Preencha somente códigos, alíquotas e tratamentos confirmados pelo contador ou responsável fiscal. Salvar informações incompletas é permitido; emitir NFC-e em produção com pendência não é.</p>
              <div className="form-grid">
                <label>NCM<input value={form.ncm} maxLength={8} onChange={event => updateForm('ncm', onlyDigits(event.target.value))} placeholder="8 dígitos" /><FiscalFieldCheck check={checkNcm(form.ncm)} /></label>
                <label>CFOP<input value={form.cfop} maxLength={4} onChange={event => updateForm('cfop', onlyDigits(event.target.value))} placeholder="4 dígitos, conforme operação" /><FiscalFieldCheck check={checkCfop(form.cfop)} /></label>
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
                <label>CEST<input value={form.cest} maxLength={7} disabled={form.cestApplicable === 'no'} onChange={event => updateForm('cest', onlyDigits(event.target.value))} placeholder="7 dígitos, quando aplicável" /><FiscalFieldCheck check={checkCest(form.cest, form.cestApplicable)} /></label>
                <fieldset className="nfe-profile-tax-group wide">
                  <legend>ICMS — {crt === '1' ? 'Simples Nacional' : crt === '2' || crt === '3' ? 'CST (CRT 2/3)' : 'selecione o CRT do emitente'}</legend>
                  <div className="form-grid">
                    <label>{icmsCodeLabel} (conforme CRT)
                      <select value={form.icmsCode} disabled={!['1', '2', '3'].includes(crt)} onChange={event => updateForm('icmsCode', event.target.value)}>
                        <option value="">Não informado</option>
                        {(crt === '1' ? icmsCsosnCodes : icmsCstCodes).map(code => <option value={code} key={code}>{code}</option>)}
                      </select>
                    </label>
                    {icmsRateNeeded && <label>{form.icmsCode === '101' ? 'Alíquota de crédito do Simples — pCredSN (%)' : 'Alíquota ICMS (%)'}<input type="number" min="0" max="100" step="0.0001" value={form.icmsRate} onChange={event => updateForm('icmsRate', event.target.value)} /><FiscalFieldCheck check={checkFiscalRate(form.icmsRate, 'Alíquota ICMS')} /></label>}
                    {['20', '900'].includes(form.icmsCode) && <label>Redução da base (%)<input type="number" min="0" max="100" step="0.0001" value={form.icmsReduction} onChange={event => updateForm('icmsReduction', event.target.value)} /></label>}
                  </div>
                  <small>CRT 1 usa CSOSN; CRT 2 e 3 usam CST. CSOSN 101/201/202/203 não é permitido na NFC-e. O gerador atual só calcula alguns códigos. Códigos não suportados permanecem pendentes.</small>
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
                <h3>Histórico de alterações fiscais (últimas 10)</h3>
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
      const { data, error: requestError } = await fetchAllPages<Supplier>((from, to) =>
        client.from('suppliers')
          .select('id,store_id,name,document,email,phone,notes,is_active')
          .order('name')
          .order('id')
          .range(from, to) as PromiseLike<{ data: Supplier[] | null; error: { message: string } | null }>)
      if (requestError) throw new Error(friendlyDbErrorMessage(requestError, 'Não foi possível carregar fornecedores.'))
      setError('')
      setSuppliers((data || []) as Supplier[])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar fornecedores.')
      setStoreId('')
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
    if (!supabase) return
    if (!storeId) {
      setError('A loja desta conta ainda não foi identificada; recarregue a tela antes de salvar o fornecedor. Nada foi salvo.')
      return
    }
    if (saving) return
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
      ? await supabase.from('suppliers').update(values).eq('id', editing.id).select('id')
      : await supabase.from('suppliers').insert({ ...values, store_id: storeId }).select('id')
    if (result.error) {
      setError(/duplicate|unique/i.test(result.error.message)
        ? 'Já existe um fornecedor com este CPF/CNPJ nesta loja.'
        : friendlyDbErrorMessage(result.error, 'Não foi possível salvar o fornecedor agora. Tente de novo.'))
      setSaving(false)
      return
    }
    if (!result.data || result.data.length === 0) {
      setError('Nada foi salvo: sem permissão para alterar fornecedores com este usuário. Entre com a conta do proprietário ou gerente.')
      setSaving(false)
      return
    }
    setFormOpen(false)
    setSaving(false)
    await load()
  }

  async function toggleActive(supplier: Supplier) {
    if (!supabase) return
    const { data, error: requestError } = await supabase.from('suppliers')
      .update({ is_active: !supplier.is_active }).eq('id', supplier.id).select('id')
    if (requestError) setError(friendlyDbErrorMessage(requestError, 'Não foi possível alterar o fornecedor agora. Tente de novo.'))
    else if (!data || data.length === 0) {
      setError('Nada foi alterado: sem permissão para alterar fornecedores com este usuário.')
    } else await load()
  }

  const searchDigits = onlyDigits(search)
  const filtered = suppliers.filter(supplier =>
    normalizeForSearch(supplier.name).includes(normalizeForSearch(search)) ||
    (searchDigits.length > 0 && (supplier.document || '').includes(searchDigits)),
  )

  return <>
    <div className="title-row">
      <div><span className="title-icon"><Building2 size={21}/></span><div><h1>Fornecedores</h1><p>Cadastro e contato dos fornecedores</p></div></div>
      <button className="new-product" onClick={startCreate}><Plus size={16}/> Novo fornecedor</button>
    </div>
    <section className="panel business-panel">
      <div className="table-tools"><label><Search size={15}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar por nome ou CPF/CNPJ"/></label></div>
      {error && <div className="auth-message table-error" role="alert">{error}</div>}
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
          {error && <div className="auth-message" role="alert">{error}</div>}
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
  const [justification, setJustification] = useState('')
  const [matches, setMatches] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [loadingDfe, setLoadingDfe] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function loadDfe() {
    if (!supabase) return
    setLoadingDfe(true)
    try {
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
      fetchAllPages<{ id: string; name: string; barcode: string | null }>((from, to) =>
        supabase!.from('products').select('id,name,barcode').eq('status', 'active')
          .order('name').order('id').range(from, to) as PromiseLike<{ data: Array<{ id: string; name: string; barcode: string | null }> | null; error: { message: string } | null }>),
      // Paginados (bug 2): sem isso truncava em 1.000 e o casamento
      // automatico de produtos falhava em silencio em loja grande.
      fetchAllPages<{ supplier_id: string; supplier_code: string; product_id: string }>((from, to) =>
        supabase!.from('supplier_product_links')
          .select('supplier_id,supplier_code,product_id')
          .order('supplier_id').order('supplier_code').order('product_id')
          .range(from, to) as PromiseLike<{ data: Array<{ supplier_id: string; supplier_code: string; product_id: string }> | null; error: { message: string } | null }>),
      fetchAllPages<Supplier>((from, to) =>
        supabase!.from('suppliers').select('id,store_id,name,document,email,phone,notes,is_active')
          .order('name').order('id')
          .range(from, to) as PromiseLike<{ data: Supplier[] | null; error: { message: string } | null }>),
    ])
    const loadError = notesResult.error || stateResult.error || productsResult.error ||
      linksResult.error || suppliersResult.error
    if (loadError) {
      setError(notesResult.error
        ? 'Aplique a migration da Fase 2 (202612260011) para habilitar a entrada automática DF-e.'
        : `Não foi possível carregar todos os dados de Compras (${loadError.message}). ` +
          'Não confirme entradas até recarregar a tela, para não cadastrar produto duplicado.')
      return
    }
    const loadedNotes = (notesResult.data || []) as IncomingNote[]
    setNotes(loadedNotes)
    setSyncState((stateResult.data || null) as DfeSyncState | null)
    setProducts((productsResult.data || []) as typeof products)
    setLinks((linksResult.data || []) as typeof links)
    setSuppliers((suppliersResult.data || []) as Supplier[])
    if (loadedNotes.length) {
      const { data: loadedItems, error: itemsError } = await fetchAllPages<IncomingItem>((from, to) =>
        supabase!.from('incoming_nfe_items')
          .select('id,note_id,item_number,supplier_code,ean,description,ncm,cest,unit,quantity,unit_cost,total,product_id')
          .in('note_id', loadedNotes.map(note => note.id))
          .order('note_id').order('item_number').order('id')
          .range(from, to) as PromiseLike<{ data: IncomingItem[] | null; error: { message: string } | null }>)
      if (itemsError) {
        setError(`Não foi possível carregar os itens das notas (${itemsError.message}). Recarregue a tela antes de confirmar entradas.`)
        return
      }
      setItems((loadedItems || []) as IncomingItem[])
    } else {
      setItems([])
    }
    } finally {
      setLoadingDfe(false)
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
    const nextAllowed = syncState?.next_allowed_at
      ? new Date(syncState.next_allowed_at).getTime() : 0
    if (nextAllowed > Date.now()) {
      setError(
        'A SEFAZ limita a busca de notas: a próxima busca só é permitida a partir de ' +
        `${new Date(nextAllowed).toLocaleString('pt-BR')}. Buscar antes pode bloquear o CNPJ por consumo indevido.`,
      )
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
        if (result.temMais && result.ultNSU === lastNsu) {
          throw new Error('A SEFAZ retornou a mesma página sem avançar o NSU; busca interrompida para não gerar consumo indevido. Tente de novo mais tarde.')
        }
        lastNsu = result.ultNSU
        hasMore = result.temMais
        if (result.cStat === '137') {
          setMessage(String(result.message || 'Nenhuma nota nova na SEFAZ.'))
          break
        }
        if (hasMore) await new Promise(resolve => window.setTimeout(resolve, 1000))
      } while (hasMore && pages < 10)
      if (hasMore) {
        setMessage(`${imported} documento(s) recebido(s) e ainda há mais notas na SEFAZ. Clique em buscar de novo para continuar.`)
      } else if (imported > 0) {
        setMessage(`${imported} documento(s) novo(s) recebido(s). Confira as notas pendentes abaixo.`)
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
  const searchNotesRef = useRef(searchNotes)
  searchNotesRef.current = searchNotes
  useEffect(() => {
    if (!autoSync) return
    const timer = window.setInterval(() => { void searchNotesRef.current() }, 65 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [autoSync])

  async function manifest(note: IncomingNote, type: string) {
    if (!supabase || busy) return
    if (environment === 'producao' && !productionConfirmed) {
      setError('Confirme a operação em produção antes de manifestar.')
      return
    }
    // Justificativa em campo da propria tela: window.prompt nao existe no
    // Electron e o clique morria sem retorno.
    const justificationText = type === 'naoRealizada' ? justification.trim() : undefined
    if (type === 'naoRealizada' &&
        (justificationText!.length < 15 || justificationText!.length > 255)) {
      setError('Operação não realizada exige justificativa de 15 a 255 caracteres no campo abaixo da nota.')
      return
    }
    if (type !== 'ciencia' && !window.confirm(manifestationConfirmMessage({
      type, issuerName: note.issuer_name, number: note.number, total: note.total,
    }))) {
      return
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
          accessKey: note.access_key, cnpj, justification: justificationText,
        }),
      })
      const result = await response.json() as Record<string, unknown>
      if (!response.ok || result.success !== true) {
        throw new Error(typeof result.error === 'string' ? result.error : 'A SEFAZ recusou a manifestação.')
      }
      // So cStat de registro (135/136) ou duplicidade do mesmo evento (573,
      // sucesso idempotente) gravam a manifestacao; outro cStat nao marca
      // a nota como manifestada.
      if (!['135', '136', '573'].includes(String(result.cStat || ''))) {
        throw new Error(
          `A SEFAZ respondeu cStat ${String(result.cStat || '—')} sem registrar a manifestação; ` +
          'a nota não foi marcada como manifestada. Tente de novo.')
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
            p_update_sync: false,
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
    const blockReason = confirmEntryBlockReason({
      documentSchema: note.document_schema,
      situation: note.situation,
      itemCount: noteItems.length,
    })
    if (blockReason) {
      setError(blockReason)
      return
    }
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
    {error && <div className="auth-message" role="alert">{error}</div>}
    {message && <div className="auth-message import-result" role="status">{message}</div>}
    <div className="form-grid business-form-grid">
      <label>Ambiente
        <select value={environment} onChange={event => setEnvironment(event.target.value as typeof environment)}>
          <option value="producao">Produção (compras reais)</option>
          <option value="homologacao">Homologação (teste)</option>
        </select>
      </label>
      {environment === 'producao' && <label className="check-label wide">
        <input type="checkbox" checked={productionConfirmed}
          onChange={event => setProductionConfirmed(event.target.checked)} />
        Confirmo buscar e manifestar notas reais da loja em produção
      </label>}
      <label className="check-label wide">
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
    <small>Mostrando as últimas 50 notas recebidas neste ambiente.</small>
    {loadingDfe
      ? <div className="table-empty" role="status">Carregando notas recebidas...</div>
      : notes.length === 0
      ? <div className="table-empty">Nenhuma nota recebida neste ambiente.</div>
      : <div className="business-table-scroll"><table>
        <thead><tr><th>Fornecedor</th><th>Nota</th><th>Emissão</th><th>Total</th><th>Status</th><th>Ações</th></tr></thead>
        <tbody>{notes.map(note => <tr key={note.id}>
          <td>{note.issuer_name || note.issuer_cnpj || '-'}</td>
          <td>{note.number || note.access_key.slice(-9)}{note.document_schema === 'resNFe' ? ' (resumo)' : ''}</td>
          <td>{note.issued_at ? new Date(note.issued_at).toLocaleDateString('pt-BR') : '-'}</td>
          <td>{note.total !== null ? formatBrl(Number(note.total)) : '-'}</td>
          <td>{statusLabel[note.status]}{note.manifestation_status ? ` • ${manifestationStatusLabel(note.manifestation_status)}` : ''}</td>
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
        {selectedNote.document_schema === 'procNFe' && <button type="button" className="auth-submit" disabled={busy || selectedNote.situation !== '1' || items.filter(item => item.note_id === selectedNote.id).length === 0}
          title={selectedNote.situation !== '1' ? 'Nota sem situação autorizada confirmada (cancelada, denegada ou desconhecida) não entra em estoque.' : items.filter(item => item.note_id === selectedNote.id).length === 0 ? 'Nota sem itens carregados: baixe o XML completo antes de dar entrada.' : undefined}
          onClick={() => void confirmEntry(selectedNote)}>
          Confirmar entrada em estoque
        </button>}
        {selectedNote.document_schema === 'procNFe' && items.filter(item => item.note_id === selectedNote.id).length === 0 &&
          <small>Esta nota está sem itens carregados. Recarregue a tela ou baixe o XML completo; sem itens, a entrada fica bloqueada para não lançar estoque errado.</small>}
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void manifest(selectedNote, 'confirmacao')}>
          Confirmar operação na SEFAZ
        </button>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void manifest(selectedNote, 'desconhecimento')}>
          Desconhecer operação
        </button>
        <label>Justificativa (só para operação não realizada)
          <input value={justification} maxLength={255}
            onChange={event => setJustification(event.target.value)}
            placeholder="15 a 255 caracteres" />
        </label>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void manifest(selectedNote, 'naoRealizada')}>
          Operação não realizada
        </button>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void setNoteStatus(selectedNote, selectedNote.status === 'ignorada' ? 'pendente' : 'ignorada')}>
          {selectedNote.status === 'ignorada' ? 'Voltar para pendente' : 'Ignorar nota'}
        </button>
      </div>}
      {selectedNote.situation === '3' &&
        <p className="business-note">Esta nota foi CANCELADA pelo fornecedor (evento de cancelamento recebido). A entrada em estoque está bloqueada.</p>}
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
  // Chave idempotente da tentativa (bug 3): repetir a mesma compra nao
  // duplica estoque; mudar qualquer dado gera chave nova.
  const purchaseAttemptRef = useRef(createAttemptKeyTracker())
  const total = roundMoney(lines.reduce((sum, line) =>
    sum + roundMoney(parseLooseNumber(line.quantity) * parseLooseNumber(line.unitCost)), 0))
  const paid = roundMoney(parseLooseNumber(paidAmount))
  const installmentTotal = roundMoney(installments.reduce((sum, installment) => sum + parseLooseNumber(installment.amount), 0))
  const balance = roundMoney(total - paid)

  async function load() {
    if (!supabase) return
    const [supplierResult, productResult, purchaseResult] = await Promise.all([
      fetchAllPages<Supplier>((from, to) => supabase!
        .from('suppliers').select('id,store_id,name,document,email,phone,notes,is_active')
        .eq('is_active', true).order('name').order('id').range(from, to) as PromiseLike<{ data: Supplier[] | null; error: { message: string } | null }>),
      fetchAllPages<PurchaseProduct>((from, to) => supabase!
        .from('products').select('id,name,unit,cost_price,stock')
        .eq('status', 'active').order('name').order('id').range(from, to) as PromiseLike<{ data: PurchaseProduct[] | null; error: { message: string } | null }>),
      supabase.from('purchases').select('id,invoice_number,total,paid_amount,received_at,suppliers(name)').order('received_at', { ascending: false }).order('id', { ascending: false }).limit(20),
    ])
    const loadError = supplierResult.error || productResult.error || purchaseResult.error
    if (loadError) setError(friendlyDbErrorMessage(loadError, 'Não foi possível carregar compras agora. Tente de novo.'))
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
    if (!supabase || saving) return
    if (!supplierId) {
      setError('Selecione um fornecedor ativo.')
      return
    }
    // NaN campo a campo: texto invalido nao vira zero nem passa batido
    // (comparacao com NaN e sempre falsa e liberava a compra).
    for (const [index, line] of lines.entries()) {
      const quantity = parseLooseNumber(line.quantity)
      const unitCost = parseLooseNumber(line.unitCost)
      if (!line.productId || !Number.isFinite(quantity) || quantity <= 0 ||
          decimalPlacesOf(line.quantity) > 3) {
        setError(`Linha ${index + 1}: quantidade inválida (maior que zero, até 3 casas decimais).`)
        return
      }
      if (!Number.isFinite(unitCost) || unitCost < 0 || decimalPlacesOf(line.unitCost) > 2) {
        setError(`Linha ${index + 1}: custo unitário inválido (zero ou positivo, até 2 casas decimais).`)
        return
      }
    }
    if (!lines.length) {
      setError('Adicione produtos com quantidade e custo válidos.')
      return
    }
    if (!Number.isFinite(paid) || paid < 0 || paid > total ||
        decimalPlacesOf(paidAmount) > 2 || (paid > 0 && !paidMethod)) {
      setError('Confira o valor e a forma de pagamento à vista.')
      return
    }
    for (const [index, item] of installments.entries()) {
      const amount = parseLooseNumber(item.amount)
      if (!item.dueDate || !Number.isFinite(amount) || amount <= 0 ||
          decimalPlacesOf(item.amount) > 2) {
        setError(`Parcela ${index + 1}: informe vencimento e valor válido (maior que zero, até 2 casas).`)
        return
      }
    }
    if (roundMoney(installmentTotal) !== balance) {
      setError('A soma dos vencimentos precisa ser igual ao saldo pendente da compra.')
      return
    }
    setSaving(true)
    setError('')
    setMessage('')
    const purchasePayload = {
      p_supplier_id: supplierId,
      p_items: lines.map(line => ({
        product_id: line.productId,
        quantity: parseLooseNumber(line.quantity),
        unit_cost: parseLooseNumber(line.unitCost),
      })),
      p_installments: installments.map(item => ({
        due_date: item.dueDate,
        amount: parseLooseNumber(item.amount),
      })),
      p_paid_amount: paid,
      p_paid_method: paid > 0 ? paidMethod : null,
      p_invoice_number: invoiceNumber.trim() || null,
      p_notes: notes.trim() || null,
    }
    const { error: requestError } = await supabase.rpc('receive_purchase', {
      p_idempotency_key: purchaseAttemptRef.current.keyFor(JSON.stringify(purchasePayload)),
      ...purchasePayload,
    })
    if (requestError) {
      setError(/duplicate|unique|ja existe|já existe/i.test(requestError.message)
        ? 'Esta nota já foi registrada para este fornecedor (número de nota duplicado). Confira em Compras recentes antes de lançar de novo.'
        : friendlyDbErrorMessage(requestError, 'Não foi possível registrar a compra agora. Tente de novo.'))
      setSaving(false)
      return
    }
    purchaseAttemptRef.current.clear()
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
      {error && <div className="auth-message" role="alert">{error}</div>}
      {message && <div className="auth-message import-result" role="status">{message}</div>}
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
              <label>Quantidade ({product?.unit || 'UN'})<input inputMode="decimal" value={line.quantity} onChange={event => updateLine(index, { quantity: event.target.value })} required/></label>
              <label>Custo unitário<input inputMode="decimal" value={line.unitCost} onChange={event => updateLine(index, { unitCost: event.target.value })} required/></label>
              <strong>{formatBrl(roundMoney(parseLooseNumber(line.quantity) * parseLooseNumber(line.unitCost)))}</strong>
              <button type="button" className="table-action danger" aria-label="Remover produto" onClick={() => setLines(lines.filter((_, lineIndex) => lineIndex !== index))}><Trash2 size={16}/></button>
            </div>
          })}
          {lines.length === 0 && <div className="table-empty">Adicione os itens que foram recebidos.</div>}
        </div>
        <div className="form-grid business-form-grid">
          <label>Valor pago agora<input inputMode="decimal" value={paidAmount} onChange={event => setPaidAmount(event.target.value)}/></label>
          <label>Forma de pagamento<select value={paidMethod} onChange={event => setPaidMethod(event.target.value)}><option value="">Não pago agora</option><option value="cash">Dinheiro</option><option value="pix">Pix</option><option value="debit">Débito</option><option value="credit">Crédito</option><option value="transfer">Transferência</option><option value="other">Outro</option></select></label>
          <label className="wide">Observações<input value={notes} onChange={event => setNotes(event.target.value)} maxLength={1000}/></label>
        </div>
        <div className="purchase-lines">
          <div className="purchase-lines-heading"><strong>Vencimentos do saldo ({formatBrl(balance)})</strong><button type="button" className="secondary-button" onClick={() => setInstallments([...installments, { dueDate: '', amount: '' }])} disabled={balance <= 0}><Plus size={14}/> Adicionar vencimento</button></div>
          {installments.map((installment, index) => <div className="installment-line" key={index}>
            <label>Vencimento<input disabled={saving} type="date" value={installment.dueDate} onChange={event => setInstallments(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, dueDate: event.target.value } : item))} required/></label>
            <label>Valor<input disabled={saving} inputMode="decimal" value={installment.amount} onChange={event => setInstallments(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, amount: event.target.value } : item))} required/></label>
            <button type="button" className="table-action danger" aria-label="Remover vencimento" onClick={() => setInstallments(installments.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={16}/></button>
          </div>)}
          <small className={installmentTotal === balance ? 'amount-match' : 'amount-mismatch'}>Parcelado: {formatBrl(installmentTotal)} {installmentTotal === balance ? '✓' : `• diferença ${formatBrl(roundMoney(balance - installmentTotal))}`}</small>
        </div>
        <div className="purchase-submit-row"><strong>Total: {formatBrl(total)}</strong><button className="auth-submit" disabled={saving || !lines.length}>{saving ? 'Registrando...' : 'Confirmar recebimento integral'}</button></div>
      </form>
    </section>
    <section className="panel business-panel purchase-history">
      <div className="panel-head"><h2>Compras recentes (últimas 20)</h2></div>
      {loading ? <div className="table-empty">Carregando compras...</div> : <div className="business-table-scroll"><table><thead><tr><th>Data</th><th>Fornecedor</th><th>Nota</th><th>Total</th><th>Pago</th><th>Em aberto</th></tr></thead><tbody>
        {purchases.map(purchase => <tr key={purchase.id}><td>{new Date(purchase.received_at).toLocaleString('pt-BR')}</td><td>{purchase.suppliers?.name || '-'}</td><td>{purchase.invoice_number || '-'}</td><td>{formatBrl(Number(purchase.total))}</td><td>{formatBrl(Number(purchase.paid_amount))}</td><td>{formatBrl(Number(purchase.total) - Number(purchase.paid_amount))}</td></tr>)}
      </tbody></table></div>}
      {!loading && purchases.length === 0 && <div className="table-empty">Nenhuma compra registrada ainda. Registre a primeira compra manual acima ou busque as notas de entrada da SEFAZ na seção de notas recebidas.</div>}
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
    // Pendentes TODAS (paginadas, desempate id); pagas so as 50 recentes.
    // Antes, pagas antigas ocupavam as 1.000 linhas do PostgREST e
    // truncavam pendentes em silencio.
    const payableSelect = 'id,due_date,amount,paid_amount,status,purchases(invoice_number,suppliers(name))'
    const receivableSelect = 'id,due_date,amount,paid_amount,status,installment_number,customers(name),sales(number)'
    const [payablesPending, payablesPaid, receivablesPending, receivablesPaid] =
      await Promise.all([
        fetchAllPages<PayableRow>((from, to) => supabase!
          .from('accounts_payable').select(payableSelect).eq('status', 'pending')
          .order('due_date').order('id').range(from, to) as PromiseLike<{ data: PayableRow[] | null; error: { message: string } | null }>),
        supabase.from('accounts_payable').select(payableSelect).eq('status', 'paid')
          .order('due_date', { ascending: false }).order('id', { ascending: false }).limit(50),
        fetchAllPages<ReceivableRow>((from, to) => supabase!
          .from('accounts_receivable').select(receivableSelect).eq('status', 'pending')
          .order('due_date').order('id').range(from, to) as PromiseLike<{ data: ReceivableRow[] | null; error: { message: string } | null }>),
        supabase.from('accounts_receivable').select(receivableSelect).eq('status', 'paid')
          .order('due_date', { ascending: false }).order('id', { ascending: false }).limit(50),
      ])
    const requestError = payablesPending.error || payablesPaid.error ||
      receivablesPending.error || receivablesPaid.error
    if (requestError) {
      setError(friendlyDbErrorMessage(requestError, 'Não foi possível carregar o financeiro agora. Tente de novo.'))
    } else setError('')
    const byDueDate = (a: { due_date: string; id: string }, b: { due_date: string; id: string }) =>
      a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id)
    setPayables([...payablesPending.data,
      ...((payablesPaid.data || []) as unknown as PayableRow[])].sort(byDueDate))
    setReceivables([...receivablesPending.data,
      ...((receivablesPaid.data || []) as unknown as ReceivableRow[])].sort(byDueDate))
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  const savingRef = useRef('')
  // Chave idempotente por titulo+valores (bug 3): repetir o mesmo
  // pagamento/recebimento nao duplica; mudar valor/forma gera chave nova.
  const paymentAttemptsRef = useRef(new Map<string, ReturnType<typeof createAttemptKeyTracker>>())
  function paymentAttemptKey(rowId: string, fingerprint: string) {
    let tracker = paymentAttemptsRef.current.get(rowId)
    if (!tracker) {
      tracker = createAttemptKeyTracker()
      paymentAttemptsRef.current.set(rowId, tracker)
    }
    return tracker.keyFor(fingerprint)
  }
  async function pay(event: FormEvent, payable: PayableRow) {
    event.preventDefault()
    if (!supabase || savingRef.current) return
    const amount = amounts[payable.id] !== undefined ? parseLooseNumber(amounts[payable.id]) : Number(payable.amount) - Number(payable.paid_amount)
    const method = methods[payable.id] || ''
    const balance = roundMoney(Number(payable.amount) - Number(payable.paid_amount))
    if (!Number.isFinite(amount) || amount <= 0 || roundMoney(amount) > balance ||
        (amounts[payable.id] !== undefined && decimalPlacesOf(amounts[payable.id]) > 2)) {
      setError(`Valor de pagamento inválido: informe entre R$ 0,01 e o saldo de ${formatBrl(balance)}.`)
      return
    }
    if (!method) {
      setError('Escolha a forma de pagamento.')
      return
    }
    savingRef.current = payable.id
    setSavingId(payable.id)
    setError('')
    setMessage('')
    const { error: requestError } = await supabase.rpc('pay_account_payable', {
      p_idempotency_key: paymentAttemptKey(payable.id,
        JSON.stringify({ payable: payable.id, amount, method })),
      p_payable_id: payable.id,
      p_amount: amount,
      p_method: method,
      p_reference: null,
    })
    if (requestError) {
      setError(friendlyDbErrorMessage(requestError, 'Não foi possível registrar o pagamento agora. Tente de novo.'))
      savingRef.current = ''
      setSavingId('')
      return
    }
    paymentAttemptsRef.current.get(payable.id)?.clear()
    setMessage('Pagamento registrado.')
    savingRef.current = ''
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
    if (!supabase || savingRef.current) return
    const amount = amounts[receivable.id] !== undefined ? parseLooseNumber(amounts[receivable.id]) : Number(receivable.amount) - Number(receivable.paid_amount)
    const method = methods[receivable.id] || ''
    const balance = roundMoney(Number(receivable.amount) - Number(receivable.paid_amount))
    if (!Number.isFinite(amount) || amount <= 0 || roundMoney(amount) > balance ||
        (amounts[receivable.id] !== undefined && decimalPlacesOf(amounts[receivable.id]) > 2)) {
      setError(`Valor recebido inválido: informe entre R$ 0,01 e o saldo de ${formatBrl(balance)}.`)
      return
    }
    if (!method) {
      setError('Escolha a forma de recebimento.')
      return
    }
    savingRef.current = receivable.id
    setSavingId(receivable.id)
    setError('')
    setMessage('')
    const { error: requestError } = await supabase.rpc('pay_account_receivable', {
      p_idempotency_key: paymentAttemptKey(receivable.id,
        JSON.stringify({ receivable: receivable.id, amount, method })),
      p_receivable_id: receivable.id,
      p_amount: amount,
      p_method: method,
      p_reference: null,
    })
    if (requestError) {
      setError(friendlyDbErrorMessage(requestError, 'Não foi possível registrar o recebimento agora. Tente de novo.'))
      savingRef.current = ''
      setSavingId('')
      return
    }
    paymentAttemptsRef.current.get(receivable.id)?.clear()
    setMessage('Recebimento registrado.')
    savingRef.current = ''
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
      <div className="metric-card"><div><span>Saldo em aberto</span><strong>{loading ? 'Carregando...' : formatBrl(pendingTotal)}</strong><small>Contas de fornecedores</small></div><div className="metric-icon orange"><Wallet size={20}/></div></div>
      <div className="metric-card"><div><span>Títulos pendentes</span><strong>{loading ? 'Carregando...' : payables.filter(item => item.status === 'pending').length}</strong><small>Parcelas a pagar</small></div><div className="metric-icon blue"><Receipt size={20}/></div></div>
      <div className="metric-card"><div><span>A receber de clientes</span><strong>{loading ? 'Carregando...' : formatBrl(receivableTotal)}</strong><small>{loading ? 'Carregando parcelas...' : `${receivables.filter(item => item.status === 'pending').length} parcela(s) pendente(s)`}</small></div><div className="metric-icon green"><Users size={20}/></div></div>
    </section>
    {error && <div className="auth-message" role="alert">{error}</div>}
    {message && <div className="auth-message import-result" role="status">{message}</div>}
    <section className="panel business-panel">
      <div className="panel-head"><h2>Contas a pagar (pendentes + últimas 50 pagas)</h2></div>
      {loading ? <div className="table-empty">Carregando contas...</div> : <div className="business-table-scroll"><table><thead><tr><th>Vencimento</th><th>Fornecedor</th><th>Nota</th><th>Valor</th><th>Pago</th><th>Saldo</th><th>Pagamento</th></tr></thead><tbody>
        {payables.map(payable => {
          const balance = Number(payable.amount) - Number(payable.paid_amount)
          return <tr key={payable.id}>
            <td>{new Date(`${payable.due_date}T00:00:00`).toLocaleDateString('pt-BR')}</td>
            <td>{payable.purchases?.suppliers?.name || '-'}</td><td>{payable.purchases?.invoice_number || '-'}</td>
            <td>{formatBrl(Number(payable.amount))}</td><td>{formatBrl(Number(payable.paid_amount))}</td><td>{formatBrl(balance)}</td>
            <td>{payable.status === 'paid' ? <span className="status active">Pago</span> : <form className="payable-form" onSubmit={event => void pay(event, payable)}>
              <input aria-label="Valor do pagamento" inputMode="decimal" value={amounts[payable.id] ?? balance.toFixed(2)} onChange={event => setAmounts({ ...amounts, [payable.id]: event.target.value })}/>
              <select aria-label="Forma de pagamento" value={methods[payable.id] || ''} onChange={event => setMethods({ ...methods, [payable.id]: event.target.value })} required><option value="">Forma</option><option value="cash">Dinheiro</option><option value="pix">Pix</option><option value="debit">Débito</option><option value="credit">Crédito</option><option value="transfer">Transferência</option><option value="other">Outro</option></select>
              <button className="new-product" disabled={savingId === payable.id}>{savingId === payable.id ? 'Salvando' : 'Registrar'}</button>
            </form>}</td>
          </tr>
        })}
      </tbody></table></div>}
      {!loading && payables.length === 0 && <div className="table-empty">Nenhuma conta a pagar.</div>}
    </section>
    <section className="panel business-panel receivables-panel">
      <div className="panel-head"><h2>Contas a receber — vendas fiado (pendentes + últimas 50 pagas)</h2></div>
      {loading ? <div className="table-empty">Carregando contas...</div> : <div className="business-table-scroll"><table><thead><tr><th>Vencimento</th><th>Cliente</th><th>Venda</th><th>Parcela</th><th>Valor</th><th>Pago</th><th>Saldo</th><th>Recebimento</th></tr></thead><tbody>
        {receivables.map(receivable => {
          const balance = Number(receivable.amount) - Number(receivable.paid_amount)
          return <tr key={receivable.id}>
            <td>{new Date(`${receivable.due_date}T00:00:00`).toLocaleDateString('pt-BR')}</td>
            <td>{receivable.customers?.name || '-'}</td><td>{receivable.sales?.number || '-'}</td>
            <td>{receivable.installment_number}</td><td>{formatBrl(Number(receivable.amount))}</td>
            <td>{formatBrl(Number(receivable.paid_amount))}</td><td>{formatBrl(balance)}</td>
            <td>{receivable.status === 'paid' ? <span className="status active">Pago</span> : <form className="payable-form" onSubmit={event => void collect(event, receivable)}>
              <input aria-label="Valor recebido" inputMode="decimal" value={amounts[receivable.id] ?? balance.toFixed(2)} onChange={event => setAmounts({ ...amounts, [receivable.id]: event.target.value })}/>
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
        if (data?.printers) {
          setPrinters(data.printers)
          const selected = localStorage.getItem('selected_printer') || ''
          if (selected && !data.printers.some((printer: { name: string }) => printer.name === selected)) {
            setPrinterMessage(`A impressora selecionada ("${selected}") não foi encontrada no Windows; será usada a térmica detectada automaticamente. Confira em Equipamentos.`)
          }
        }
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
  }}>{action}</button></section>)}</div>{bridgeError && <p className="printer-error">{bridgeError}</p>}{scannerTestActive && <section className="panel scanner-test-panel"><label>Campo de teste do leitor<input ref={scannerInputRef} aria-label="Campo de teste do leitor" onChange={event => setScannerRead(event.target.value.trim().length > 0)} placeholder="Aguardando código de barras..." /></label>{scannerRead && <small>Entrada recebida localmente; confirme o equipamento visualmente.</small>}</section>}{equipmentMessage && <p className="equipment-message">{equipmentMessage}</p>}<section className="panel printer-test-panel"><h2>Teste de impressão Epson USB</h2><label>Impressora detectada pelo Windows<select value={selectedPrinter} onChange={event => { setSelectedPrinter(event.target.value); if (event.target.value) localStorage.setItem('selected_printer', event.target.value); else localStorage.removeItem('selected_printer') }}><option value="">Selecionar automaticamente</option>{printers.map(printer => <option key={printer.name} value={printer.name}>{printer.name}{printer.default ? ' (Padrão)' : ''}</option>)}</select></label><button onClick={()=>void testPrinter()} disabled={printerStatus === 'testing'}>{printerStatus === 'testing' ? 'Imprimindo teste...' : 'Imprimir teste Epson'}</button>{printerMessage && <p className={printerStatus === 'confirmed' ? 'printer-ok' : 'printer-error'}>{printerMessage}</p>}</section></>
}

type CartItem = Product & { quantity: number }
type Customer = { id: string; name: string; phone?: string | null }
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

function CartQuantityInput({ quantity, weighed, onCommit, inputRef, disabled = false }: {
  quantity: number
  weighed: boolean
  onCommit: (quantity: number) => void
  inputRef?: RefObject<HTMLInputElement | null>
  disabled?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? String(quantity).replace('.', ',')
  return <input ref={inputRef} disabled={disabled} inputMode="decimal" aria-label="Quantidade" value={shown}
    onFocus={event => event.target.select()}
    onChange={event => {
      setDraft(event.target.value)
      const parsed = parseCartQuantity(event.target.value, weighed)
      if (parsed !== null && parsed > 0) onCommit(parsed)
    }}
    onBlur={() => {
      const parsed = draft === null ? null : parseCartQuantity(draft, weighed)
      setDraft(null)
      if (parsed !== null) onCommit(parsed)
    }}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
}

function PDV({ onOpenProducts, onOpenTaxReview, canManageTax }: { onOpenProducts: () => void; onOpenTaxReview: () => void; canManageTax: boolean }) {
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const firstQuantityRef = useRef<HTMLInputElement>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [cart, setCart] = useState<CartItem[]>(() => { try { return JSON.parse(sessionStorage.getItem('zenira-pdv-cart') || '[]') } catch { return [] } })
  useEffect(() => { try { sessionStorage.setItem('zenira-pdv-cart', JSON.stringify(cart)) } catch {} }, [cart])
  const [payment, setPayment] = useState<'cash'|'debit'|'credit'|'pix'|'store_credit'|'voucher_food'|'voucher_meal'>('cash')
  const [customerId, setCustomerId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [creditInstallments, setCreditInstallments] = useState<CreditInstallmentInput[]>([])
  const [discount, setDiscount] = useState('0')
  const [received, setReceived] = useState('')
  const [message, setMessageState] = useState('')
  const [messageKind, setMessageKind] = useState<'status' | 'success' | 'error'>('status')
  function setMessage(text: string, kind: 'status' | 'success' | 'error' = 'status') {
    setMessageState(text)
    setMessageKind(kind)
  }
  const [loadingProducts, setLoadingProducts] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [lastSaleId, setLastSaleId] = useState('')
  const [lastSaleNumber, setLastSaleNumber] = useState('')
  const [lastSaleAt, setLastSaleAt] = useState('')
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
  const [storedSaleRequestKey] = useState(() => localStorage.getItem(pendingSaleRequestStorageKey))
  const saleRequestKeyRef = useRef<string | null>(storedSaleRequestKey)
  const saleRequestFingerprintRef = useRef<string | null>(null)
  const [pendingSaleRequest, setPendingSaleRequest] = useState(Boolean(storedSaleRequestKey))
  const [pendingRequestRetryable, setPendingRequestRetryable] = useState(false)
  const [emitNfceOnFinalize, setEmitNfceOnFinalize] = useState(true)
  const [lastSaleNfce, setLastSaleNfce] = useState<'none' | 'authorized' | 'failed' | 'uncertain' | 'skipped'>('none')
  // Fila de emissoes por venda (bug 1): 2a venda durante a emissao da 1a
  // entra na fila em vez de pular a NFC-e em silencio.
  const [emittingSaleIds, setEmittingSaleIds] = useState<string[]>([])
  const nfceQueueRef = useRef(createSaleEmissionQueue(setEmittingSaleIds))
  const lastSaleIdRef = useRef('')
  const emittingLastNfce = Boolean(lastSaleId) && emittingSaleIds.includes(lastSaleId)
  const [lastSaleTaxPending, setLastSaleTaxPending] = useState(false)
  const [resolvingSaleRequest, setResolvingSaleRequest] = useState(Boolean(storedSaleRequestKey))
  const [cartFeedback, setCartFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const [weightProduct, setWeightProduct] = useState<Product | null>(null)
  const [weightInput, setWeightInput] = useState('')

  useEffect(() => {
    if (!supabase) return
    if (saleRequestKeyRef.current) void resolvePendingSaleRequest()
    void Promise.all([
      fetchAllPages<Product>((from, to) => supabase!
        .from('products')
        .select('*,categories!products_category_id_fkey(name),brands!products_brand_id_fkey(name),product_nfe_sales_profiles(*)')
        .eq('status', 'active').order('name').order('id').range(from, to) as PromiseLike<{ data: Product[] | null; error: { message: string } | null }>),
      // Cliente do fiado: so id+nome no PDV (telefone nao vai em massa
      // para a tela do operador; ver RLS na migration 202612260020).
      fetchAllPages<Customer>((from, to) => supabase!
        .from('customers').select('id,name').order('name').order('id')
        .range(from, to) as PromiseLike<{ data: Customer[] | null; error: { message: string } | null }>),
    ]).then(([productResult, customerResult]) => {
      setLoadingProducts(false)
      setProducts(productResult.data)
      setCustomers(customerResult.data)
      if (productResult.error) setMessage(friendlyDbErrorMessage(productResult.error, 'Não foi possível carregar os produtos do PDV.'))
      else if (customerResult.error) setMessage(friendlyDbErrorMessage(customerResult.error, 'Não foi possível carregar os clientes do fiado.'))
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
    normalizeForSearch(product.name).includes(normalizeForSearch(query)) ||
    (product.barcode || '').includes(query)
  ), [products, query])
  const { subtotal, total } = calculatePdvTotals(cart, discount)
  const change = payment === 'cash' ? calculateChange(received, total) : 0
  const creditInstallmentsTotal = calculateInstallmentsTotal(creditInstallments)
  // Parcela unica do fiado acompanha o total: mudar item/desconto depois
  // de escolher fiado nao deixa a parcela velha divergindo do total.
  useEffect(() => {
    if (payment !== 'store_credit' || creditInstallments.length !== 1) return
    const expected = total.toFixed(2)
    if (parseLooseNumber(creditInstallments[0].amount) !== total) {
      setCreditInstallments(current => current.length === 1
        ? [{ ...current[0], amount: expected }]
        : current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payment, total, creditInstallments.length])

  // Trava de edicao durante a finalizacao: mexer no carrinho/pagamento com
  // a venda em voo fazia o sucesso apagar a proxima venda ja montada.
  const processingRef = useRef(false)
  function editingLocked(): boolean {
    if (!processingRef.current) return false
    setCartFeedback({ ok: false, text: 'Aguarde a finalização da venda atual para montar a próxima.' })
    return true
  }

  function requestClearSale(messageText?: string) {
    if (editingLocked()) return
    const hasSaleData = cart.length > 0 || discount !== '0' || received !== '' ||
      customerId !== '' || customerName.trim() !== '' || creditInstallments.length > 0
    if (!hasSaleData) {
      setMessage('Nada para limpar: a venda já está vazia.')
      return
    }
    const summary = cart.length
      ? `${cart.length} item(ns), total ${total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
      : 'dados da venda preenchidos'
    if (!window.confirm(`Limpar a venda atual (${summary})? Os itens serão removidos do carrinho.`)) return
    clearSale(messageText)
  }

  function clearSale(messageText = 'Venda limpa. Pronto para uma nova venda.') {
    if (editingLocked()) return
    setCart([])
    setQuery('')
    setReceived('')
    setDiscount('0')
    setPayment('cash')
    setCustomerId('')
    setCustomerName('')
    setCustomerPhone('')
    setCreditInstallments([])
    setWeightProduct(null)
    setWeightInput('')
    setMessage(messageText)
    searchRef.current?.focus()
  }

  function addProduct(product: Product, weightKg?: number) {
    if (editingLocked()) return
    // Produto pesável pede o peso numa caixa da própria tela: o Electron
    // não suporta window.prompt e o clique morria sem nenhum retorno.
    if (product.is_weighed && weightKg === undefined) {
      const price = Number(product.sale_price)
      const stock = Number(product.stock)
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(stock) || stock <= 0) {
        const result = addProductToCart(cart, product, 0)
        if (!result.ok) setCartFeedback({ ok: false, text: result.reason })
        return
      }
      setWeightProduct(product)
      setWeightInput('')
      setCartFeedback({ ok: true, text: `Informe o peso de "${product.name}" em quilogramas e confirme para adicionar à venda.` })
      return
    }
    const result = addProductToCart(cart, product, weightKg)
    if (result.ok) {
      setCart(result.cart as CartItem[])
      setCartFeedback({ ok: true, text: result.message })
      setWeightProduct(null)
      setWeightInput('')
    } else {
      setCartFeedback({ ok: false, text: result.reason })
    }
  }

  function confirmWeightProduct() {
    if (!weightProduct) return
    const weight = parseCartQuantity(weightInput, true)
    if (weight === null) {
      setCartFeedback({ ok: false, text: `Informe o peso de "${weightProduct.name}" em quilogramas (maior que zero, até 200 kg).` })
      return
    }
    addProduct(weightProduct, weight)
  }

  function setQuantity(productId: string, quantity: number) {
    if (processingRef.current) return
    const item = cart.find(entry => entry.id === productId)
    if (item && quantity > Number(item.stock)) {
      setCartFeedback({ ok: false, text: `Estoque insuficiente de "${item.name}": há ${Number(item.stock).toLocaleString('pt-BR')}${item.is_weighed ? ' kg' : ''} no estoque.` })
      return
    }
    setCart(current => current.map(entry => entry.id === productId ? { ...entry, quantity: Math.max(quantity, 0) } : entry).filter(entry => entry.quantity > 0))
  }

  function choosePayment(method: typeof payment) {
    if (editingLocked()) return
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
    const scannedProduct = findScannedProduct(products, value)
    if (scannedProduct) {
      addProduct(scannedProduct)
      setQuery('')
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

  async function printDanfePdf(danfeBase64: string, accessKey: string, authorizedXml?: string, displayItems?: Array<{ name: string }>, displayTradeName?: string) {
    try {
      const response = await bridgeFetch('/printer/danfe-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          printerName: localStorage.getItem('selected_printer') || undefined,
          danfeBase64,
          authorizedXml,
          displayItems,
          displayTradeName,
        }),
      }, 60000)
      const result = await response.json().catch(() => ({}))
      if (response.ok && result.success) return true
      throw new Error(result.error || 'A impressora não aceitou o DANFE.')
    } catch {
      // Sem impressão silenciosa: baixa o PDF do DANFE para imprimir na mão.
      const blob = new Blob(
        [Uint8Array.from(atob(danfeBase64), char => char.charCodeAt(0))],
        { type: 'application/pdf' },
      )
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `DANFE-NFCe-${accessKey}.pdf`
      link.click()
      URL.revokeObjectURL(url)
      return false
    }
  }

  // Emissão automática ao finalizar (mesmas travas da tela Fiscal): só no
  // ambiente habilitado pelo proprietário, pré-validação antes de reservar
  // numeração, teste de serviço antes de reservar, sem retransmissão cega.
  function emitNfceForSale(
    saleId: string,
    options: { forceEmit?: boolean; emitOnFinalize?: boolean } = {},
  ) {
    // Snapshot da opcao no momento do pedido: mudar o checkbox durante a
    // fila nao muda a decisao desta venda. forceEmit (botao da ultima
    // venda) emite ja no 1o clique (bug 4).
    const optOut = resolveEmitOptOut({
      forceEmit: options.forceEmit,
      emitOnFinalize: options.emitOnFinalize ?? emitNfceOnFinalize,
    })
    return nfceQueueRef.current.enqueue(saleId, () => emitNfceForSaleNow(saleId, optOut))
  }

  async function emitNfceForSaleNow(saleId: string, optOut: boolean) {
    if (!supabase) return
    const isCurrentSale = () => shouldApplyNfceResult(lastSaleIdRef.current, saleId)
    const applyNfceStatus = (status: typeof lastSaleNfce) => {
      if (isCurrentSale()) setLastSaleNfce(status)
    }
    const applyTaxPending = (pending: boolean) => {
      if (isCurrentSale()) setLastSaleTaxPending(pending)
    }
    const applyNfceMessage = (
      text: string,
      kind: 'status' | 'success' | 'error' = 'status',
    ) => {
      applyNfceMessage(isCurrentSale() ? text : `Venda anterior: ${text}`, kind)
    }
    let documentId: string | null = null
    let documentResultRecorded = false
    let bridgeAttempted = false
    try {
      const membership = await getCurrentStoreMembership()
      const { data: fiscal, error: fiscalError } = await supabase
        .from('fiscal_configurations')
        .select('nfce_enabled,nfce_environment,nfce_authorization_mode,nfe_crt,ibge_municipality_code,nfce_nature_operation,uf')
        .eq('store_id', membership.store_id)
        .maybeSingle()
      if (fiscalError) throw new Error(fiscalError.message)
      const decision = decidePdvNfce({
        optOut,
        role: membership.role,
        config: fiscal,
      })
      if (decision.action === 'skip') {
        applyNfceStatus('skipped')
        applyNfceMessage(decision.reason)
        return
      }
      const environment = decision.environment
      const [{ data: sale, error: saleError }, { data: store, error: storeError }] =
        await Promise.all([
          supabase.from('sales')
            .select('id,number,total,subtotal,discount,sale_items(product_id,name,quantity,unit_price,total,products(unit,barcode,product_nfe_sales_profiles(*))),sale_payments(method,amount)')
            .eq('id', saleId)
            .maybeSingle(),
          supabase.from('stores')
            .select('trade_name,legal_name,cnpj,state_registration,street,number,neighborhood,city,state_code,postal_code')
            .eq('id', membership.store_id)
            .maybeSingle(),
        ])
      if (saleError) throw new Error(saleError.message)
      if (storeError) throw new Error(storeError.message)
      if (!sale || !store) throw new Error('Venda ou dados da loja não encontrados para emitir a NFC-e.')
      const crt = String(fiscal?.nfe_crt || '')
      const prevalidation = validateSaleForNfce({
        sale: {
          number: String(sale.number),
          discount: Number(sale.discount || 0),
          total: Number(sale.total),
          items: sale.sale_items.map(item => ({
            name: item.name,
            quantity: Number(item.quantity),
            unit_price: Number(item.unit_price),
            total: Number(item.total),
          })),
          payments: sale.sale_payments.map(payment => ({
            method: payment.method,
            amount: Number(payment.amount),
          })),
        },
      })
      const profileMissing: string[] = []
      for (const item of sale.sale_items) {
        const profile = salesProfileFor(item.products)
        profileMissing.push(...getNfeSalesProfileMissingFields(
          profile, crt, false, { requireConfirmation: decision.production },
        ).map(field => `${item.name}: ${field}`))
        const cfop = String(profile?.cfop || '')
        if (cfop && !cfop.startsWith('5')) {
          profileMissing.push(`${item.name}: CFOP de operação interna (5xxx) para NFC-e`)
        }
      }
      const missing = [...new Set([...prevalidation.missing, ...profileMissing])]
      if (missing.length > 0) {
        applyTaxPending(profileMissing.length > 0)
        applyNfceStatus('failed')
        applyNfceMessage(pdvNfceFailureMessage(
          `pendências antes de reservar numeração: ${missing.join(', ')}.`,
        ))
        return
      }
      if (decision.production && !window.confirm(
        `Emitir NFC-e em PRODUÇÃO para esta venda ` +
        `(${Number(sale.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})? ` +
        'A nota terá valor fiscal real e a numeração será consumida.',
      )) {
        applyNfceStatus('skipped')
        applyNfceMessage('Venda finalizada sem NFC-e: emissão de produção não confirmada. O comprovante não é nota fiscal.')
        return
      }
      const { data: existingDocuments, error: existingError } = await supabase
        .from('fiscal_documents')
        .select('id,status')
        .eq('sale_id', saleId)
        .eq('environment', environment)
        .in('status', ['pending', 'transmitting', 'authorized', 'contingency'])
        .limit(1)
      if (existingError) throw new Error(existingError.message)
      if (existingDocuments && existingDocuments.length > 0) {
        applyNfceStatus(existingDocuments[0].status === 'authorized' ? 'authorized' : 'uncertain')
        applyNfceMessage('Esta venda já possui documento fiscal pendente ou autorizado. Consulte na tela Fiscal em vez de retransmitir.')
        return
      }
      applyNfceMessage(`Venda registrada. Emitindo NFC-e em ${environment}...`)
      const statusResponse = await bridgeFetch('/fiscal/nfce/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          environment,
          productionConfirmed: decision.production,
          cnpj: store.cnpj,
          uf: String(store.state_code || fiscal?.uf || '').toUpperCase(),
        }),
      }, 60000)
      const statusResult = await statusResponse.json().catch(() => ({}))
      if (!statusResponse.ok || !statusResult.success) {
        applyNfceStatus('failed')
        applyNfceMessage(pdvNfceFailureMessage(
          statusResult.error || 'o serviço NFC-e da SEFAZ não respondeu; nenhuma numeração foi reservada.',
        ))
        return
      }
      const { data: reservationData, error: reservationError } = await supabase.rpc(
        'reserve_nfce_document',
        {
          p_sale_id: saleId,
          p_environment: environment,
          p_production_confirmed: decision.production,
        },
      )
      if (reservationError) throw new Error(reservationError.message)
      const reservation = Array.isArray(reservationData) ? reservationData[0] : reservationData
      if (!reservation?.document_id || !reservation.series || !reservation.number) {
        throw new Error('A reserva da numeração NFC-e retornou dados inválidos.')
      }
      documentId = String(reservation.document_id)
      const bridgeSession = await getBridgeSupabaseSession()
      bridgeAttempted = true
      const response = await bridgeFetch('/fiscal/nfce/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          supabase: bridgeSession,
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
            cnpj: store.cnpj,
            legalName: store.legal_name || store.trade_name,
            tradeName: store.trade_name || '',
            stateRegistration: store.state_registration || '',
            street: store.street || '',
            number: store.number || '',
            neighborhood: store.neighborhood || '',
            city: store.city || '',
            municipalityCode: fiscal?.ibge_municipality_code || '',
            uf: String(store.state_code || fiscal?.uf || '').toUpperCase(),
            postalCode: store.postal_code || '',
          },
          configuration: {
            environment,
            productionConfirmed: decision.production,
            crt,
            series: reservation.series,
            number: reservation.number,
            naturezaOperacao: fiscal?.nfce_nature_operation || 'VENDA AO CONSUMIDOR',
            uf: String(store.state_code || fiscal?.uf || '').toUpperCase(),
            troco: prevalidation.troco,
          },
          recipient: { document: '', name: '' },
        }),
      }, 120000)
      const result = await response.json()
      if (!response.ok || !result.success) {
        const status = classifyNfceRecordStatus(result)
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
        applyNfceStatus(status === 'transmitting' ? 'uncertain' : 'failed')
        applyNfceMessage(status === 'transmitting'
          ? `Venda registrada; a resposta da SEFAZ não foi confirmada (${result.error || 'sem confirmação'}). Não retransmita: consulte o documento na tela Fiscal.`
          : pdvNfceFailureMessage(
            status === 'not_transmitted'
              ? (result.missing?.length
                ? `pendências: ${result.missing.join(', ')}.`
                : result.error || 'nenhuma nota foi transmitida.')
              : `SEFAZ ${result.status === 'denied' ? 'denegou' : 'rejeitou'} (cStat ${result.sefazStatus || '—'}): ${result.error || result.message || ''}`,
          ))
        return
      }
      documentResultRecorded = true
      const saved = await persistAuthorizedFiscal(
        documentId, membership.store_id, result as NfceAuthorizedResult, 'nfce',
      )
      applyTaxPending(false)
      applyNfceStatus('authorized')
      const printed = await printDanfePdf(result.danfeBase64, result.accessKey, result.authorizedXml, sale.sale_items.map(item => ({ name: item.name })), store.trade_name || undefined)
      applyNfceMessage(
        `NFC-e autorizada em ${environment}. Protocolo ${result.protocol}; chave ${result.accessKey}. ` +
        (printed
          ? 'DANFE NFC-e com QR Code enviado à impressora.'
          : 'Não consegui imprimir na térmica; baixei o PDF do DANFE para imprimir.') +
        (saved.uploadErrorMessage
          ? ` Atenção: o upload dos documentos falhou (${saved.uploadErrorMessage}); consulte na tela Fiscal.`
          : '') +
        (result.clockWarning ? ` ${result.clockWarning}` : ''),
      )
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Não foi possível emitir a NFC-e.'
      if (documentId && !documentResultRecorded) {
        const status = bridgeAttempted ? 'transmitting' : 'not_transmitted'
        const { error: recordError } = await supabase.rpc('record_nfce_result', {
          p_document_id: documentId,
          p_status: status,
          p_sefaz_message: detail,
        })
        applyNfceStatus(status === 'transmitting' ? 'uncertain' : 'failed')
        applyNfceMessage(recordError
          ? pdvNfceFailureMessage(`${detail} Não foi possível atualizar o documento reservado: ${recordError.message} Use "Recuperar pendente" na tela Fiscal.`)
          : status === 'transmitting'
            ? `Venda registrada; a transmissão pode ter acontecido (${detail}). Não retransmita: consulte o documento na tela Fiscal.`
            : pdvNfceFailureMessage(`${detail} Nenhuma nota foi transmitida e a numeração foi liberada.`))
      } else {
        applyNfceStatus('failed')
        applyNfceMessage(pdvNfceFailureMessage(detail))
      }
    }
  }

  async function finalize() {
    if (!supabase || processing || processingRef.current) return
    if (cart.length === 0) {
      setMessage('Carrinho vazio: adicione um produto antes de finalizar a venda (F4).', 'error')
      searchRef.current?.focus()
      return
    }
    if (resolvingSaleRequest) {
      setMessage('Aguarde a consulta da tentativa de venda pendente.')
      return
    }
    if (payment === 'store_credit') {
      if (!customerId && !customerName.trim()) {
        setMessage('Informe o nome do cliente para registrar a venda fiado.')
        return
      }
      if (!creditInstallments.length || creditInstallments.some(item => {
        const amount = parseLooseNumber(item.amount)
        return !item.dueDate || !Number.isFinite(amount) || amount <= 0 ||
          decimalPlacesOf(item.amount) > 2
      })) {
        setMessage('Informe valor válido (até 2 casas) e vencimento para cada parcela.')
        return
      }
      if (creditInstallmentsTotal !== total) {
        setMessage('A soma dos vencimentos precisa ser igual ao total da venda.')
        return
      }
    }
    const discountValue = parseLooseNumber(discount)
    if (!Number.isFinite(discountValue) || discountValue < 0 ||
        decimalPlacesOf(discount) > 2) {
      setMessage('Desconto inválido: use um valor positivo com até 2 casas decimais (ex.: 5,00).')
      return
    }
    if (discountValue > subtotal) {
      setMessage('Desconto maior que o subtotal da venda.')
      return
    }
    if (total <= 0) {
      setMessage('O total da venda está zerado. Confira os preços e o desconto antes de finalizar.')
      return
    }
    const paymentAmount = payment === 'cash' ? parseLooseNumber(received) : total
    // "abc" vira NaN e NaN < total e falso: sem esta trava a venda
    // finalizava com recebido invalido.
    if (payment === 'cash' && received.trim() !== '' &&
        (!Number.isFinite(paymentAmount) || decimalPlacesOf(received) > 2)) {
      setMessage('Valor recebido inválido: digite só números com até 2 casas (ex.: 50,00).')
      return
    }
    if (!Number.isFinite(paymentAmount) || paymentAmount < total) {
      setMessage('Valor recebido insuficiente.')
      return
    }
    const saleItems = cart.map(item => ({ product_id: item.id, quantity: item.quantity }))
    const saleInstallments = creditInstallments.map(item => ({
      due_date: item.dueDate,
      amount: parseLooseNumber(item.amount),
    }))
    const requestFingerprint = JSON.stringify(payment === 'store_credit'
      ? {
          items: saleItems,
          discount: parseLooseNumber(discount),
          expected_total: total,
          customer_id: customerId || null,
          customer_name: customerId ? null : customerName.trim(),
          customer_phone: customerId ? null : customerPhone.trim() || null,
          installments: saleInstallments,
        }
      : {
          items: saleItems,
          payments: [{ method: payment, amount: total }],
          discount: parseLooseNumber(discount),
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
    // Snapshot da venda em voo: o sucesso limpa SO estes itens/quantidades,
    // nunca uma proxima venda montada durante a emissao da NFC-e.
    const cartSnapshot = cart
    const receivedSnapshot = received
    const discountSnapshot = discount
    const paymentSnapshot = payment
    processingRef.current = true
    setProcessing(true)
    setMessage('')
    try {
      const { data, error } = payment === 'store_credit'
        ? await supabase.rpc('finalize_credit_sale', {
          p_idempotency_key: idempotencyKey,
          p_items: saleItems,
          p_discount: parseLooseNumber(discount),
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
          p_discount: parseLooseNumber(discount),
        })
      if (error) {
        // Erro de validacao do banco (raise exception) e deterministico:
        // nada foi gravado, libera corrigir na hora em vez de prender o
        // PDV em "tentativa pendente".
        if ((error as { code?: string }).code === 'P0001') {
          clearPendingSaleRequest()
          setMessage(`A venda não foi registrada: ${error.message} Corrija e finalize de novo.`)
        } else {
          setPendingSaleRequest(true)
          setMessage(`A venda não retornou confirmação. Consulte o resultado ou repita exatamente a mesma operação; a chave idempotente evita duplicidade. ${error.message}`)
        }
      }
      else {
        const requestKeyCleared = clearPendingSaleRequest()
        lastSaleIdRef.current = String(data)
        setLastSaleId(String(data))
        // Numero/data reais da venda gravada (o comprovante nao inventa).
        void supabase.from('sales').select('number,created_at')
          .eq('id', String(data)).maybeSingle()
          .then(({ data: saleRow }) => {
            if (saleRow?.number) setLastSaleNumber(String(saleRow.number))
            if (saleRow?.created_at) setLastSaleAt(String(saleRow.created_at))
          })
        setMessage(!requestKeyCleared
          ? 'Venda confirmada pelo banco, mas não foi possível limpar a chave local. Consulte o resultado pendente antes de iniciar outra venda.'
          : payment === 'store_credit'
            ? 'Venda fiado finalizada. Nenhum documento fiscal foi transmitido.'
            : `Venda finalizada por ${total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. `)
      setLastSaleItems(cartSnapshot.map(item => ({
        quantity: item.quantity,
        name: item.name,
        total: roundMoney(Number(item.sale_price) * item.quantity).toLocaleString('pt-BR', { style:'currency', currency:'BRL' }),
        barcode: item.barcode,
        unit: item.unit,
        unitPrice: Number(item.sale_price),
      })))
      setLastSaleTotal(total.toLocaleString('pt-BR', { style:'currency', currency:'BRL' }))
      setLastSaleSubtotal(subtotal.toLocaleString('pt-BR', { style:'currency', currency:'BRL' }))
      setLastSaleDiscount(parseLooseNumber(discountSnapshot))
      setLastSaleReceived(paymentSnapshot === 'cash' ? String(receivedSnapshot || '0') : '0')
      setLastSalePayment(({ cash: 'DINHEIRO', debit: 'DÉBITO', credit: 'CRÉDITO', pix: 'PIX', store_credit: 'FIADO', voucher_food: 'VALE ALIMENTAÇÃO', voucher_meal: 'VALE REFEIÇÃO' })[paymentSnapshot])
      // Limpa so o snapshot; edicao ja esta travada ate aqui, e a emissao
      // da NFC-e abaixo nao pode apagar a proxima venda.
      setCart(current => current.flatMap(item => {
        const sold = cartSnapshot.find(entry => entry.id === item.id)
        if (!sold) return [item]
        const remaining = roundMoney((item.quantity - sold.quantity) * 1000) / 1000
        return remaining > 0 ? [{ ...item, quantity: remaining }] : []
      }))
      setReceived(current => current === receivedSnapshot ? '' : current)
      setDiscount(current => current === discountSnapshot ? '0' : current)
      if (paymentSnapshot === 'store_credit') {
        setPayment('cash')
        setCustomerId('')
        setCustomerName('')
        setCustomerPhone('')
        setCreditInstallments([])
        void fetchAllPages<Customer>((from, to) => supabase!
          .from('customers').select('id,name').order('name').order('id')
          .range(from, to) as PromiseLike<{ data: Customer[] | null; error: { message: string } | null }>)
          .then(({ data: updatedCustomers }) => setCustomers(updatedCustomers))
      }
      void fetchAllPages<Product>((from, to) => supabase!
        .from('products')
        .select('*,categories!products_category_id_fkey(name),brands!products_brand_id_fkey(name),product_nfe_sales_profiles(*)')
        .eq('status', 'active').order('name').order('id').range(from, to) as PromiseLike<{ data: Product[] | null; error: { message: string } | null }>)
        .then(({ data: updated }) => setProducts(updated))
      setLastSaleNfce('none')
      // Venda gravada: libera a edicao antes da emissao (que pode demorar)
      // e devolve o foco a busca para a proxima venda.
      processingRef.current = false
      setProcessing(false)
      searchRef.current?.focus()
      // Nao aguarda: a emissao entra na fila por venda e a proxima venda
      // pode finalizar sem perder a NFC-e (bug 1).
      void emitNfceForSale(String(data), { emitOnFinalize: emitNfceOnFinalize })
      }
    } catch (finalizeError) {
      setPendingSaleRequest(true)
      setMessage(`A conexão foi interrompida durante a finalização. Consulte o resultado antes de iniciar outra venda. ${finalizeError instanceof Error ? finalizeError.message : 'Erro desconhecido.'}`)
    } finally {
      processingRef.current = false
      setProcessing(false)
    }
  }

  async function printReceipt() {
    if (!lastSaleId) return
    const saleNumber = lastSaleNumber || lastSaleId.slice(0, 8).toUpperCase()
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
    // "50,00" precisa virar 50: Number("50,00") e NaN e o troco sumia.
    const receivedNumber = parseReceiptMoney(lastSaleReceived) ?? 0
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
      center((lastSaleAt ? new Date(lastSaleAt) : new Date()).toLocaleString('pt-BR')),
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
      ...(lastSaleDiscount > 0 ? [rightLine('DESCONTO', lastSaleDiscount.toLocaleString('pt-BR', { style:'currency', currency:'BRL' }))] : []),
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
        requestClearSale('Itens da venda cancelados.')
      } else if (key === 'f6') {
        event.preventDefault()
        requestClearSale()
      } else if (key === 'f7') {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      } else if (key === 'f8') {
        event.preventDefault()
        choosePayment('cash')
      } else if (key === 'f9') {
        event.preventDefault()
        choosePayment('pix')
      } else if (key === 'f10') {
        event.preventDefault()
        choosePayment('debit')
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [cart, discount, filtered, lastSaleId, payment, query, received, total, customerId, customerName, creditInstallments])

  return (
    <><div className="title-row"><div><span className="title-icon"><CreditCard size={21}/></span><div><h1>PDV - Caixa 1</h1><p>Registro de vendas</p></div></div></div>
    <div className="pdv-grid">
      <section className="panel pdv-products"><div className="pdv-search"><Search size={16}/><input ref={searchRef} autoFocus disabled={processing} value={query} onChange={e => handleSearchChange(e.target.value)} onKeyDown={event => {
        if (event.key === 'Enter') {
          const exact = query.trim() ? filtered.find(product =>
            (Boolean(product.barcode) && product.barcode === query.trim()) ||
            normalizeForSearch(product.name) === normalizeForSearch(query)
          ) : undefined
          if (exact) {
            event.preventDefault()
            addProduct(exact)
            setQuery('')
          }
        }
      }} placeholder="Busque ou leia o código de barras..." /></div>{cartFeedback && <div className={`pdv-cart-feedback ${cartFeedback.ok ? 'ok' : 'error'}`} role={cartFeedback.ok ? 'status' : 'alert'} aria-live="polite">{cartFeedback.text}</div>}{weightProduct && <div className="pdv-weight-box"><label>Peso de "{weightProduct.name}" (kg)<input disabled={processing} autoFocus inputMode="decimal" value={weightInput} onChange={e => setWeightInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); confirmWeightProduct() } }} placeholder="Ex.: 0,850" /></label><button type="button" className="secondary-button" onClick={confirmWeightProduct}>Adicionar à venda</button><button type="button" className="text-button" onClick={() => { setWeightProduct(null); setWeightInput('') }}>Cancelar</button></div>}<div className="pdv-product-list">{filtered.length === 0 && (loadingProducts
          ? <div className="table-empty" role="status">Carregando produtos do PDV...</div>
          : products.length === 0
          ? <div className="table-empty">Nenhum produto cadastrado ainda, por isso o PDV está vazio. <button type="button" className="text-button" onClick={onOpenProducts}>Cadastre o primeiro produto</button> ou traga os produtos pela nota de entrada em Compras.</div>
          : <div className="table-empty">Nenhum produto encontrado para "{query}". Confira o nome ou o código de barras.</div>)}{filtered.map(product => <button type="button" key={product.id} disabled={processing} aria-label={`Adicionar ${product.name} à venda`} onClick={() => addProduct(product)}><ProductThumbnail imageUrl={product.image_url} name={product.name} category={product.categories?.name || ''} large/><span><strong>{product.name}</strong><small>{product.barcode || 'Sem código'} • Estoque {Number(product.stock).toLocaleString('pt-BR')}{Number(product.stock) <= 0 ? ' • SEM ESTOQUE' : ''}{Number(product.sale_price) <= 0 ? ' • SEM PREÇO' : ''}</small></span><b>{Number(product.sale_price).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}{product.is_weighed ? '/kg' : ''}</b></button>)}</div></section>
      <section className="panel pdv-cart"><h2>Itens da venda</h2><div className="cart-list">{cart.length === 0 ? <div className="table-empty">Carrinho vazio</div> : cart.map((item, index) => <div className="cart-row" key={item.id}><div><strong>{item.name}</strong><small>{Number(item.sale_price).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</small></div><CartQuantityInput disabled={processing} inputRef={index === 0 ? firstQuantityRef : undefined} quantity={item.quantity} weighed={item.is_weighed} onCommit={qty => setQuantity(item.id, qty)} /><b>{roundMoney(Number(item.sale_price) * item.quantity).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</b><button type="button" disabled={processing} aria-label={`Remover ${item.name} da venda`} title={`Remover ${item.name} da venda`} onClick={() => { if (editingLocked()) return; setCart(current => current.filter(product => product.id !== item.id)); setCartFeedback({ ok: true, text: `"${item.name}" removido da venda.` }) }}><Trash2 size={14}/></button></div>)}</div>
      <div className="cart-totals"><label>Desconto<input inputMode="decimal" disabled={processing} value={discount} onChange={e => setDiscount(e.target.value)}/></label><div><span>Subtotal</span><b>{subtotal.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</b></div><div className="total-row"><span>Total</span><strong>{total.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</strong></div></div>
      <div className="payment-options">{(['cash','debit','credit','pix','voucher_food','voucher_meal','store_credit'] as const).map(method => <button key={method} disabled={processing} className={payment === method ? 'active' : ''} onClick={() => choosePayment(method)}>{({cash:'Dinheiro',debit:'Débito',credit:'Crédito',pix:'Pix',voucher_food:'Vale Alimentação',voucher_meal:'Vale Refeição',store_credit:'Fiado'})[method]}</button>)}</div>
      {payment === 'store_credit' && <div className="credit-sale-fields">
        <label>Cliente<select disabled={processing} value={customerId} onChange={event => setCustomerId(event.target.value)}><option value="">Novo cliente (somente nome necessário)</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
        {!customerId && <div className="credit-customer-fields">
          <label>Nome do cliente<input disabled={processing} value={customerName} onChange={event => setCustomerName(event.target.value)} maxLength={160} required/></label>
          <label>Telefone (opcional)<input disabled={processing} type="tel" value={customerPhone} onChange={event => setCustomerPhone(event.target.value)} maxLength={40}/></label>
        </div>}
        <div className="credit-installments-heading"><strong>Vencimentos do fiado</strong><button type="button" className="secondary-button" disabled={processing} onClick={addCreditInstallment}><Plus size={14}/> Adicionar parcela</button></div>
        {creditInstallments.map((installment, index) => <div className="credit-installment" key={index}>
          <label>Vencimento<input disabled={processing} type="date" value={installment.dueDate} onChange={event => setCreditInstallments(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, dueDate: event.target.value } : item))} required/></label>
          <label>Valor<input disabled={processing} inputMode="decimal" value={installment.amount} onChange={event => setCreditInstallments(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, amount: event.target.value } : item))} required/></label>
          <button type="button" className="table-action danger" disabled={processing} aria-label="Remover parcela" onClick={() => setCreditInstallments(current => current.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={15}/></button>
        </div>)}
        <small className={creditInstallmentsTotal === total ? 'amount-match' : 'amount-mismatch'}>Parcelado: {formatBrl(creditInstallmentsTotal)} • Total: {formatBrl(total)}</small>
      </div>}
      {payment === 'cash' && <label className="cash-input">Valor recebido<input inputMode="decimal" disabled={processing} value={received} onChange={e => setReceived(e.target.value)}/><span>Troco: {change.toLocaleString('pt-BR', { style:'currency', currency:'BRL' })}</span></label>}
      {message && <div className={`auth-message${messageKind === 'success' ? ' import-result' : ''}`} role={messageKind === 'error' ? 'alert' : 'status'}>{message}</div>}
      {emittingSaleIds.length > 0 && <div className="auth-message import-result" role="status">Emitindo NFC-e{emittingSaleIds.length > 1 ? ` (${emittingSaleIds.length} vendas na fila, uma de cada vez)` : ''}... pode montar a próxima venda.</div>}
      {pendingSaleRequest && <button className="secondary-button" disabled={processing || resolvingSaleRequest} onClick={() => void resolvePendingSaleRequest()}>{resolvingSaleRequest ? 'Consultando tentativa...' : 'Consultar resultado da tentativa pendente'}</button>}
      <label className="pdv-nfce-option"><input type="checkbox" disabled={processing} checked={emitNfceOnFinalize} onChange={event => setEmitNfceOnFinalize(event.target.checked)} /> Emitir NFC-e ao finalizar a venda (ambiente habilitado na tela Fiscal)</label>
      {lastSaleId && lastSaleTaxPending && lastSaleNfce === 'failed' && (canManageTax
        ? <button className="secondary-button" onClick={onOpenTaxReview}>Confirmar perfil tributário</button>
        : <div className="auth-message" role="alert">Perfil tributário pendente nesta venda: peça ao proprietário ou gerente para confirmar em Perfil Tributário. Como operador, você não tem acesso a essa tela.</div>)}
      {lastSaleId && (lastSaleNfce === 'failed' || lastSaleNfce === 'skipped') && <button className="secondary-button" disabled={emittingLastNfce} onClick={() => void emitNfceForSale(lastSaleId, { forceEmit: true })}>{emittingLastNfce ? 'Emitindo NFC-e...' : 'Emitir NFC-e da última venda'}</button>}
      <button className="checkout-button" disabled={processing || resolvingSaleRequest || (pendingSaleRequest && !pendingRequestRetryable) || cart.length === 0} onClick={()=>void finalize()}>{processing ? 'Finalizando...' : 'Finalizar venda'}</button>{lastSaleId && <button className="receipt-button" onClick={printReceipt}><Printer size={14}/> Imprimir comprovante</button>}</section>
    </div>
    <div className="pdv-function-bar" aria-label="Atalhos do PDV">
      <button title="F2 — Seleciona a quantidade do primeiro item" disabled={processing} onClick={()=>{firstQuantityRef.current?.focus();firstQuantityRef.current?.select()}}><b>F2</b><span>Alterar quantidade</span></button>
      <button title="F3 — Reimprime o último comprovante" disabled={processing} onClick={()=>{if(lastSaleId) void printReceipt();else setMessage('Não há comprovante da última venda.', 'error')}}><b>F3</b><span>Reimprimir</span></button>
      <button className="finalize-key" title="F4 — Finaliza a venda atual" disabled={processing} onClick={()=>void finalize()}><b>F4</b><span>Finalizar venda</span></button>
      <button title="F5 — Cancela todos os itens" disabled={processing} onClick={()=>requestClearSale('Itens da venda cancelados.')}><b>F5</b><span>Cancelar itens</span></button>
      <button title="F6 — Limpa venda, fiado, cliente, recebido e desconto" disabled={processing} onClick={()=>requestClearSale()}><b>F6</b><span>Limpar venda</span></button>
      <button title="F7 — Vai para a busca de produtos" disabled={processing} onClick={()=>searchRef.current?.focus()}><b>F7</b><span>Pesquisar produto</span></button>
      <button title="F8 — Seleciona pagamento em dinheiro" disabled={processing} onClick={()=>choosePayment('cash')}><b>F8</b><span>Dinheiro</span></button>
      <button title="F9 — Seleciona pagamento por Pix" disabled={processing} onClick={()=>choosePayment('pix')}><b>F9</b><span>Pix</span></button>
      <button title="F10 — Seleciona pagamento no cartão de débito" disabled={processing} onClick={()=>choosePayment('debit')}><b>F10</b><span>Débito</span></button>
    </div></>
  )
}

function FiscalFieldCheck({ check }: { check: FieldCheck }) {
  return (
    <small
      role="status"
      aria-live="polite"
      className={check.ok ? 'fiscal-field-check ok' : 'fiscal-field-check error'}
    >
      {check.ok ? '✓ ' : '⚠ '}{check.message}
    </small>
  )
}

function FiscalPage({ onOpenTaxReview, initialSaleId = '', initialRecipient }: {
  onOpenTaxReview: () => void
  initialSaleId?: string
  initialRecipient?: Partial<NfeRecipientHandoff>
}) {
  const [loading, setLoading] = useState(Boolean(supabase))
  const [saving, setSaving] = useState(false)
  const [message, setMessageState] = useState(supabase ? '' : 'Supabase não está configurado.')
  const [messageKind, setMessageKind] = useState<'status' | 'success' | 'error'>('error')
  function setMessage(text: string, kind?: 'status' | 'success' | 'error') {
    setMessageState(text)
    setMessageKind(kind ?? (/salvos|salva|autorizada|confirmada|validado|registrada|reimpresso|habilitada/i.test(text)
      ? 'success'
      : /não|falha|erro|complete|bloquead|pendên|inválid/i.test(text) ? 'error' : 'status'))
  }
  const [, setNfeConnectionStatus] = useState<
    'not_tested' | 'status_service_responded' | 'connection_failed'
  >('not_tested')
  const [, setNfeConnectionResult] = useState<{
    status: string | null
    message: string
    diagnostic?: NfeConnectionDiagnostic
  } | null>(null)
  const [, setNfeEnabled] = useState(false)
  const [, setNfeAuthorizationMode] = useState('blocked')
  const [nfceCscId, setNfceCscId] = useState('')
  const [nfceCsc, setNfceCsc] = useState('')
  const [nfceCscConfigured, setNfceCscConfigured] = useState(false)
  const [nfceCscSharedLegacy, setNfceCscSharedLegacy] = useState(false)
  const [nfceActionFeedback, setNfceActionFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [nfceNumberingSaved, setNfceNumberingSaved] = useState<NfceNumberingByEnvironment>({
    homologacao: { series: 1, nextNumber: 1 },
    producao: { series: 1, nextNumber: 1 },
  })
  const [savedFiscalConfig, setSavedFiscalConfig] = useState<{
    crt: string
    ibgeCode: string
    uf: string
    natureOperation: string
  } | null>(null)
  const [nfceCscStatusCscId, setNfceCscStatusCscId] = useState('')
  const [nfceCscMessage, setNfceCscMessage] = useState('')
  const [nfceCscFeedback, setNfceCscFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [savingNfceCsc, setSavingNfceCsc] = useState(false)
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
  const [nfceConnectionFeedback, setNfceConnectionFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [testingNfceConnection, setTestingNfceConnection] = useState(false)
  const [nfceConnectionTested, setNfceConnectionTested] = useState(false)
  const [fiscalTab, setFiscalTab] = useState<'loja' | 'certificado' | 'nfce'>('nfce')
  const [invalidSavedUf, setInvalidSavedUf] = useState('')
  const [lastNfceResult, setLastNfceResult] = useState<{
    accessKey: string
    protocol: string
    qrCode: string
    environment: string
  } | null>(null)
  const [, setBridgeFiscalStatus] = useState<Record<string, unknown> | null>(null)
  const [bridgeOnline, setBridgeOnline] = useState(false)
  const [, setBridgeError] = useState('')
  const [hasCertificate, setHasCertificate] = useState(false)
  const [certificateMetadata, setCertificateMetadata] = useState<NfeLocalCertificateStatus | null>(null)
  const [documents, setDocuments] = useState<Array<{id:string;document_type:'nfce'|'nfe';number:number;series:number;status:string;environment:string;created_at:string;access_key:string|null;protocol:string|null;sale_id?:string|null;sefaz_status?:string|null;sefaz_message?:string|null;reconciliation_status?:string|null;sales?:{number:string;total:number}|Array<{number:string;total:number}>|null}>>([])
  const [documentsLoaded, setDocumentsLoaded] = useState(!supabase)
  const [documentsLoadError, setDocumentsLoadError] = useState(supabase ? '' : 'Supabase não está configurado.')
  const [, setTaxProfileSummary] = useState<{
    active: number
    incomplete: number
    error: string
  } | null>(null)
  const [testSales, setTestSales] = useState<NfeTestSale[]>([])
  const [selectedTestSaleId, setSelectedTestSaleId] = useState('')
  const [emittingTestNfe, setEmittingTestNfe] = useState(false)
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
    setNfceConnectionTested(false)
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
      setNfceConnectionTested(false)
      setNfeConnectionStatus('not_tested')
      setNfeConnectionResult(null)
      setMessage('Certificado A1 removido deste computador.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível remover o certificado local.')
    } finally {
      setSaving(false)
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
    const select = 'id,document_type,number,series,status,environment,created_at,access_key,protocol,sale_id,sefaz_status,sefaz_message,reconciliation_status,sales(number,total)'
    const { data: recent, error } = await supabase.from('fiscal_documents')
      .select(select)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(50)
    if (error) {
      setDocumentsLoaded(true)
      setDocumentsLoadError(error.message)
      throw new Error(error.message)
    }
    // Pendentes sem limite: documento preso antigo nunca some da tela so
    // porque existem 50 documentos mais recentes. Pagina ate acabar.
    const pending: typeof documents = []
    const pageSize = 1000
    for (let from = 0; ; from += pageSize) {
      const { data: page, error: pendingError } = await supabase.from('fiscal_documents')
        .select(select)
        .in('status', ['pending', 'transmitting'])
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1)
      if (pendingError) {
        setDocumentsLoaded(true)
        setDocumentsLoadError(pendingError.message)
        throw new Error(pendingError.message)
      }
      pending.push(...((page || []) as typeof documents))
      if (!page || page.length < pageSize) break
    }
    setDocuments(mergeFiscalDocuments(
      (recent || []) as typeof documents,
      pending,
    ))
    setDocumentsLoaded(true)
    setDocumentsLoadError('')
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


  function buildNfeRequestPayload(
    sale: NfeTestSale,
    companyData: NonNullable<typeof company>,
    configuration: Record<string, unknown>,
    recipientOverride?: Record<string, unknown>,
    // Valores fiscais SALVOS (UF/IBGE) para a NFC-e nao usar digitacao nao salva.
    savedFiscal?: { uf: string; municipalityCode: string },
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
        tradeName: companyData.trade_name || '',
        stateRegistration: companyData.state_registration || '',
        street: companyData.street || '',
        number: companyData.number || '',
        neighborhood: companyData.neighborhood || '',
        city: companyData.city || '',
        municipalityCode: savedFiscal?.municipalityCode || form.municipalityCode,
        uf: savedFiscal?.uf || form.uf,
        postalCode: companyData.cep || '',
      },
      configuration,
      recipient: recipientOverride || recipient,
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

  async function reprintStoredDanfe(document: typeof documents[number]) {
    if (!supabase || !document.access_key) return
    try {
      const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
      if (storeError || !storeId) throw new Error(storeError?.message || 'Estabelecimento não encontrado.')
      const path = `${storeId}/${document.document_type}/${document.access_key}/autorizado.xml`
      const { data, error } = await supabase.storage.from('fiscal-documents').download(path)
      if (error || !data) throw new Error(error?.message || 'XML autorizado não encontrado para reimprimir.')
      const authorizedXml = await data.text()
      const { data: saleItems } = document.sale_id
        ? await supabase.from('sale_items').select('name').eq('sale_id', document.sale_id)
        : { data: null }
      const { data: storeRow } = await supabase.from('stores')
        .select('trade_name').eq('id', storeId).maybeSingle()
      const response = await bridgeFetch('/printer/danfe-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          printerName: localStorage.getItem('selected_printer') || undefined,
          authorizedXml,
          displayItems: saleItems?.map(item => ({ name: item.name })),
          displayTradeName: storeRow?.trade_name || undefined,
        }),
      }, 60000)
      const result = await response.json().catch(() => ({}))
      if (!response.ok || !result.success) throw new Error(result.error || 'A impressora não aceitou o DANFE.')
      setMessage(`DANFE NFC-e n. ${document.number} reimpresso na térmica com QR Code.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível reimprimir o DANFE.')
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




  function updateIssuerField<K extends keyof EmitterFiscalProfile>(
    field: K,
    value: EmitterFiscalProfile[K],
  ) {
    setIssuerForm(current => ({ ...current, [field]: value }))
    setIssuerDirty(true)
    if (field === 'stateCode') {
      setForm(current => ({ ...current, uf: String(value).toUpperCase() }))
      setInvalidSavedUf('')
      // UF nova invalida o teste de conexao anterior.
      setNfceConnectionTested(false)
    }
    if (field === 'city') {
      setForm(current => ({ ...current, municipalityName: String(value) }))
    }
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
      if (!isValidUf(issuerForm.stateCode)) {
        throw new Error('Escolha a UF da loja na lista (ex.: MA para Maranhão).')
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
      if (String(company?.state_code || '').toUpperCase() !==
          issuerForm.stateCode.toUpperCase()) {
        setNfceConnectionTested(false)
      }
      setSavedFiscalConfig(current => current
        ? { ...current, uf: issuerForm.stateCode.toUpperCase() }
        : current)
      setIssuerDirty(false)
      setInvalidSavedUf('')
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

  async function loadNfceCscStatus(environment: NfceEnvironment = nfceEnvironment) {
    setNfceCscMessage('')
    try {
      const response = await bridgeFetch('/fiscal/nfce/csc/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ environment }),
      })
      const result = await response.json() as {
        configured?: boolean
        cscId?: string
        sharedLegacy?: boolean
        error?: string
      }
      if (!response.ok) throw new Error(result.error || 'Não foi possível consultar o CSC local.')
      setNfceCscConfigured(Boolean(result.configured))
      setNfceCscStatusCscId(result.cscId || '')
      setNfceCscSharedLegacy(Boolean(result.sharedLegacy))
      if (result.sharedLegacy) {
        setNfceCscMessage(
          `Atenção: o CSC salvo é de uma versão antiga, sem ambiente. Confira se ele é de ` +
          `${environment} e salve de novo neste ambiente; o CSC é diferente em homologação e produção.`,
        )
      }
    } catch (error) {
      setNfceCscConfigured(false)
      setNfceCscStatusCscId('')
      setNfceCscSharedLegacy(false)
      setNfceCscMessage(error instanceof Error ? error.message : 'Não foi possível consultar o CSC local.')
    }
  }

  // Trocar de ambiente recarrega serie/proximo numero SALVOS daquele
  // ambiente, limpa o CSC digitado (para nao salvar o CSC de um ambiente no
  // outro) e invalida o teste de conexao anterior.
  function changeNfceEnvironment(environment: NfceEnvironment) {
    setNfceEnvironment(environment)
    setNfceProductionConfirmed(false)
    setNfceConnectionTested(false)
    setNfceConnectionFeedback(null)
    setNfceActionFeedback(null)
    const saved = nfceNumberingSaved[environment]
    setNfceSeries(String(saved.series))
    setNfceNextNumber(String(saved.nextNumber))
    setNfceCscId('')
    setNfceCsc('')
    setNfceCscFeedback(null)
    void loadNfceCscStatus(environment)
  }

  async function saveNfceCsc() {
    if (savingNfceCsc) return
    setSavingNfceCsc(true)
    setNfceCscFeedback(null)
    setNfceCscMessage('')
    try {
      const result = await saveNfceCscLocal(bridgeFetch, nfceCscId, nfceCsc, nfceEnvironment)
      if (result.ok) {
        setNfceCscConfigured(true)
        setNfceCscSharedLegacy(false)
        setNfceCscStatusCscId(result.cscId)
        setNfceCsc('')
        setNfceCscFeedback({ kind: 'success', text: result.message })
      } else {
        setNfceCscFeedback({ kind: 'error', text: result.message })
      }
    } finally {
      setSavingNfceCsc(false)
    }
  }

  async function clearNfceCsc() {
    if (!window.confirm(
      `Remover o CSC de ${nfceEnvironment} deste computador? O CSC do outro ambiente não é afetado.`,
    )) return
    try {
      const response = await bridgeFetch('/fiscal/nfce/csc/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ environment: nfceEnvironment }),
      })
      const result = await response.json() as { success?: boolean; error?: string }
      if (!response.ok || !result.success) throw new Error(result.error || 'Não foi possível remover o CSC local.')
      setNfceCscConfigured(false)
      setNfceCscSharedLegacy(false)
      setNfceCscStatusCscId('')
      setNfceCscId('')
      setNfceCsc('')
      setNfceCscMessage(`CSC de ${nfceEnvironment} removido deste computador.`)
    } catch (error) {
      setNfceCscMessage(error instanceof Error ? error.message : 'Não foi possível remover o CSC local.')
    }
  }

  function productionConfirmationFlag() {
    return nfceEnvironment === 'producao' && nfceProductionConfirmed
  }

  // Alteracao digitada e nao salva (etapa 1, CRT/IBGE, serie/numero/natureza
  // do ambiente): bloqueia habilitar/emitir ate salvar.
  function nfceUnsavedChanges(): boolean {
    const savedNumbering = nfceNumberingSaved[nfceEnvironment]
    return issuerDirty ||
      !savedFiscalConfig ||
      form.nfeCrt !== savedFiscalConfig.crt ||
      form.municipalityCode !== savedFiscalConfig.ibgeCode ||
      Number(nfceSeries) !== savedNumbering.series ||
      Number(nfceNextNumber) !== savedNumbering.nextNumber ||
      nfceNatureOperation.trim() !== savedFiscalConfig.natureOperation
  }

  function nfceNumberingOrNatureDirty(): boolean {
    const savedNumbering = nfceNumberingSaved[nfceEnvironment]
    return Number(nfceSeries) !== savedNumbering.series ||
      Number(nfceNextNumber) !== savedNumbering.nextNumber ||
      (savedFiscalConfig !== null &&
        nfceNatureOperation.trim() !== savedFiscalConfig.natureOperation)
  }

  // Prontidao sempre a partir dos valores SALVOS (banco + desktop).
  function currentNfceReadiness() {
    const savedNumbering = nfceNumberingSaved[nfceEnvironment]
    const storeDataOk = Boolean(company) &&
      Boolean(company?.legal_name?.trim()) &&
      checkCnpj(company?.cnpj || '').ok &&
      checkStateRegistration(company?.state_registration || '').ok &&
      Boolean(company?.street?.trim()) &&
      Boolean(company?.number?.trim()) &&
      Boolean(company?.neighborhood?.trim()) &&
      Boolean(company?.city?.trim()) &&
      checkCep(company?.cep || '').ok &&
      isValidUf(company?.state_code)
    return buildNfceReadiness({
      storeDataOk,
      uf: company?.state_code || '',
      hasCertificate,
      cscConfigured: nfceCscConfigured,
      cscSharedLegacy: nfceCscSharedLegacy,
      connectionTested: nfceConnectionTested,
      ibgeCode: savedFiscalConfig?.ibgeCode || '',
      nfceSeries: String(savedNumbering.series),
      nfceNextNumber: String(savedNumbering.nextNumber),
      crt: savedFiscalConfig?.crt || '',
      taxRegime: company?.tax_regime || '',
      configurationSaved: savedFiscalConfig !== null,
      unsavedChanges: nfceUnsavedChanges(),
      enabledInEnvironment: nfceEnabled && nfceAuthorizationMode === nfceEnvironment,
      environmentLabel: nfceEnvironment,
    })
  }

  async function testNfceConnection() {
    setNfceConnectionMessage('')
    setNfceConnectionFeedback(null)
    setTestingNfceConnection(true)
    try {
      if (!company) throw new Error('Configure os dados da empresa antes de testar a NFC-e.')
      if (!isValidUf(company.state_code)) {
        throw new Error(
          `A UF salva da loja (${company.state_code || 'vazia'}) não é válida. ` +
          'Escolha a UF na etapa 1 e salve antes de testar a conexão.',
        )
      }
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
          uf: String(company.state_code).toUpperCase(),
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.error || result.message || 'Não foi possível conectar ao serviço NFC-e da SEFAZ.')
      }
      const successText =
        `Conexão OK: a SEFAZ respondeu em ${nfceEnvironment} (cStat ${result.sefazStatus || result.status}` +
        `${result.message ? ` — ${result.message}` : ''}). Isso não comprova credenciamento nem autoriza emissão.`
      setNfceConnectionMessage(successText)
      setNfceConnectionFeedback({ kind: 'success', text: successText })
      setNfceConnectionTested(true)
      return true
    } catch (error) {
      const errorText = error instanceof Error ? error.message : 'Local Bridge fiscal indisponível.'
      setNfceConnectionMessage(errorText)
      setNfceConnectionFeedback({ kind: 'error', text: errorText })
      setNfceConnectionTested(false)
      return false
    } finally {
      setTestingNfceConnection(false)
    }
  }

  async function setNfceActivation(enabled: boolean) {
    if (!supabase) return
    const fail = (text: string) => {
      setMessage(text)
      setNfceActionFeedback({ kind: 'error', text })
    }
    const savedNumbering = nfceNumberingSaved[nfceEnvironment]
    const typedNumbering = {
      series: Number(nfceSeries),
      nextNumber: Number(nfceNextNumber),
    }
    if (enabled) {
      // Habilitar usa valores salvos: etapa 1/CRT/IBGE digitados e nao
      // salvos bloqueiam (serie/numero/natureza sao salvos por esta acao).
      if (issuerDirty || !savedFiscalConfig ||
          form.nfeCrt !== savedFiscalConfig.crt ||
          form.municipalityCode !== savedFiscalConfig.ibgeCode) {
        fail('Salve os dados da loja e os dados fiscais (UF, IBGE e CRT) na etapa 1 antes de habilitar a NFC-e.')
        return
      }
      const seriesCheck = checkNfceSeries(nfceSeries)
      const nextCheck = checkNfceNextNumber(nfceNextNumber)
      if (!seriesCheck.ok || !nextCheck.ok) {
        fail(!seriesCheck.ok ? seriesCheck.message : nextCheck.message)
        return
      }
      if (nfceNatureOperation.trim().length > 60) {
        fail('Natureza da operação muito comprida (máximo 60 caracteres).')
        return
      }
      if (numberingChangeNeedsConfirmation(typedNumbering, savedNumbering) &&
          !window.confirm(
            `ATENÇÃO à numeração de ${nfceEnvironment}: série ${typedNumbering.series}, ` +
            `próximo número ${typedNumbering.nextNumber} ` +
            `(salvo hoje: série ${savedNumbering.series}, próximo ${savedNumbering.nextNumber}). ` +
            'Confira série e próximo número com o contador e com o portal da SEFAZ antes de ' +
            'continuar: número errado consome numeração e pode exigir inutilização. Confirmar?',
          )) return
    }
    try {
      const membership = await getCurrentStoreMembership()
      if (membership.role !== 'owner') {
        fail('Somente o proprietário pode habilitar ou bloquear a emissão NFC-e.')
        return
      }
    } catch (membershipError) {
      fail(membershipError instanceof Error
        ? `Não foi possível verificar a permissão do proprietário: ${membershipError.message}`
        : 'Não foi possível verificar a permissão do proprietário.')
      return
    }
    if (enabled && nfceEnvironment === 'producao') {
      if (!nfceProductionConfirmed) {
        fail('Marque a confirmação explícita de produção antes de habilitar a NFC-e em produção.')
        return
      }
      if (!window.confirm(
        'ATENÇÃO: isso habilita a emissão de NFC-e em PRODUÇÃO, com valor fiscal real. ' +
        `Série ${typedNumbering.series}, próximo número ${typedNumbering.nextNumber} em produção. ` +
        'Confirme que a loja está credenciada para NFC-e na SEFAZ da UF, que o CSC e o ' +
        'certificado A1 são os da loja e que os perfis tributários foram validados com o contador.',
      )) return
    } else if (enabled && !window.confirm(
      `Habilitar a transmissão de NFC-e somente em homologação ` +
      `(série ${typedNumbering.series}, próximo número ${typedNumbering.nextNumber})? ` +
      'Nenhuma nota será enviada agora.',
    )) return
    if (!enabled && !window.confirm(
      'Bloquear novas emissões de NFC-e? A numeração salva não é alterada. ' +
      'Transmissões pendentes ainda exigem consulta antes de qualquer nova tentativa.',
    )) return

    setSaving(true)
    setNfceActionFeedback(null)
    // Bloquear nunca envia serie/numero/natureza: nao altera contador de
    // nenhum ambiente. Habilitar so envia o que mudou neste ambiente.
    const numberingPayload = activationNumberingPayload({
      enabled,
      typed: typedNumbering,
      saved: savedNumbering,
    })
    const { error } = await supabase.rpc('set_nfce_emission_enabled', {
      p_environment: nfceEnvironment,
      p_enabled: enabled,
      p_production_confirmed: productionConfirmationFlag(),
      ...numberingPayload,
      p_nature_operation: enabled &&
          nfceNatureOperation.trim() !== (savedFiscalConfig?.natureOperation || '')
        ? nfceNatureOperation.trim() || null
        : null,
    })
    if (error) {
      fail(`Não foi possível ${enabled ? 'habilitar' : 'bloquear'} a NFC-e: ${error.message}. Confirme se as migrations fiscais foram aplicadas.`)
    } else {
      setNfceEnabled(enabled)
      setNfceAuthorizationMode(enabled ? nfceEnvironment : 'blocked')
      if (enabled) {
        setNfceNumberingSaved(current => ({
          ...current,
          [nfceEnvironment]: typedNumbering,
        }))
        setSavedFiscalConfig(current => current
          ? { ...current, natureOperation: nfceNatureOperation.trim() }
          : current)
      }
      const text = enabled
        ? `Emissão NFC-e habilitada em ${nfceEnvironment} (série ${typedNumbering.series}, próximo número ${typedNumbering.nextNumber}). Nenhuma nota foi transmitida ainda.`
        : 'Novas emissões de NFC-e bloqueadas, sem alterar a numeração. Consulte qualquer transmissão pendente antes de tentar novamente.'
      setMessage(text)
      setNfceActionFeedback({ kind: 'success', text })
    }
    setSaving(false)
  }

  async function emitNfceForSelectedSale() {
    if (!supabase || emittingNfce) return
    const fail = (text: string) => {
      setMessage(text)
      setNfceActionFeedback({ kind: 'error', text })
    }
    const sale = testSales.find(item => item.id === selectedTestSaleId)
    if (!sale || !company) {
      fail('Selecione uma venda concluída e configure os dados da empresa.')
      return
    }
    // Prontidao completa (valores salvos) antes de qualquer reserva. O teste
    // de conexao e refeito logo abaixo, entao ele nao bloqueia aqui.
    const readiness = currentNfceReadiness()
    const notReady = readiness.filter(item =>
      !item.ok && item.label !== 'Teste de conexão com a SEFAZ')
    if (notReady.length > 0) {
      fail(
        'NFC-e não está pronta; nenhuma numeração foi reservada. Pendências: ' +
        notReady.map(item => `${item.label} (${item.detail})`).join('; '),
      )
      return
    }
    if (!savedFiscalConfig) {
      fail('Salve os dados fiscais da loja na etapa 1 antes de emitir.')
      return
    }
    const consumerCheck = checkConsumerDocument(nfceConsumerDocument)
    if (!consumerCheck.ok) {
      fail(consumerCheck.message)
      return
    }
    // Pre-validacao da venda e dos perfis ANTES de reservar numeracao.
    const prevalidation = validateSaleForNfce({
      sale: {
        number: sale.number,
        discount: Number(sale.discount || 0),
        total: Number(sale.total),
        items: sale.sale_items.map(item => ({
          name: item.name,
          quantity: Number(item.quantity),
          unit_price: Number(item.unit_price),
          total: Number(item.total),
        })),
        payments: sale.sale_payments.map(payment => ({
          method: payment.method,
          amount: Number(payment.amount),
        })),
      },
      consumerDocument: nfceConsumerDocument,
    })
    const profileMissing: string[] = []
    for (const item of sale.sale_items) {
      const profile = salesProfileFor(item.products)
      const missing = getNfeSalesProfileMissingFields(
        profile, savedFiscalConfig.crt, false,
        { requireConfirmation: nfceEnvironment === 'producao' },
      )
      profileMissing.push(...missing.map(field => `${item.name}: ${field}`))
      const cfop = String(profile?.cfop || '')
      if (cfop && !cfop.startsWith('5')) {
        profileMissing.push(`${item.name}: CFOP de operação interna (5xxx) para NFC-e`)
      }
    }
    const preMissing = [...prevalidation.missing, ...profileMissing]
    if (preMissing.length > 0) {
      fail(
        'NFC-e bloqueada na pré-validação; nenhuma numeração foi reservada. Pendências: ' +
        [...new Set(preMissing)].join(', ') + '.',
      )
      return
    }
    if (nfceEnvironment === 'producao') {
      if (!nfceProductionConfirmed) {
        fail('Marque a confirmação explícita de produção antes de emitir NFC-e em produção.')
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
    setNfceActionFeedback(null)
    setMessage('Testando o serviço NFC-e da SEFAZ antes de reservar numeração...')
    let documentId: string | null = null
    let documentResultRecorded = false
    let bridgeAttempted = false
    const savedNumbering = nfceNumberingSaved[nfceEnvironment]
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
      // Unicidade fiscal por venda e ambiente: homologacao nao bloqueia producao.
      const { data: existingDocuments, error: existingError } = await supabase
        .from('fiscal_documents')
        .select('id,status,document_type,environment')
        .eq('sale_id', sale.id)
        .eq('environment', nfceEnvironment)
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
      // Numero reciclado nao muda o proximo exibido (continua o contador).
      const afterReservation = nextNumberAfterReservation(
        savedNumbering.nextNumber, Number(reservation.number),
      )
      setNfceNextNumber(String(afterReservation.displayNextNumber))
      setNfceNumberingSaved(current => ({
        ...current,
        [nfceEnvironment]: {
          series: Number(reservation.series),
          nextNumber: afterReservation.displayNextNumber,
        },
      }))

      const bridgeSession = await getBridgeSupabaseSession()
      bridgeAttempted = true
      const response = await bridgeFetch('/fiscal/nfce/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: reservedDocumentId,
          supabase: bridgeSession,
          ...buildNfeRequestPayload(sale, company, {
            environment: nfceEnvironment,
            productionConfirmed: productionConfirmationFlag(),
            crt: savedFiscalConfig.crt,
            series: reservation.series,
            number: reservation.number,
            naturezaOperacao: savedFiscalConfig.natureOperation || 'VENDA AO CONSUMIDOR',
            uf: String(company.state_code || '').toUpperCase(),
            troco: prevalidation.troco,
          }, {
            document: onlyDigits(nfceConsumerDocument),
            name: nfceConsumerName.trim(),
          }, {
            uf: String(company.state_code || '').toUpperCase(),
            municipalityCode: savedFiscalConfig.ibgeCode,
          }),
        }),
      }, 120000)
      const result = await response.json()
      if (!response.ok || !result.success) {
        const status = classifyNfceRecordStatus(result)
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
        if (status === 'not_transmitted') {
          // Numero volta a ser reciclavel; proximo exibido e o contador salvo.
          setNfceNextNumber(String(afterReservation.displayNextNumber))
        }
        await loadFiscalDocuments()
        fail(status === 'transmitting'
          ? `${result.error || 'Resposta da SEFAZ não confirmada.'} Não tente novamente com esta numeração até consultar seu estado na lista de documentos.`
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
      const successText = saved.uploadErrorMessage
        ? `NFC-e autorizada pela SEFAZ, mas o upload dos documentos falhou: ${saved.uploadErrorMessage}.`
        : `NFC-e autorizada em ${result.environment}. Protocolo ${result.protocol}; chave ${result.accessKey}. O DANFE NFC-e foi baixado em PDF.` +
          (result.clockWarning ? ` ${result.clockWarning}` : '')
      setMessage(successText)
      setNfceActionFeedback({ kind: 'success', text: successText })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível emitir a NFC-e.'
      if (documentId && !documentResultRecorded) {
        // Excecao antes de chamar o bridge: prova de nao transmissao, libera
        // o numero. Depois da chamada: estado incerto, so consultar.
        const status = bridgeAttempted ? 'transmitting' : 'not_transmitted'
        const { error: recordError } = await supabase.rpc('record_nfce_result', {
          p_document_id: documentId,
          p_status: status,
          p_sefaz_message: message,
        })
        if (recordError) {
          fail(`${message} Não foi possível atualizar o documento reservado: ${recordError.message} Use "Recuperar pendente" na lista de documentos.`)
        } else if (status === 'not_transmitted') {
          fail(`${message} Nenhuma nota foi transmitida e a numeração foi liberada para reutilização.`)
        } else {
          fail(`${message} A numeração foi reservada e a transmissão pode ter acontecido; consulte o estado na lista de documentos antes de tentar novamente.`)
        }
        await loadFiscalDocuments().catch(() => {})
      } else {
        fail(message)
      }
    } finally {
      setEmittingNfce(false)
      // CPF/nome do consumidor nao persistem entre emissoes (bug 11).
      setNfceConsumerDocument('')
      setNfceConsumerName('')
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
          // Sem UF: o bridge deriva a UF da chave de acesso.
          uf: '',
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
        const consultText = result.status === 'denied'
          ? (result.message || 'NFC-e denegada pela SEFAZ; a numeração foi consumida e não pode ser reutilizada.')
          : `SEFAZ cStat ${result.sefazStatus || 'indisponível'}: ${result.message || 'a situação continua pendente.'}`
        setMessage(consultText)
        setNfceActionFeedback({ kind: 'error', text: consultText })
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


  // Recuperacao guiada de documento preso em 'transmitting' sem chave:
  // confere o documento no banco; sem chave e sem XML assinado, nada foi
  // transmitido (o XML e vinculado antes do envio) e a RPC guardada libera
  // a numeracao. Com chave/XML, o caminho e consultar a SEFAZ.
  async function recoverPendingNfceDocument(document: typeof documents[number]) {
    if (!supabase || emittingNfce) return
    setEmittingNfce(true)
    try {
      const { data: savedDocument, error: documentError } = await supabase
        .from('fiscal_documents')
        .select('xml_signed,access_key,status,series,number,environment')
        .eq('id', document.id)
        .single()
      if (documentError) throw new Error(documentError.message)
      const action = pendingRecoveryAction({
        status: savedDocument.status,
        access_key: savedDocument.access_key,
        xml_signed: savedDocument.xml_signed,
      })
      if (action === 'consult' && savedDocument.access_key) {
        setEmittingNfce(false)
        await consultNfceDocument({ ...document, access_key: savedDocument.access_key })
        return
      }
      if (action === 'blocked_key_without_xml') {
        throw new Error(
          'Este documento tem chave de acesso mas não tem XML assinado guardado. ' +
          'Não retransmita nem libere a numeração: confira a chave no portal da SEFAZ ' +
          'e fale com o suporte/contador.',
        )
      }
      if (action !== 'release_untransmitted') {
        await loadFiscalDocuments()
        setMessage('Este documento não está mais pendente; a lista foi atualizada.')
        return
      }
      if (!window.confirm(
        `Liberar a NFC-e série ${savedDocument.series} nº ${savedDocument.number} ` +
        `(${savedDocument.environment}) como NÃO transmitida?\n\n` +
        'O documento não tem chave nem XML assinado, e o sistema vincula o XML ' +
        'antes de transmitir — ou seja, nada foi enviado à SEFAZ e a numeração ' +
        'pode ser reutilizada. A liberação fica registrada.',
      )) return
      const { error: releaseError } = await supabase.rpc(
        'release_untransmitted_nfce_document',
        { p_document_id: document.id },
      )
      if (releaseError) {
        throw new Error(
          `Não foi possível liberar o documento: ${releaseError.message}. ` +
          'Confirme se a migration 202612260014 foi aplicada.',
        )
      }
      await loadFiscalDocuments()
      const text =
        `Documento série ${savedDocument.series} nº ${savedDocument.number} liberado como ` +
        'não transmitido. A venda pode emitir de novo e a numeração será reutilizada.'
      setMessage(text)
      setNfceActionFeedback({ kind: 'success', text })
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Não foi possível recuperar o documento pendente.'
      setMessage(text)
      setNfceActionFeedback({ kind: 'error', text })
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
        fetchAllPages<NfeFiscalProduct>((from, to) => supabase!
          .from('products').select('id,name,status,product_nfe_sales_profiles(*)')
          .eq('store_id', storeId).order('id').range(from, to) as PromiseLike<{ data: NfeFiscalProduct[] | null; error: { message: string } | null }>),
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
      setCompany(store as typeof company)
      const savedUf = resolveUf(store?.state_code)
      setInvalidSavedUf(savedUf.invalidSavedValue)
      if (savedUf.invalidSavedValue) setIssuerDirty(true)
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
        stateCode: resolveUf(store?.state_code).uf,
      })
      await loadNfeTestSales()
      setNfeEnabled(Boolean(fiscal?.nfe_enabled))
      setNfeAuthorizationMode(fiscal?.nfe_authorization_mode || 'blocked')
      setNfceEnabled(Boolean(fiscal?.nfce_enabled))
      setNfceAuthorizationMode(fiscal?.nfce_authorization_mode || 'blocked')
      const loadedEnvironment: NfceEnvironment =
        fiscal?.nfce_environment === 'producao' ? 'producao' : 'homologacao'
      setNfceEnvironment(loadedEnvironment)
      // Serie/proximo numero POR AMBIENTE (nunca o contador legado).
      const loadedNumbering = numberingByEnvironment(fiscal)
      setNfceNumberingSaved(loadedNumbering)
      setNfceSeries(String(loadedNumbering[loadedEnvironment].series))
      setNfceNextNumber(String(loadedNumbering[loadedEnvironment].nextNumber))
      setNfceNatureOperation(fiscal?.nfce_nature_operation || 'VENDA AO CONSUMIDOR')
      setSavedFiscalConfig(fiscal ? {
        crt: fiscal.nfe_crt || '',
        ibgeCode: fiscal.ibge_municipality_code || '',
        uf: String(store?.state_code || fiscal.uf || '').toUpperCase(),
        natureOperation: fiscal.nfce_nature_operation || 'VENDA AO CONSUMIDOR',
      } : null)
      if (fiscal) {
        setForm({
          environment: fiscal.environment || 'homologacao',
          nfeSeries: String(fiscal.nfe_series || 1),
          nfeNextNumber: String(fiscal.nfe_next_number || 1),
          nfeCrt: fiscal.nfe_crt || '',
          nfeNatureOperation: fiscal.nfe_nature_operation || '',
          nfeConsumerFinal: '',
          nfeBuyerPresence: '',
          uf: resolveUf(fiscal.uf || store?.state_code).uf,
          municipalityCode: fiscal.ibge_municipality_code || '',
          municipalityName: store?.city || '',
          municipalRegistration: fiscal.municipal_registration || '',
        })
      }
      await loadFiscalDocuments().catch(() => {})
      void checkLocalBridge()
      void loadNfceCscStatus(loadedEnvironment)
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
    if (!isValidUf(form.uf)) missingFields.push('UF válida da loja (escolha na lista)')
    if (!/^\d{7}$/.test(form.municipalityCode)) {
      missingFields.push('código IBGE municipal com 7 dígitos')
    } else if (isValidUf(form.uf) && !ibgeMatchesUf(form.municipalityCode, form.uf)) {
      missingFields.push(`código IBGE de um município de ${form.uf.toUpperCase()}`)
    }
    if (missingFields.length) {
      setMessage(`Complete estes dados antes de salvar os dados fiscais da loja: ${missingFields.join(', ')}.`, 'error')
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
      setMessage(`Não foi possível salvar os dados fiscais da loja: ${error.message}`, 'error')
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

    if (!savedFiscalConfig || savedFiscalConfig.crt !== form.nfeCrt ||
        savedFiscalConfig.ibgeCode !== form.municipalityCode ||
        savedFiscalConfig.uf !== form.uf.toUpperCase()) {
      setNfceConnectionTested(false)
    }
    setSavedFiscalConfig(current => ({
      crt: form.nfeCrt,
      ibgeCode: form.municipalityCode,
      uf: form.uf.toUpperCase(),
      natureOperation: current?.natureOperation || nfceNatureOperation.trim(),
    }))
    setMessage('Dados fiscais salvos (UF, IBGE e CRT). Confira a etapa 3: série, próximo número e CSC do ambiente.', 'success')
    setSaving(false)
  }


  if (loading) return <><div className="title-row"><div><h1>Integração Fiscal</h1></div></div><section className="panel placeholder"><Settings size={38}/><p>Carregando configuração...</p></section></>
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
  const ibgeSuggestion = suggestIbgeCode(issuerForm.city || form.municipalityName, issuerForm.stateCode)
  // Checklist somente com valores SALVOS; digitacao nao salva aparece como
  // pendencia em "Configuração salva" e bloqueia a emissao.
  const nfceReadiness = currentNfceReadiness()
  const nfceReady = nfceReadiness.every(item => item.ok)
  const savedNumberingForEnvironment = nfceNumberingSaved[nfceEnvironment]
  return (
    <>
      <div className="title-row"><div><span className="title-icon"><CreditCard size={21}/></span><div><h1>Configuração Fiscal</h1><p>NFC-e modelo 65 — siga as etapas 1, 2 e 3</p></div></div></div>
      <nav className="fiscal-tabs fiscal-steps" aria-label="Etapas da configuração fiscal">
        <button type="button" className={fiscalTab === 'loja' ? 'active' : ''} onClick={() => setFiscalTab('loja')}>1 · Dados da loja</button>
        <button type="button" className={fiscalTab === 'certificado' ? 'active' : ''} onClick={() => setFiscalTab('certificado')}>2 · Certificado A1</button>
        <button type="button" className={fiscalTab === 'nfce' ? 'active' : ''} onClick={() => setFiscalTab('nfce')}>3 · NFC-e</button>
      </nav>
      <div className="panel fiscal-panel">
        <div className="fiscal-company">
          <span>Empresa</span>
          <strong>{company?.trade_name || company?.legal_name || '-'}</strong>
          <small>CNPJ {company?.cnpj || '-'} • IE {company?.state_registration || 'Não informado'} • {company?.tax_regime || '-'}</small>
        </div>
        <div hidden={fiscalTab !== 'loja'}>
        <form onSubmit={event => { event.preventDefault(); void saveIssuerProfile() }}>
        <section className="nfe-issuer-profile">
          <div className="nfe-profile-editor-heading">
            <div><h2>Etapa 1 — Dados da loja</h2><p>Salve os dados confirmados da empresa sem precisar configurar ou enviar o certificado.</p></div>
            {issuerDirty && <span className="pending">Alterações não salvas</span>}
          </div>
          <div className="form-grid fiscal-grid">
            <label>Razão social<input value={issuerForm.legalName} onChange={event => updateIssuerField('legalName', event.target.value)} /></label>
            <label>Nome fantasia<input value={issuerForm.tradeName} onChange={event => updateIssuerField('tradeName', event.target.value)} /></label>
            <label>CNPJ<input value={issuerForm.cnpj} onChange={event => updateIssuerField('cnpj', onlyDigits(event.target.value))} maxLength={14} inputMode="numeric" /><FiscalFieldCheck check={checkCnpj(issuerForm.cnpj)} /></label>
            <label>Inscrição estadual<input value={issuerForm.stateRegistration} onChange={event => updateIssuerField('stateRegistration', event.target.value)} /><FiscalFieldCheck check={checkStateRegistration(issuerForm.stateRegistration)} /></label>
            <label>Regime tributário
              <select value={issuerForm.taxRegime} onChange={event => updateIssuerField('taxRegime', event.target.value)}>
                <option value="">Selecione conforme contador</option>
                <option value="mei">MEI</option><option value="simples">Simples Nacional</option>
                <option value="presumido">Lucro Presumido</option><option value="real">Lucro Real</option>
              </select>
            </label>
            <label>CEP<input value={issuerForm.postalCode} onChange={event => updateIssuerField('postalCode', onlyDigits(event.target.value))} maxLength={8} inputMode="numeric" /><FiscalFieldCheck check={checkCep(issuerForm.postalCode)} /></label>
            <label>Logradouro<input value={issuerForm.street} onChange={event => updateIssuerField('street', event.target.value)} /></label>
            <label>Número<input value={issuerForm.number} onChange={event => updateIssuerField('number', event.target.value)} /></label>
            <label>Complemento<input value={issuerForm.complement} onChange={event => updateIssuerField('complement', event.target.value)} /></label>
            <label>Bairro<input value={issuerForm.neighborhood} onChange={event => updateIssuerField('neighborhood', event.target.value)} /></label>
            <label>Município<input value={issuerForm.city} onChange={event => updateIssuerField('city', event.target.value)} /></label>
            <label>UF da loja
              <select value={resolveUf(issuerForm.stateCode).uf} onChange={event => updateIssuerField('stateCode', event.target.value)}>
                {BRAZIL_UFS.map(uf => <option key={uf.code} value={uf.code}>{uf.code} — {uf.name}</option>)}
              </select>
              {invalidSavedUf
                ? <small className="fiscal-field-error">A UF estava salva errada ("{invalidSavedUf}"). Já deixamos {resolveUf(issuerForm.stateCode).uf} selecionado: confira e clique em salvar.</small>
                : <FiscalFieldCheck check={checkUf(issuerForm.stateCode)} />}
            </label>
            <label>Responsável fiscal/legal<input value={issuerForm.responsibleName} onChange={event => updateIssuerField('responsibleName', event.target.value)} /></label>
            <label>CPF do responsável<input value={issuerForm.responsibleCpf} onChange={event => updateIssuerField('responsibleCpf', onlyDigits(event.target.value))} maxLength={11} /></label>
            <label>E-mail fiscal<input type="email" value={issuerForm.email} onChange={event => updateIssuerField('email', event.target.value)} /></label>
            <label>Telefone<input value={issuerForm.phone} onChange={event => updateIssuerField('phone', event.target.value)} /></label>
          </div>
          <small>Regime e endereço são salvos no cadastro da loja. Somente o proprietário pode confirmar alterações cadastrais.</small>
          <button type="submit" className="secondary-button" disabled={saving || !issuerDirty}>
            {saving ? 'Salvando...' : 'Salvar cadastro do emitente'}
          </button>
        </section>
        </form>
        <form onSubmit={saveNfe}>
        <div className="fiscal-shared-fields">
          <div className="form-grid fiscal-grid">
          <label>Ambiente NFC-e (etapa 3)<input readOnly aria-readonly="true" value={nfceEnabled && nfceAuthorizationMode === nfceEnvironment
            ? (nfceEnvironment === 'producao' ? 'Produção habilitada (valor fiscal real)' : 'Homologação habilitada (sem valor fiscal)')
            : `Emissão bloqueada — ambiente selecionado: ${nfceEnvironment === 'producao' ? 'produção' : 'homologação'}`} /><small>Quem manda é a etapa 3: nesta tela é só NFC-e modelo 65.</small></label>
          <label>UF usada na NFC-e
            <input value={resolveUf(issuerForm.stateCode).uf} readOnly aria-readonly="true" />
            <FiscalFieldCheck check={checkUf(resolveUf(issuerForm.stateCode).uf)} />
            <small>Vem dos Dados da loja acima, sem campo duplicado.</small>
          </label>
          <label>Código IBGE do município
            <input value={form.municipalityCode} onChange={e => setForm({...form,municipalityCode:onlyDigits(e.target.value)})} placeholder="7 dígitos" maxLength={7} inputMode="numeric" />
            <FiscalFieldCheck check={checkIbge(form.municipalityCode, issuerForm.stateCode)} />
            {ibgeSuggestion && form.municipalityCode !== ibgeSuggestion && (
              <button type="button" className="secondary-button" onClick={() => setForm(current => ({ ...current, municipalityCode: ibgeSuggestion }))}>
                Usar {ibgeSuggestion} (Açailândia/MA)
              </button>
            )}
          </label>
              <label>CRT da loja (confirme com o contador)
                <select value={form.nfeCrt} disabled={issuerForm.taxRegime === 'mei'} onChange={e => setForm({...form,nfeCrt:e.target.value})}>
                  <option value="">Selecione</option>
                  {crtOptions.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </label>
          <label>Nome do município<input value={form.municipalityName} onChange={e => setForm({...form,municipalityName:e.target.value})} placeholder="Ex.: Açailândia" /></label>
          </div>
        </div>
        <button type="submit" className="auth-submit fiscal-save" disabled={saving}>{saving ? 'Salvando...' : 'Salvar dados fiscais da loja (UF, IBGE e CRT)'}</button>
        {message && fiscalTab === 'loja' && <div className={`auth-message${messageKind === 'success' ? ' import-result' : ''}`} role={messageKind === 'error' ? 'alert' : 'status'}>{message}</div>}
        </form>
        </div>
        <section className="fiscal-certificate-step" hidden={fiscalTab !== 'certificado'}>
          <h2>Etapa 2 — Certificado A1</h2>
          <p>Escolha o arquivo do certificado da loja e digite a senha na janela local. Fica só neste computador.</p>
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
          <small className="fiscal-shared-hint">O seletor de arquivo e a senha abrem em janela nativa do Electron; o PFX/P12 e a senha não passam pelo frontend remoto nem pelo Supabase. O A1 é criptografado pelo sistema operacional.</small>
        </section>
        <section className="nfce-csc-section" hidden={fiscalTab !== 'nfce'}>
          <h2>Etapa 3 — NFC-e modelo 65</h2>
          <div className="nfce-readiness" aria-label="Prontidão da NFC-e">
            <strong>Está tudo pronto?</strong>
            <ul>{nfceReadiness.map(item => (
              <li key={item.label} className={item.ok ? 'complete' : ''}>
                {item.ok ? <CircleCheck size={17}/> : <CircleAlert size={17}/>}
                <div><strong>{item.label}</strong><small>{item.detail}</small></div>
              </li>
            ))}</ul>
            <button type="button" className="secondary-button" onClick={onOpenTaxReview}>
              Confirmar perfil tributário dos produtos
            </button>
          </div>
          <p>
            Emissão síncrona com QR Code, certificado A1 e CSC locais. Produção só é
            liberada com habilitação explícita do proprietário e confirmação nesta tela;
            nada é transmitido sem você clicar em emitir.
          </p>
          <div className="form-grid fiscal-grid">
            <label>Ambiente NFC-e
              <select
                value={nfceEnvironment}
                onChange={event => changeNfceEnvironment(event.target.value as NfceEnvironment)}
              >
                <option value="homologacao">Homologação (sem valor fiscal)</option>
                <option value="producao">Produção (valor fiscal real)</option>
              </select>
            </label>
            <label>Série NFC-e em {nfceEnvironment}<input type="number" min="1" max="999" value={nfceSeries} onChange={event => setNfceSeries(event.target.value)} /><FiscalFieldCheck check={checkNfceSeries(nfceSeries)} /></label>
            <label>Próximo número NFC-e em {nfceEnvironment}<input type="number" min="1" max={NFCE_MAX_NUMBER} value={nfceNextNumber} onChange={event => setNfceNextNumber(event.target.value)} /><FiscalFieldCheck check={checkNfceNextNumber(nfceNextNumber)} /></label>
            <p className="fiscal-warning wide">
              Confira série e próximo número de {nfceEnvironment} com o contador e com o portal
              da SEFAZ antes de habilitar ou emitir (salvo hoje: série {savedNumberingForEnvironment.series},
              próximo número {savedNumberingForEnvironment.nextNumber}). Homologação e produção têm
              contadores separados; número errado consome numeração e pode exigir inutilização.
            </p>
            <label>Natureza da operação<input value={nfceNatureOperation} onChange={event => setNfceNatureOperation(event.target.value)} /></label>
            <label>CSC ID de {nfceEnvironment}
              <input value={nfceCscId} onChange={event => setNfceCscId(event.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="Número pequeno, ex.: 2" />
              <FiscalFieldCheck check={nfceCscConfigured && !nfceCscId && !nfceCscSharedLegacy ? { ok: true, message: `CSC de ${nfceEnvironment} já salvo neste computador (ID ${nfceCscStatusCscId || 'guardado'}).` } : nfceCscSharedLegacy && !nfceCscId ? { ok: false, message: `CSC antigo sem ambiente (ID ${nfceCscStatusCscId || 'guardado'}): confira se é de ${nfceEnvironment} e salve de novo neste ambiente.` } : checkCscId(nfceCscId)} />
            </label>
            <label>Código CSC de {nfceEnvironment}
              <input type="password" value={nfceCsc} onChange={event => setNfceCsc(event.target.value)} placeholder="Código secreto" autoComplete="off" />
              <FiscalFieldCheck check={nfceCscConfigured && !nfceCsc && !nfceCscSharedLegacy ? { ok: true, message: `Código CSC de ${nfceEnvironment} já guardado neste computador.` } : checkCscCode(nfceCsc)} />
            </label>
            <label>CPF/CNPJ do consumidor (opcional)<input value={nfceConsumerDocument} onChange={event => setNfceConsumerDocument(onlyDigits(event.target.value))} maxLength={14} inputMode="numeric" /><FiscalFieldCheck check={checkConsumerDocument(nfceConsumerDocument)} /></label>
            <label>Nome do consumidor (opcional)<input value={nfceConsumerName} onChange={event => setNfceConsumerName(event.target.value)} /></label>
            <label className="wide">Venda concluída (últimas 20)
              <select value={selectedTestSaleId} onChange={event => { setSelectedTestSaleId(event.target.value); setNfceConsumerDocument(''); setNfceConsumerName('') }}>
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
            <p className="fiscal-warning">
              Produção é separada da homologação: salve aqui o CSC de produção
              (é outro código, pego no portal da SEFAZ), confira série e próximo
              número de produção com o contador e clique em “Testar conexão
              SEFAZ NFC-e (producao)” — o teste só consulta o serviço, não emite
              nota nem consome numeração. Só depois habilite a emissão em produção.
            </p>
          )}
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
            <button type="button" disabled={!bridgeOnline || savingNfceCsc} onClick={() => void saveNfceCsc()}>
              {savingNfceCsc ? 'Salvando CSC...' : `Salvar CSC de ${nfceEnvironment} neste computador`}
            </button>
            {nfceCscFeedback && (
              <span
                role="status"
                aria-live="polite"
                className={nfceCscFeedback.kind === 'success' ? 'nfce-csc-feedback success' : 'nfce-csc-feedback error'}
              >
                {nfceCscFeedback.kind === 'success' ? '✓ ' : '⚠ '}{nfceCscFeedback.text}
              </span>
            )}
            {nfceCscConfigured && <button type="button" className="secondary-button" onClick={() => void clearNfceCsc()}>{`Remover CSC de ${nfceEnvironment}`}</button>}
            <button type="button" className="secondary-button" onClick={() => void loadNfceCscStatus()}>Consultar configuração local</button>
            <button type="button" className="secondary-button" disabled={!bridgeOnline || !hasCertificate || testingNfceConnection} onClick={() => void testNfceConnection()}>
              {testingNfceConnection ? 'Testando conexão...' : `Testar conexão SEFAZ NFC-e (${nfceEnvironment})`}
            </button>
            {nfceConnectionFeedback && (
              <span role="status" aria-live="polite" className={nfceConnectionFeedback.kind === 'success' ? 'nfce-csc-feedback success' : 'nfce-csc-feedback error'}>
                {nfceConnectionFeedback.kind === 'success' ? '✓ ' : '⚠ '}{nfceConnectionFeedback.text}
              </span>
            )}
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
            {nfceEnabled && nfceAuthorizationMode === nfceEnvironment &&
              nfceNumberingOrNatureDirty() && (
              <button
                type="button"
                className="secondary-button"
                disabled={saving}
                onClick={() => void setNfceActivation(true)}
              >
                Salvar série, próximo número e natureza de {nfceEnvironment}
              </button>
            )}
            <button
              type="button"
              disabled={emittingNfce || !selectedTestSaleId || !nfceReady}
              title={nfceReady
                ? undefined
                : 'Complete o checklist "Está tudo pronto?" antes de emitir.'}
              onClick={() => void emitNfceForSelectedSale()}
            >
              {emittingNfce ? 'Emitindo...' : `Emitir NFC-e da venda em ${nfceEnvironment}`}
            </button>
            {nfceActionFeedback && (
              <span
                role={nfceActionFeedback.kind === 'success' ? 'status' : 'alert'}
                aria-live="polite"
                className={nfceActionFeedback.kind === 'success' ? 'nfce-csc-feedback success' : 'nfce-csc-feedback error'}
              >
                {nfceActionFeedback.kind === 'success' ? '✓ ' : '⚠ '}{nfceActionFeedback.text}
              </span>
            )}
            {!nfceReady && (
              <small>Botão Emitir liberado quando o checklist acima estiver todo verde.</small>
            )}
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
        {message && fiscalTab !== 'loja' && <div className={`auth-message${messageKind === 'success' ? ' import-result' : ''}`} role={messageKind === 'error' ? 'alert' : 'status'}>{message}</div>}
        <div className="fiscal-documents" hidden={fiscalTab !== 'nfce'}>
          <h2>Documentos fiscais (últimos 50 + todos os pendentes)</h2>
          <button type="button" onClick={() => void loadFiscalDocuments().catch(error => setMessage(error instanceof Error ? error.message : 'Não foi possível atualizar os documentos fiscais.'))}>
            Atualizar documentos
          </button>
          <p><small>Documento autorizado com reconciliação pendente ainda não foi confirmado por consulta direta à SEFAZ/DF-e; a atestação do desktop, sozinha, não é prova de autorização.</small></p>
          {displayedDocuments.length === 0 ? (
            <p>{documentsLoadError ? `Falha ao carregar documentos fiscais: ${documentsLoadError}` : documentsLoaded ? 'Nenhum documento fiscal gerado.' : 'Carregando documentos fiscais...'}</p>
          ) : (
            <table>
              <thead><tr><th>Documento</th><th>Série/Número</th><th>Data</th><th>Valor da venda</th><th>Ambiente</th><th>Status</th><th>Chave / Protocolo</th><th>Reconciliação</th><th>Motivo SEFAZ</th><th>Ação</th></tr></thead>
              <tbody>{displayedDocuments.map(document => (
                <tr key={document.id}>
                  <td>{document.document_type === 'nfe' ? 'NF-e (antiga)' : 'NFC-e 65'}</td>
                  <td>{document.series}/{document.number}</td>
                  <td>{new Date(document.created_at).toLocaleString('pt-BR')}</td>
                  <td>{(() => { const sale = Array.isArray(document.sales) ? document.sales[0] : document.sales; return sale ? Number(sale.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '-' })()}</td>
                  <td>{document.environment === 'producao' ? 'Produção' : 'Homologação'}</td>
                  <td>{({ pending: 'Pendente', transmitting: 'Aguardando confirmação', authorized: 'Autorizada', rejected: 'Rejeitada', denied: 'Denegada', cancelled: 'Cancelada', contingency: 'Contingência', not_transmitted: 'Não transmitida' } as Record<string, string>)[document.status] || document.status}</td>
                  <td><small>{document.access_key || 'sem chave'}{document.protocol ? ` / ${document.protocol}` : ''}</small></td>
                  <td>{document.status === 'authorized'
                    ? (document.reconciliation_status === 'reconciled' ? 'Reconciliado' : 'Não reconciliado')
                    : '-'}</td>
                  <td><small>{document.sefaz_status ? `cStat ${document.sefaz_status} ` : ''}{document.sefaz_message || ''}</small></td>
                  <td>
                    {(document.status === 'transmitting' || document.status === 'pending') && document.access_key
                        ? <button type="button" disabled={emittingTestNfe || emittingNfce} onClick={() => void (document.document_type === 'nfce' ? consultNfceDocument(document) : consultNfeDocument(document))}>Consultar SEFAZ</button>
                        : (document.status === 'transmitting' || document.status === 'pending') &&
                            document.document_type === 'nfce'
                          ? <button type="button" disabled={emittingNfce} onClick={() => void recoverPendingNfceDocument(document)}>Recuperar pendente</button>
                        : document.status === 'transmitting'
                          ? <small>Pendente sem chave: não retransmita; verifique no portal da SEFAZ e com o suporte antes de liberar a venda.</small>
                        : document.status === 'authorized' && document.access_key
                          ? <><button type="button" onClick={() => void reprintStoredDanfe(document)}>Reimprimir DANFE</button>{' '}<button type="button" onClick={() => void downloadStoredNfeDanfe(document)}>Ver DANFE (PDF)</button></>
                        : '-'}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </div>
    </>
  )
}

export function StockPage() {
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editingId, setEditingId] = useState('')
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  async function loadStock() {
    if (!supabase) return
    const { data, error: loadError } = await fetchAllPages<Product>((from, to) =>
      supabase!.from('products')
        .select('*,categories!products_category_id_fkey(name)')
        .order('name').order('id').range(from, to) as PromiseLike<{ data: Product[] | null; error: { message: string } | null }>)
    if (loadError) {
      setError(friendlyDbErrorMessage(loadError, 'Não foi possível carregar o estoque agora. Tente de novo.'))
    } else setError('')
    setProducts(data)
    setLoading(false)
  }
  useEffect(() => {
    void loadStock()
  }, [])
  // Ajuste em campo da propria tela: window.prompt/alert nao existem no
  // Electron e o clique morria sem retorno.
  async function saveStock(product: Product) {
    if (!supabase || saving) return
    const newStock = parseLooseNumber(draft)
    if (!Number.isFinite(newStock) || newStock < 0 || decimalPlacesOf(draft) > 3) {
      setError(`Estoque inválido para "${product.name}": informe um valor maior ou igual a zero, com até 3 casas decimais.`)
      return
    }
    setSaving(true)
    // Foto antiga (bug 14): se o estoque mudou desde que a tela carregou
    // (venda/compra em outra tela), avisa e recarrega em vez de aplicar
    // a diferenca sobre um numero que ja nao existe.
    const { data: currentProduct, error: currentError } = await supabase
      .from('products').select('stock').eq('id', product.id).maybeSingle()
    if (currentError || !currentProduct) {
      setSaving(false)
      setError('Não foi possível conferir o estoque atual antes do ajuste. Recarregue a tela e tente de novo.')
      return
    }
    if (Number(currentProduct.stock) !== Number(product.stock)) {
      setSaving(false)
      setEditingId('')
      setError(`O estoque de "${product.name}" mudou enquanto você editava: era ${Number(product.stock).toLocaleString('pt-BR')} na tela e agora é ${Number(currentProduct.stock).toLocaleString('pt-BR')}. Nada foi ajustado; confira o valor atual e ajuste de novo se precisar.`)
      setLoading(true)
      await loadStock()
      return
    }
    const difference = roundMoney((newStock - Number(product.stock)) * 1000) / 1000
    if (difference === 0) {
      setSaving(false)
      setEditingId('')
      return
    }
    setError('')
    setNotice('')
    const { error: adjustError } = await supabase.rpc('adjust_product_stock', {
      p_product_id: product.id,
      p_quantity: difference,
      p_reason: 'Ajuste manual de estoque',
    })
    setSaving(false)
    if (adjustError) {
      setError(friendlyDbErrorMessage(adjustError, 'Não foi possível ajustar o estoque agora. Tente de novo.'))
      return
    }
    setEditingId('')
    setNotice(`Estoque de "${product.name}" ajustado para ${newStock.toLocaleString('pt-BR')}.`)
    setLoading(true)
    await loadStock()
  }
  function refreshStock() {
    setLoading(true)
    void loadStock()
  }
  return <><div className="title-row"><div><span className="title-icon"><Warehouse size={21}/></span><div><h1>Estoque</h1><p>Posição atual dos produtos</p></div></div><button className="period" onClick={refreshStock}><Settings size={14}/> Atualizar</button></div>
  {error && <div className="auth-message" role="alert">{error}</div>}
  {notice && <div className="auth-message import-result" role="status">{notice}</div>}
  <section className="panel report-panel"><table><thead><tr><th>Produto</th><th>Categoria</th><th>Estoque</th><th>Mínimo</th><th>Situação</th><th>Ação</th></tr></thead><tbody>{loading ? <tr><td colSpan={6}>Carregando...</td></tr> : products.map(product => <tr key={product.id}><td>{product.name}</td><td>{product.categories?.name || '-'}</td><td>{editingId === product.id
    ? <span className="stock-adjust"><input autoFocus inputMode="decimal" aria-label={`Novo estoque de ${product.name}`} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void saveStock(product); if (event.key === 'Escape') setEditingId('') }} /><button type="button" className="secondary-button" disabled={saving} onClick={() => void saveStock(product)}>{saving ? 'Salvando...' : 'Salvar'}</button><button type="button" className="text-button" disabled={saving} onClick={() => setEditingId('')}>Cancelar</button></span>
    : Number(product.stock).toLocaleString('pt-BR')}</td><td>{Number(product.minimum_stock).toLocaleString('pt-BR')}</td><td><span className={`status ${Number(product.stock) <= Number(product.minimum_stock) ? 'low' : 'active'}`}>{Number(product.stock) <= Number(product.minimum_stock) ? 'Baixo' : 'Normal'}</span></td><td><button className="table-action" disabled={saving} onClick={() => { setEditingId(product.id); setDraft(String(product.stock).replace('.', ',')); setError('') }} title="Ajustar estoque"><Edit3 size={15}/></button></td></tr>)}</tbody></table>{!loading && products.length === 0 && <div className="table-empty">Nenhum produto cadastrado.</div>}</section></>
}

export function ReportsPage() {
  const [sales, setSales] = useState<Array<{id:string;number:string;total:number;created_at:string}>>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  // Padrao mes atual (bug 14): antes carregava TODAS as vendas sempre.
  const [period, setPeriod] = useState<'current_month' | 'previous_month' | 'last_90_days'>('current_month')
  const periodLabel = period === 'current_month'
    ? `mês atual (${new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })})`
    : period === 'previous_month' ? 'mês anterior' : 'últimos 90 dias'
  useEffect(() => {
    if (!supabase) return
    setLoading(true)
    setLoadError('')
    const now = new Date()
    const range = period === 'current_month'
      ? { start: new Date(now.getFullYear(), now.getMonth(), 1), end: new Date(now.getFullYear(), now.getMonth() + 1, 1) }
      : period === 'previous_month'
        ? { start: new Date(now.getFullYear(), now.getMonth() - 1, 1), end: new Date(now.getFullYear(), now.getMonth(), 1) }
        : { start: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000), end: new Date(now.getTime() + 24 * 60 * 60 * 1000) }
    void (async () => {
      const all: Array<{id:string;number:string;total:number;created_at:string}> = []
      const pageSize = 1000
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase.from('sales')
          .select('id,number,total,created_at').eq('status', 'completed')
          .gte('created_at', range.start.toISOString())
          .lt('created_at', range.end.toISOString())
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, from + pageSize - 1)
        if (error) {
          setLoadError(friendlyDbErrorMessage(error, 'Não foi possível carregar as vendas agora. Tente de novo.'))
          setLoading(false)
          return
        }
        all.push(...((data || []) as typeof all))
        if (!data || data.length < pageSize) break
      }
      setSales(all)
      setLoading(false)
    })()
  }, [period])
  const total = sales.reduce((sum, sale) => sum + Number(sale.total), 0)
  function exportSales() {
    const header = 'numero;data;total\n'
    const lines = sales.map(sale =>
      `${sale.number};${new Date(sale.created_at).toLocaleString('pt-BR')};` +
      `${Number(sale.total).toFixed(2).replace('.', ',')}`).join('\n')
    const blob = new Blob(['\uFEFF' + header + lines], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'vendas.csv'
    link.click()
    URL.revokeObjectURL(url)
  }
  return <><div className="title-row"><div><span className="title-icon"><BarChart3 size={21}/></span><div><h1>Relatórios</h1><p>Vendas realizadas — {periodLabel}</p></div></div><label>Período <select aria-label="Período do relatório" value={period} onChange={event => setPeriod(event.target.value as typeof period)}><option value="current_month">Mês atual</option><option value="previous_month">Mês anterior</option><option value="last_90_days">Últimos 90 dias</option></select></label><button className="period" disabled={loading || Boolean(loadError)} onClick={exportSales}><Download size={14}/> Exportar CSV</button></div><section className="panel report-panel"><div className="report-summary"><span>Total vendido ({periodLabel})</span><strong>{loading ? 'Carregando...' : total.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</strong><small>{loading ? 'Carregando vendas...' : `${sales.length} venda(s) no período`}</small></div><table><thead><tr><th>Venda</th><th>Data</th><th>Total</th></tr></thead><tbody>{loading ? <tr><td colSpan={3}>Carregando...</td></tr> : sales.map(sale => <tr key={sale.id}><td>{sale.number}</td><td>{new Date(sale.created_at).toLocaleString('pt-BR')}</td><td>{Number(sale.total).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td></tr>)}</tbody></table>{loadError && <div className="auth-message" role="alert">{loadError}</div>}{!loading && !loadError && sales.length === 0 && <div className="table-empty">Nenhuma venda no período ({periodLabel}).</div>}</section></>
}

function Placeholder({ setPage }: { setPage: (page: Page) => void }) {
  const storeItems: { page: Page; title: string; description: string; icon: typeof Settings; action: string }[] = [
    {
      page: 'Integração Fiscal',
      title: 'Empresa e NFC-e',
      description: 'Razão social, CNPJ, certificado A1, CSC e emissão NFC-e modelo 65 no ambiente habilitado (homologação ou produção).',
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

function ImportModal({ close, onImported }: { close: () => void; onImported?: () => void }) {
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [csvRows, setCsvRows] = useState<ProductCsvRow[]>([])
  const [csvErrors, setCsvErrors] = useState<Array<{ row: number; reason: string }>>([])
  const [existing, setExisting] = useState<Array<{ id: string; barcode: string | null; name: string; brand: string | null; salePrice: number; stock: number }>>([])
  const [filename, setFilename] = useState('')
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState('')
  const [failedRows, setFailedRows] = useState<Array<{row:number;reason:string}>>([])

  async function loadExisting() {
    if (!supabase) return
    const { data } = await fetchAllPages<Record<string, unknown>>((from, to) =>
      supabase!
        .from('products')
        .select('id,barcode,name,sale_price,stock,brands!products_brand_id_fkey(name)')
        .order('name')
        .order('id')
        .range(from, to) as PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>)
    setExisting(data.map(product => ({
      id: product.id as string,
      barcode: product.barcode as string | null,
      name: product.name as string,
      brand: (product.brands as { name?: string } | null)?.name || null,
      salePrice: Number(product.sale_price),
      stock: Number(product.stock),
    })))
  }

  useEffect(() => {
    void loadExisting()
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
    setRows([])
    setCsvRows([])
    setCsvErrors([])
    setFilename(file.name)
    try {
      if (/\.csv$/i.test(file.name)) {
        await loadExisting()
        const parsed = parseProductsCsv(decodeCsvBytes(await file.arrayBuffer()))
        setRows([])
        setCsvRows(parsed.rows)
        setCsvErrors(parsed.errors)
        if (parsed.rows.length === 0 && parsed.errors.length) setError(parsed.errors[0].reason)
      } else {
        // XLSX passa pelo MESMO caminho do CSV: cabecalhos normalizados
        // (acentos/caixa), valores com virgula e previa conferida antes
        // de gravar. O caminho antigo gravava direto, sem previa.
        const { readSheet } = await import('read-excel-file/browser')
        const matrix = await readSheet(file, 0)
        if (matrix.length === 0) {
          setError('A planilha está vazia.')
          setRows([])
          return
        }
        const cellText = (value: unknown): string => {
          if (value === null || value === undefined) return ''
          if (typeof value === 'number') return String(value).replace('.', ',')
          if (value instanceof Date) return value.toISOString().slice(0, 10)
          return String(value).trim()
        }
        const csvText = matrix
          .map(row => (row as unknown[]).map(value => {
            const text = cellText(value)
            return /[";\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
          }).join(';'))
          .join('\r\n')
        await loadExisting()
        const parsed = parseProductsCsv(csvText)
        setRows([])
        setCsvRows(parsed.rows)
        setCsvErrors(parsed.errors)
        if (parsed.rows.length === 0 && parsed.errors.length) setError(parsed.errors[0].reason)
      }
    } catch {
      setRows([])
      setCsvRows([])
      setCsvErrors([])
      setError('Não foi possível ler a planilha. Nenhum dado anterior ficou pronto para importar.')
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
          setError(friendlyDbErrorMessage(importError, 'Não foi possível importar a planilha agora. Tente de novo.'))
          return
        }
        const summary = data as { created_rows?: number; updated_rows?: number; error_rows?: number; errors?: Array<{ row: number; reason: string }> } | null
        if (!summary || typeof summary.created_rows !== 'number') {
          setError('O servidor retornou um resultado de importação inválido.')
          return
        }
        setFailedRows(summary.errors || [])
        setResult(`${summary.created_rows} produto(s) novo(s), ${summary.updated_rows ?? 0} atualizado(s) sem mexer no preço de venda, ${summary.error_rows ?? 0} com erro. Perfil tributário importado aguarda confirmação do contador.`)
        setCsvRows([])
        await loadExisting()
        onImported?.()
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
      setRows([])
      onImported?.()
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

  return <div className="modal-backdrop" onClick={close}><div className="modal import-modal" onClick={event=>event.stopPropagation()}><button className="modal-close" onClick={close}><X size={18}/></button><div className="modal-icon"><CloudUpload size={34}/></div><h2>Importar Produtos</h2><p>Selecione a planilha CSV de produtos (ou XLSX antigo) com até 10 MB. Nada é gravado antes da sua confirmação.</p><label className="file-picker"><input type="file" accept=".xlsx,.xls,.csv" onChange={event=>void readFile(event.target.files?.[0])}/><strong>{filename || 'Escolher arquivo'}</strong></label>{csvPlan && <div className="import-preview"><strong>Prévia da importação</strong><span>{csvPlan.created.length} produto(s) novo(s) serão cadastrados</span><span>{csvPlan.updated.length} produto(s) existentes serão atualizados — sem mexer no preço de venda</span>{csvPlan.duplicates.length > 0 && <span>{csvPlan.duplicates.length} linha(s) repetida(s) na planilha serão ignoradas</span>}{csvErrors.length > 0 && <span>{csvErrors.length} linha(s) com erro não entram</span>}{csvPlan.warnings.map(warning => <span key={warning}>⚠ {warning}</span>)}<small>Perfil tributário importado entra aguardando confirmação do contador; reimportar a mesma planilha não derruba confirmação já feita se nada fiscal mudar.</small></div>}{!csvPlan && rows.length > 0 && <div className="import-preview">{rows.length} registro(s) encontrado(s)</div>}{csvErrors.length > 0 && <div className="import-errors">{csvErrors.slice(0, 5).map(item => <span key={item.row}>Linha {item.row}: {item.reason}</span>)}</div>}<button className="template-download" onClick={downloadTemplate}><Download size={14}/> Baixar modelo CSV</button>{error && <div className="auth-message" role="alert">{error}</div>}{result && <div className="auth-message import-result" role="status">{result}</div>}{(csvErrors.length > 0 || failedRows.length > 0) && <button className="template-download" onClick={exportErrors}><Download size={14}/> Baixar erros</button>}<button className="auth-submit" disabled={importing || !canImport} onClick={()=>void importRows()}>{importing ? 'Importando...' : csvPlan ? 'Confirmar importação' : 'Importar produtos'}</button></div></div>
}

function AuthScreen({ initialMessage = '' }: { initialMessage?: string }) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot' | 'forgot-sent'>('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState(initialMessage)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) {
      setMessage('Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.')
      return
    }
    setLoading(true)
    setMessage('')
    if (mode === 'forgot') {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: recoveryRedirectUrl(window.location),
      })
      setLoading(false)
      if (error) setMessage(recoveryErrorMessage(error))
      else setMode('forgot-sent')
      return
    }
    const result = mode === 'login'
      ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
      : await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim() },
            emailRedirectTo: recoveryRedirectUrl(window.location),
          },
        })
    if (result.error) setMessage(authErrorMessage(result.error.message))
    else if (mode === 'signup' && !result.data.session) {
      // Sem sessao = confirmacao de e-mail ligada. Com ela desligada, a
      // sessao ja vem e o sistema avanca sozinho para o cadastro da loja.
      setMessage('Cadastro realizado. Confirme o e-mail para ativar a conta e depois entre com a senha.')
    }
    setLoading(false)
  }

  const titles = {
    login: 'Entrar no sistema',
    signup: 'Criar conta',
    forgot: 'Redefinir senha',
    'forgot-sent': 'Confira seu e-mail',
  } as const
  const subtitles = {
    login: 'Acesse o painel da sua loja.',
    signup: 'Cadastre o administrador da loja.',
    forgot: 'Informe o e-mail da conta e enviaremos um link para definir uma nova senha.',
    'forgot-sent': 'Se esse e-mail tiver uma conta no ZENIRA, o link de redefinição já foi enviado. Ele vale por pouco tempo e só pode ser usado uma vez.',
  } as const

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo"><Logo /></div>
        <h1>{titles[mode]}</h1>
        <p>{subtitles[mode]}</p>
        {mode === 'signup' && <label>Nome completo<input value={fullName} onChange={event => setFullName(event.target.value)} required /></label>}
        {mode !== 'forgot-sent' && <label>E-mail<input type="email" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="email" /></label>}
        {(mode === 'login' || mode === 'signup') && <label>Senha{mode === 'signup' ? ` (mínimo de ${PASSWORD_MIN_LENGTH} caracteres)` : ''}<input type="password" value={password} onChange={event => setPassword(event.target.value)} minLength={mode === 'signup' ? PASSWORD_MIN_LENGTH : undefined} required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>}
        {message && <div className="auth-message">{message}</div>}
        {mode !== 'forgot-sent' && <button className="auth-submit" disabled={loading}>{loading ? 'Aguarde...' : mode === 'login' ? 'Entrar' : mode === 'signup' ? 'Criar conta' : 'Enviar link de redefinição'}</button>}
        {mode === 'login' && <button type="button" className="auth-switch" onClick={() => { setMessage(''); setMode('forgot') }}>Esqueci minha senha</button>}
        <button type="button" className="auth-switch" onClick={() => { setMessage(''); setMode(mode === 'login' ? 'signup' : 'login') }}>
          {mode === 'login' ? 'Criar uma conta' : 'Voltar para o login'}
        </button>
      </form>
    </div>
  )
}

function ResetPasswordScreen({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    const validation = validateNewPassword(password, confirmation)
    if (validation) {
      setMessage(validation)
      return
    }
    setLoading(true)
    setMessage('')
    const { error } = await supabase.auth.updateUser({ password })
    setLoading(false)
    if (error) setMessage(recoveryErrorMessage(error))
    else setDone(true)
  }

  if (done) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="auth-logo"><Logo /></div>
          <h1>Senha alterada com sucesso</h1>
          <p>Ação concluída. Agora entre com a nova senha.</p>
          <button className="auth-submit" onClick={onDone}>Voltar para o login</button>
        </div>
      </div>
    )
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo"><Logo /></div>
        <h1>Definir nova senha</h1>
        <p>Escolha uma senha com pelo menos {PASSWORD_MIN_LENGTH} caracteres.</p>
        <label>Nova senha<input type="password" value={password} onChange={event => setPassword(event.target.value)} minLength={PASSWORD_MIN_LENGTH} required autoComplete="new-password" /></label>
        <label>Confirmar nova senha<input type="password" value={confirmation} onChange={event => setConfirmation(event.target.value)} minLength={PASSWORD_MIN_LENGTH} required autoComplete="new-password" /></label>
        {message && <div className="auth-message">{message}</div>}
        <button className="auth-submit" disabled={loading}>{loading ? 'Aguarde...' : 'Salvar nova senha'}</button>
        <button type="button" className="auth-switch" onClick={onDone}>
          Voltar para o login (link sem token ou expirado)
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

function StoreSetup({ user, onCreated, existingCompany }: { user: User; onCreated: () => Promise<boolean>; existingCompany: Record<string, unknown> | null }) {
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
      // A tela mostra a UF resolvida (padrao MA); salvar exatamente ela,
      // nunca vazio, para a conexao fiscal nao divergir do cadastro.
      p_state_code: resolveUf(form.stateCode).uf,
    })
    if (error) {
      setMessage(error.message)
    } else if (!await onCreated()) {
      setMessage('Dados salvos, mas a loja ainda não apareceu para esta conta. Saia e entre de novo; se continuar assim, avise o suporte antes de cadastrar outra vez.')
    }
    setLoading(false)
  }

  return (
    <div className="auth-page">
      <form className="auth-card store-card" onSubmit={createStore}>
        <div className="auth-logo"><Logo /></div>
        <h1>{existingCompany ? 'Complete os dados da empresa' : 'Cadastre sua empresa'}</h1>
        <p>Conta: {user.email}</p>
        <p>Esta conta será a proprietária da loja, com acesso a todas as telas.</p>
        <div className="company-form-grid">
          <label>Razão social<input value={form.legalName} onChange={e => setForm({...form,legalName:e.target.value})} required /></label>
          <label>Nome fantasia<input value={form.tradeName} onChange={e => setForm({...form,tradeName:e.target.value})} required /></label>
          <label>CNPJ<input value={form.cnpj} onChange={e => setForm({...form,cnpj:e.target.value})} placeholder="00.000.000/0000-00" required />{form.cnpj && !validCnpj(form.cnpj) && <small>CNPJ ainda não confere: são 14 números, com os dois dígitos verificadores.</small>}{validCnpj(form.cnpj) && <small>CNPJ confere.</small>}</label>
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
          <label>UF
          <select value={resolveUf(form.stateCode).uf} onChange={e => setForm({...form,stateCode:e.target.value})}>
            {BRAZIL_UFS.map(uf => <option key={uf.code} value={uf.code}>{uf.code} — {uf.name}</option>)}
          </select>
        </label>
        </div>
        {message && <div className="auth-message" role="alert">{message}</div>}
        <button className="auth-submit" disabled={loading}>{loading ? 'Salvando...' : existingCompany ? 'Salvar dados da empresa' : 'Criar estabelecimento'}</button>
        <button type="button" className="auth-switch" onClick={() => void supabase?.auth.signOut()}>
          Sair desta conta
        </button>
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
  info: 'INFORMATIVO',
}

const diagnosticStatusIcons: Record<DiagnosticStatus, typeof CircleCheck> = {
  passed: CircleCheck,
  failed: CircleX,
  warning: CircleAlert,
  not_run: Clock3,
  blocked: ShieldCheck,
  info: Info,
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
  { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NFC-e', status: 'not_run', message: 'A série e a numeração ainda não foram verificadas.' },
  { id: 'operations_schema', group: 'technical', label: 'Idempotência de vendas e operações', status: 'not_run', message: 'As estruturas de idempotência ainda não foram verificadas.' },
  { id: 'homologation_control', group: 'homologation', label: 'Habilitação NFC-e (ambiente salvo)', status: 'not_run', message: 'Execute as verificações para ler o ambiente NFC-e habilitado na tela Fiscal (homologação ou produção).' },
  { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'not_run', message: 'A leitura dos produtos ainda não foi verificada.' },
  { id: 'local_certificate', group: 'technical', label: 'Certificado A1 local', status: 'not_run', message: 'O certificado ainda não foi verificado.' },
  { id: 'certificate_expiry', group: 'technical', label: 'Validade do certificado', status: 'not_run', message: 'A validade ainda não foi verificada.' },
  { id: 'certificate_private_key', group: 'technical', label: 'Assinatura local', status: 'not_run', message: 'A chave privada ainda não foi testada.' },
  { id: 'local_schemas', group: 'technical', label: 'Schemas XML NFC-e/NF-e', status: 'not_run', message: 'Os schemas locais ainda não foram verificados.' },
  { id: 'fiscal_module', group: 'technical', label: 'Módulo fiscal', status: 'not_run', message: 'O módulo fiscal ainda não foi verificado.' },
  { id: 'printer_detection', group: 'technical', label: 'Impressora térmica', status: 'not_run', message: 'A impressora ainda não foi detectada.' },
  { id: 'printer_output_test', group: 'technical', label: 'Impressão térmica de teste', status: 'not_run', message: 'A impressão física ainda não foi testada.' },
  { id: 'sefaz_tls_public', group: 'homologation', label: 'TLS público SEFAZ', status: 'not_run', message: 'A conexão TLS ainda não foi verificada.' },
  { id: 'mtls_soap', group: 'homologation', label: 'mTLS e SOAP', status: 'not_run', message: 'A consulta SOAP com A1 ainda não foi executada.' },
  { id: 'sefaz_status', group: 'homologation', label: 'Serviço de status', status: 'not_run', message: 'O status do serviço ainda não foi consultado.' },
  { id: 'nfe_authorization', group: 'homologation', label: 'Autorização real NFC-e', status: 'blocked', message: 'Diagnósticos não transmitem NFC-e nem comprovam autorização.' },
  { id: 'accreditation', group: 'accreditation', label: 'Credenciamento NFC-e', status: 'blocked', message: 'Confirme o credenciamento NFC-e com a SEFAZ da UF da loja ou o contador.' },
  { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'not_run', message: 'A revisão tributária ainda não foi executada.' },
  { id: 'production', group: 'production', label: 'Emissão em produção', status: 'info', message: 'O diagnóstico não habilita nem bloqueia produção; vale a configuração NFC-e salva pelo proprietário.' },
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
  uf: string
  environment: string
}> {
  const checks: DiagnosticCheck[] = []
  if (!supabase) {
    return {
      expectedCnpj: '',
      uf: '',
      environment: 'homologacao',
      checks: [
        { id: 'supabase_config', group: 'technical', label: 'Configuração Supabase', status: 'failed', message: 'Supabase não está configurado neste build.' },
        { id: 'migration_history', group: 'technical', label: 'Histórico de migrations', status: 'info', message: 'O aplicativo não tem acesso seguro ao catálogo nem a um histórico central confiável de migrations.' },
        { id: 'a1_rpc_security', group: 'technical', label: 'Segurança das RPCs A1', status: 'info', message: 'A verificação remota das RPCs exige acesso autenticado ao catálogo PostgreSQL.' },
        { id: 'supabase_session', group: 'technical', label: 'Login e sessão', status: 'blocked', message: 'Configure o Supabase e entre no sistema para verificar a sessão.' },
        { id: 'supabase_store', group: 'technical', label: 'Backend e leitura da loja', status: 'blocked', message: 'A leitura do backend depende de uma sessão autenticada.' },
        { id: 'company_profile', group: 'technical', label: 'Cadastro da empresa', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
        { id: 'supabase_fiscal_configuration', group: 'technical', label: 'Configuração fiscal no banco', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
        { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NFC-e', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
        { id: 'operations_schema', group: 'technical', label: 'Idempotência de vendas e operações', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
        { id: 'homologation_control', group: 'homologation', label: 'Habilitação NFC-e (ambiente salvo)', status: 'blocked', message: 'Sem sessão não dá para ler o ambiente NFC-e habilitado; vale a configuração salva na tela Fiscal.' },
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
    status: 'info',
    message: 'O app não enumera migrations pelo catálogo PostgreSQL. Estruturas visíveis não comprovam a lista completa nem a ordem de aplicação; um responsável deve conferir o estado remoto. Item informativo: não é falha nem reprova as estruturas.',
  })
  checks.push({
    id: 'a1_rpc_security',
    group: 'technical',
    label: 'Segurança das RPCs A1',
    status: 'info',
    message: 'O app não usa nem envia senha A1 ao Supabase. A ausência das sobrecargas antigas, dos grants antigos e de funções de armazenamento remota só pode ser confirmada pelo catálogo PostgreSQL autorizado. Item informativo: não é falha nem reprova as estruturas.',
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
      { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NFC-e', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
      { id: 'operations_schema', group: 'technical', label: 'Idempotência de vendas e operações', status: 'blocked', message: 'A verificação depende de uma sessão autenticada.' },
      { id: 'homologation_control', group: 'homologation', label: 'Habilitação NFC-e (ambiente salvo)', status: 'blocked', message: 'Sem sessão não dá para ler o ambiente NFC-e habilitado; vale a configuração salva na tela Fiscal.' },
      { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'blocked', message: 'A leitura dos produtos depende de uma sessão autenticada.' },
      { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'blocked', message: 'A revisão requer acesso autenticado aos produtos e à configuração fiscal.' },
    )
    return { checks, expectedCnpj: '', uf: '', environment: 'homologacao' }
  }

  try {
    const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
    if (storeError || !storeId) {
      checks.push(
        { id: 'supabase_store', group: 'technical', label: 'Backend e leitura da loja', status: 'failed', message: 'Não foi possível localizar uma loja acessível para esta conta.' },
        { id: 'company_profile', group: 'technical', label: 'Cadastro da empresa', status: 'failed', message: 'Não foi possível localizar o cadastro da loja autenticada.' },
        { id: 'supabase_fiscal_configuration', group: 'technical', label: 'Configuração fiscal no banco', status: 'blocked', message: 'A configuração fiscal depende de uma loja acessível.' },
        { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NFC-e', status: 'blocked', message: 'A configuração fiscal depende de uma loja acessível.' },
        { id: 'operations_schema', group: 'technical', label: 'Idempotência de vendas e operações', status: 'blocked', message: 'A verificação depende de uma loja acessível.' },
        { id: 'homologation_control', group: 'homologation', label: 'Habilitação NFC-e (ambiente salvo)', status: 'blocked', message: 'Não foi possível ler o ambiente NFC-e habilitado; confira na tela Fiscal.' },
        { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'blocked', message: 'A leitura dos produtos depende de uma loja acessível.' },
        { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'blocked', message: 'A revisão requer uma loja e configuração fiscal acessíveis.' },
      )
      return { checks, expectedCnpj: '', uf: '', environment: 'homologacao' }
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
        .select('environment,nfe_enabled,nfe_authorization_mode,nfe_crt,nfe_series,nfe_next_number,uf,ibge_municipality_code,nfe_nature_operation,nfe_homologation_enabled_at,nfe_homologation_enabled_by,nfce_enabled,nfce_environment,nfce_authorization_mode,nfce_series_homologacao,nfce_next_number_homologacao,nfce_series_producao,nfce_next_number_producao,nfce_nature_operation')
        .eq('store_id', storeId)
        .maybeSingle(),
      fetchAllPages<{ id: string; status: string; product_nfe_sales_profiles: NfeSalesProfile | NfeSalesProfile[] | null }>((from, to) =>
        supabase!.from('products')
          .select('id,status,product_nfe_sales_profiles(*)')
          .eq('store_id', storeId)
          .eq('status', 'active')
          .order('id')
          .range(from, to) as PromiseLike<{ data: Array<{ id: string; status: string; product_nfe_sales_profiles: NfeSalesProfile | NfeSalesProfile[] | null }> | null; error: { message: string } | null }>),
      supabase.from('cash_register_sessions').select('*').limit(0),
      supabase.from('cash_register_movements').select('*').limit(0),
      supabase.rpc('diagnostic_operations_schema'),
    ])
    const operationSchemaResults = [
      ['cash_register_sessions', cashRegisterSessionsResult],
      ['cash_register_movements', cashRegisterMovementsResult],
      ['diagnostic_operations_schema', saleIdempotencyResult],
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
    if (storeResult.data && !isValidUf(String(storeResult.data.state_code || '').toUpperCase())) companyFields.push('UF válida da loja')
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
    const fiscalUf = String(fiscal?.uf || storeResult.data?.state_code || '').toUpperCase()
    const nfceEnvironment = fiscal?.nfce_environment === 'producao' ? 'producao' : 'homologacao'
    const nfceSeries = nfceEnvironment === 'producao'
      ? fiscal?.nfce_series_producao : fiscal?.nfce_series_homologacao
    const nfceNextNumber = nfceEnvironment === 'producao'
      ? fiscal?.nfce_next_number_producao : fiscal?.nfce_next_number_homologacao
    const fiscalProfileComplete = Boolean(
      ['1', '2', '3'].includes(String(fiscal?.nfe_crt || '')) &&
      Number(nfceSeries) >= 1 && Number(nfceSeries) <= 999 &&
      Number(nfceNextNumber) >= 1 && Number(nfceNextNumber) <= 999999999 &&
      isValidUf(fiscalUf) &&
      /^\d{7}$/.test(String(fiscal?.ibge_municipality_code || '')) &&
      ibgeMatchesUf(String(fiscal?.ibge_municipality_code || ''), fiscalUf) &&
      String(fiscal?.nfce_nature_operation || fiscal?.nfe_nature_operation || '').trim(),
    )
    checks.push({
      id: 'supabase_fiscal_configuration',
      group: 'technical',
      label: 'Configuração fiscal no banco',
      status: fiscalResult.error ? 'failed' : fiscalProfileComplete ? 'passed' : 'blocked',
      message: fiscalResult.error
        ? `Não foi possível ler toda a configuração fiscal: ${diagnosticSchemaError(fiscalResult.error)}.`
        : fiscalProfileComplete
          ? `Dados do emitente, CRT, UF ${fiscalUf} e numeração NFC-e de ${nfceEnvironment} encontrados.`
          : 'Confirme CRT, UF/IBGE, série e próximo número da NFC-e e a natureza da operação com o responsável fiscal.',
    })
    const validSeries = Number.isInteger(Number(nfceSeries)) &&
      Number(nfceSeries) >= 1 && Number(nfceSeries) <= 999
    const validNextNumber = Number.isInteger(Number(nfceNextNumber)) &&
      Number(nfceNextNumber) >= 1 && Number(nfceNextNumber) <= 999999999
    checks.push({
      id: 'nfe_numbering',
      group: 'technical',
      label: 'Série e numeração NFC-e',
      status: fiscalResult.error ? 'failed' : validSeries && validNextNumber ? 'passed' : 'blocked',
      message: fiscalResult.error
        ? `A série e a numeração não puderam ser lidas do banco: ${diagnosticSchemaError(fiscalResult.error)}.`
        : validSeries && validNextNumber
          ? 'Série e próxima numeração fiscal foram encontradas.'
          : 'Série deve estar entre 1 e 999 e a próxima numeração deve ser positiva.',
    })
    const operationSchemaErrors = operationSchemaResults.filter(([, result]) => result.error)
    const operationsDiagnostic = saleIdempotencyResult.data as {
      cash_register_sessions?: boolean
      cash_register_movements?: boolean
      sale_idempotency_protected?: boolean
      finalize_sale_available?: boolean
    } | null
    const operationsReady = !operationSchemaErrors.length &&
      operationsDiagnostic?.cash_register_sessions === true &&
      operationsDiagnostic?.cash_register_movements === true &&
      operationsDiagnostic?.sale_idempotency_protected === true &&
      operationsDiagnostic?.finalize_sale_available === true
    checks.push({
      id: 'operations_schema',
      group: 'technical',
      label: 'Idempotência de vendas e operações',
      status: operationsReady ? 'passed' : 'failed',
      message: operationsReady
        ? 'Idempotência pronta. As tabelas de idempotência são protegidas de propósito (sem leitura direta); venda, compra e pagamentos usam as funções seguras do banco.'
        : operationSchemaErrors.length
          ? `Falhas na verificação: ${operationSchemaErrors.map(([table, result]) => `${table}: ${diagnosticSchemaError(result.error)}`).join('; ')}.`
          : 'Estrutura de idempotência incompleta no banco; aplique as migrations pendentes.',
    })
    // Producao NFC-e habilitada pelo proprietario e legitima: o
    // diagnostico NAO reprova producao nem fixa homologacao/MA.
    const nfceModeMatches = fiscal?.nfce_authorization_mode === nfceEnvironment
    const homologationStatus: DiagnosticStatus = fiscalResult.error
      ? 'failed'
      : fiscal?.nfce_enabled === true && nfceModeMatches
        ? 'passed'
        : 'blocked'
    checks.push({
      id: 'homologation_control',
      group: nfceEnvironment === 'producao' ? 'production' : 'homologation',
      label: `Habilitação NFC-e (${nfceEnvironment})`,
      status: homologationStatus,
      message: fiscalResult.error
        ? 'Não foi possível verificar o estado de habilitação.'
        : homologationStatus === 'passed'
          ? nfceEnvironment === 'producao'
            ? 'NFC-e de produção habilitada pelo proprietário. O diagnóstico não transmite nota nenhuma.'
            : 'NFC-e de homologação habilitada explicitamente para testes.'
          : 'NFC-e ainda não habilitada neste ambiente; habilite na tela Fiscal após conferir os requisitos.',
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
      uf: fiscalUf,
      environment: nfceEnvironment,
    }
  } catch {
    checks.push(
      { id: 'supabase_store', group: 'technical', label: 'Backend e leitura da loja', status: 'failed', message: 'A leitura da loja no backend falhou.' },
      { id: 'company_profile', group: 'technical', label: 'Cadastro da empresa', status: 'failed', message: 'A leitura do cadastro da empresa falhou.' },
      { id: 'supabase_fiscal_configuration', group: 'technical', label: 'Configuração fiscal no banco', status: 'failed', message: 'A leitura da configuração fiscal falhou.' },
      { id: 'nfe_numbering', group: 'technical', label: 'Série e numeração NFC-e', status: 'failed', message: 'A leitura da série e da numeração falhou.' },
      { id: 'operations_schema', group: 'technical', label: 'Idempotência de vendas e operações', status: 'failed', message: 'Não foi possível verificar as tabelas de idempotência.' },
      { id: 'homologation_control', group: 'homologation', label: 'Habilitação NFC-e (ambiente salvo)', status: 'blocked', message: 'Não foi possível ler o ambiente NFC-e habilitado; confira na tela Fiscal.' },
      { id: 'supabase_products', group: 'technical', label: 'Produtos ativos', status: 'failed', message: 'A leitura dos produtos ativos falhou.' },
      { id: 'tax_review', group: 'tax', label: 'Perfis fiscais dos produtos', status: 'blocked', message: 'A revisão tributária depende da leitura autenticada do banco.' },
    )
    return { checks, expectedCnpj: '', uf: '', environment: 'homologacao' }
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
  const structureStatus: DiagnosticStatus = diagnosticStructureStatus(structuralChecks)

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
          uf: context.uf,
          environment: context.environment,
          printerName: localStorage.getItem('selected_printer') || undefined,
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
          <div><h1>Central de Validação</h1><p>Diagnóstico local guiado • sem transmitir NFC-e</p></div>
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
        <div><strong>Ambiente NFC-e</strong><span>O habilitado na tela Fiscal (homologação ou produção)</span></div>
        <div><strong>Emissão / produção</strong><span>Esta execução não transmite NFC-e • produção só pela tela Fiscal/PDV, com confirmação</span></div>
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
              {group === 'accreditation' && <p className="diagnostic-external-note">Pendência externa: peça ao contador ou à SEFAZ-MA a confirmação formal do credenciamento para NFC-e modelo 65.</p>}
              {group === 'tax' && <p className="diagnostic-external-note">Não são sugeridos nem preenchidos NCM, CFOP, CST/CSOSN ou alíquotas. A confirmação deve ser feita pelo responsável fiscal na tela de revisão.</p>}
              {group === 'production' && <p className="diagnostic-external-note">Nenhum botão desta central habilita ou bloqueia a produção: quem manda é a configuração NFC-e salva na tela Fiscal.</p>}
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
  { title: 'Ambiente SEFAZ', description: 'Verifique serviço e conectividade da SEFAZ no ambiente habilitado. Conectividade não comprova credenciamento.', page: 'Diagnóstico', action: 'Testar ambiente', checks: ['sefaz_tls_public', 'mtls_soap', 'sefaz_status', 'accreditation'] },
  { title: 'Série e numeração fiscal', description: 'Confira série e próximo número salvos por ambiente (homologação e produção separados).', page: 'Integração Fiscal', action: 'Configurar numeração', checks: ['nfe_numbering', 'homologation_control'] },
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
          uf: context.uf,
          environment: context.environment,
          printerName: localStorage.getItem('selected_printer') || undefined,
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
    if (checks.some(check => check.status !== 'passed' && check.status !== 'info')) return 'blocked'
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
    info: 'INFORMATIVO',
  }
  const stepChecks = report?.checks.filter(check => step.checks.includes(check.id)) || []
  const StatusIcon = diagnosticStatusIcons[stepStatus]

  return (
    <div className="installation-page">
      <header className="title-row">
        <div>
          <span className="title-icon"><ClipboardCheck size={21}/></span>
          <div><h1>Assistente de implantação</h1><p>Configuração guiada para este computador • NFC-e modelo 65</p></div>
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
        {stepIndex === 11 && <p className="diagnostic-external-note">Este resumo não muda o ambiente fiscal: produção só é habilitada na tela Fiscal pelo proprietário, com CSC e certificado da loja.</p>}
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

      <div className="installation-footnote">O sistema preserva as vendas se a internet cair, mas não transmite NFC-e sem conexão. O ambiente que vale é o habilitado na tela Fiscal.</div>
    </div>
  )
}

// Painel do administrador da plataforma (SaaS): mensalidade das lojas.
// So platform_admin chega aqui; o banco confere de novo em cada RPC.
type AdminStore = {
  store_id: string
  store_name: string
  trade_name: string | null
  cnpj: string | null
  email: string | null
  plan_name: string
  amount: number | string
  due_date: string | null
  status: string
  effective_status: EffectiveSubscriptionStatus
  last_paid_at: string | null
}

function formatDueDate(dueDate: string | null): string {
  if (!dueDate) return '—'
  const [year, month, day] = dueDate.split('-')
  return `${day}/${month}/${year}`
}

function PlatformAdminPage() {
  const [stores, setStores] = useState<AdminStore[]>([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [drafts, setDrafts] = useState<Record<string, { plan: string; amount: string; due: string }>>({})
  const [grantEmail, setGrantEmail] = useState('')
  const today = localToday()

  async function load() {
    if (!supabase) return
    setLoading(true)
    const { data, error: loadError } = await supabase.rpc('admin_list_stores')
    setLoading(false)
    if (loadError) { setError(loadError.message); return }
    const rows = (data || []) as AdminStore[]
    setStores(rows)
    setDrafts(Object.fromEntries(rows.map(row => [row.store_id, {
      plan: row.plan_name,
      amount: String(Number(row.amount).toFixed(2)).replace('.', ','),
      due: row.due_date || '',
    }])))
  }
  useEffect(() => { void load() }, [])

  async function run(storeId: string, action: () => PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusyId(storeId); setError(''); setMessage('')
    const { error: actionError } = await action()
    setBusyId('')
    if (actionError) { setError(actionError.message); return }
    setMessage(done)
    await load()
  }

  const activeCount = stores.filter(store =>
    effectiveSubscriptionStatus(store.status, store.due_date, today) === 'active').length
  const overdueCount = stores.filter(store => store.effective_status === 'overdue').length
  const blockedCount = stores.filter(store => store.effective_status === 'blocked').length
  const monthlyTotal = stores
    .filter(store => store.effective_status !== 'cancelled')
    .reduce((sum, store) => sum + Number(store.amount || 0), 0)

  return (
    <div className="admin-page">
      <div className="title-row">
        <div>
          <span className="title-icon"><ShieldCheck size={21}/></span>
          <div><h1>Administração</h1><p>Mensalidade das lojas clientes</p></div>
        </div>
      </div>
      <section className="panel diagnostic-summary">
        <div><strong>{stores.length} loja(s)</strong><span>{activeCount} ativa(s)</span></div>
        <div><strong>{overdueCount} vencida(s)</strong><span>{blockedCount} bloqueada(s)</span></div>
        <div><strong>{formatReceiptMoney(monthlyTotal.toFixed(2))}/mês</strong><span>receita mensal prevista</span></div>
      </section>
      {message && <div className="auth-message" role="status">{message}</div>}
      {error && <div className="diagnostic-error" role="alert">{error}</div>}
      <section className="panel business-panel">
        <div className="business-table-scroll">
          <table>
            <thead><tr>
              <th>Loja</th><th>Plano</th><th>Valor/mês</th><th>Vencimento</th>
              <th>Status</th><th>Último pagamento</th><th>Ações</th>
            </tr></thead>
            <tbody>
              {stores.map(store => {
                const draft = drafts[store.store_id] || { plan: store.plan_name, amount: '', due: store.due_date || '' }
                const days = daysUntilDue(store.due_date, today)
                const busy = busyId === store.store_id
                return (
                  <tr key={store.store_id}>
                    <td>
                      <strong>{store.trade_name || store.store_name}</strong>
                      <small className="admin-store-meta">{store.cnpj || 'sem CNPJ'}{store.email ? ` · ${store.email}` : ''}</small>
                    </td>
                    <td><input className="admin-input" value={draft.plan} aria-label="Plano"
                      onChange={event => setDrafts(prev => ({ ...prev, [store.store_id]: { ...draft, plan: event.target.value } }))}/></td>
                    <td><input className="admin-input admin-input-money" value={draft.amount} inputMode="decimal" aria-label="Valor mensal"
                      onChange={event => setDrafts(prev => ({ ...prev, [store.store_id]: { ...draft, amount: event.target.value } }))}/></td>
                    <td>
                      <input className="admin-input" type="date" value={draft.due} aria-label="Vencimento"
                        onChange={event => setDrafts(prev => ({ ...prev, [store.store_id]: { ...draft, due: event.target.value } }))}/>
                      <small className="admin-store-meta">
                        {days === null ? '' : days < 0 ? `venceu há ${-days} dia(s)` : days === 0 ? 'vence hoje' : `em ${days} dia(s)`}
                      </small>
                    </td>
                    <td><span className={`status ${store.effective_status === 'active' ? 'active' : 'low'}`}>
                      {subscriptionStatusLabel(store.effective_status)}
                    </span></td>
                    <td>{store.last_paid_at
                      ? new Date(store.last_paid_at).toLocaleDateString('pt-BR')
                      : '—'}</td>
                    <td>
                      <div className="admin-actions">
                        <button type="button" className="new-product" disabled={busy}
                          onClick={() => {
                            if (!window.confirm(`Marcar mensalidade de ${store.trade_name || store.store_name} como paga e renovar um mês?`)) return
                            void run(store.store_id,
                              () => supabase!.rpc('admin_mark_paid', { p_store_id: store.store_id }),
                              'Pagamento registrado e vencimento renovado.')
                          }}>Marcar pago</button>
                        <button type="button" className="secondary-button" disabled={busy}
                          onClick={() => void run(store.store_id,
                            () => supabase!.rpc('admin_set_subscription', {
                              p_store_id: store.store_id,
                              p_plan_name: draft.plan,
                              p_amount: Number(draft.amount.replace(/\./g, '').replace(',', '.')),
                              p_due_date: draft.due,
                            }),
                            'Assinatura atualizada.')}>Salvar</button>
                        {store.status === 'blocked'
                          ? <button type="button" className="secondary-button" disabled={busy}
                              onClick={() => void run(store.store_id,
                                () => supabase!.rpc('admin_set_store_blocked', { p_store_id: store.store_id, p_blocked: false }),
                                'Loja ativada.')}>Ativar</button>
                          : <button type="button" className="secondary-button" disabled={busy}
                              onClick={() => {
                                if (!window.confirm(`Bloquear ${store.trade_name || store.store_name}? Os dados e as notas já emitidas ficam guardados.`)) return
                                void run(store.store_id,
                                  () => supabase!.rpc('admin_set_store_blocked', { p_store_id: store.store_id, p_blocked: true }),
                                  'Loja bloqueada.')
                              }}>Bloquear</button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {loading && <div className="table-empty">Carregando lojas...</div>}
          {!loading && stores.length === 0 && <div className="table-empty">Nenhuma loja cadastrada ainda.</div>}
        </div>
      </section>
      <section className="panel purchase-form-panel admin-grant">
        <h2>Promover outro administrador</h2>
        <p className="business-note">A pessoa se cadastra primeiro na tela de login com o e-mail dela e a senha dela. Depois você promove aqui pelo e-mail.</p>
        <div className="admin-actions">
          <input className="admin-input admin-input-email" type="email" value={grantEmail}
            placeholder="e-mail já cadastrado" aria-label="E-mail do novo administrador"
            onChange={event => setGrantEmail(event.target.value)}/>
          <button type="button" className="secondary-button" disabled={!grantEmail.trim() || busyId === 'grant'}
            onClick={() => void run('grant',
              () => supabase!.rpc('admin_grant_platform_admin', { p_email: grantEmail.trim() }),
              'Administrador promovido. Ele precisa sair e entrar de novo.')}>Promover</button>
        </div>
      </section>
    </div>
  )
}

function AuthenticatedApp({ user, isPlatformAdmin = false }: {
  user: User
  isPlatformAdmin?: boolean
}) {
  const [page, setPageState] = useState<Page>(() => {
    try { const saved = sessionStorage.getItem('zenira-current-page') as Page | null; return saved && saved !== 'Implantação' ? saved : 'Vendas' } catch { return 'Vendas' }
  })
  useEffect(() => { try { sessionStorage.setItem('zenira-current-page', page) } catch {} }, [page])
  const [accessStatus, setAccessStatus] = useState<string>('active')
  const [accessDueDate, setAccessDueDate] = useState<string | null>(null)
  useEffect(() => {
    if (!supabase || isPlatformAdmin) return
    let active = true
    void supabase.rpc('store_access_status').then(({ data }) => {
      if (!active || !data) return
      const status = data as { status?: string; due_date?: string | null }
      setAccessStatus(status.status || 'active')
      setAccessDueDate(status.due_date || null)
    })
    return () => { active = false }
  }, [user.id, isPlatformAdmin])
  // Papel fail-closed: null = ainda nao verificado. So Vendas monta ate o
  // papel chegar; operador nunca monta tela restrita, nem por um instante.
  const [role, setRole] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    async function loadRole() {
      if (!supabase) { if (active) setRole('unknown'); return }
      const { data: storeId, error: storeError } = await supabase.rpc('current_store_id')
      if (!active) return
      if (storeError || !storeId) {
        // Conta do administrador da plataforma nao tem loja: entra direto
        // no painel de mensalidades.
        setRole(isPlatformAdmin ? 'platform_admin' : 'unknown')
        return
      }
      const { data, error } = await supabase.from('store_members')
        .select('role')
        .eq('store_id', storeId)
        .eq('user_id', user.id)
        .maybeSingle()
      if (!active) return
      setRole(error || !data?.role ? 'unknown' : data.role)
    }
    void loadRole()
    return () => { active = false }
  }, [user.id, isPlatformAdmin])
  const allowedPages = pagesForRole(role, isPlatformAdmin)
  const isManagerRole = role === 'owner' || role === 'manager'
  // Paginas fora do menu (Configuracoes e subpaginas, Perfil Tributario,
  // Implantacao) sao de proprietario/gerente.
  const pageAllowed = allowedPages.includes(page) ||
    (isManagerRole && ['Configurações', 'Perfil Tributário', 'Implantação',
      ...settingsSubPages].includes(page))
  const effectivePage: Page = pageAllowed ? page : (role === 'platform_admin' ? 'Administração' : 'Vendas')
  function setPage(next: Page) {
    const allowed = pagesForRole(role, isPlatformAdmin).includes(next) ||
      (isManagerRole && ['Configurações', 'Perfil Tributário', 'Implantação',
        ...settingsSubPages].includes(next))
    setPageState(allowed ? next : 'Vendas')
  }
  const [importOpen, setImportOpen] = useState(false)
  const [productsRefreshKey, setProductsRefreshKey] = useState(0)
  const [nfeHandoff] = useState<{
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
  const inSettingsArea = settingsSubPages.has(effectivePage) && isManagerRole
  let content
  if (role === null) {
    // Sem flash do PDV: enquanto o perfil nao chega, nenhuma tela monta.
    content = <section className="panel placeholder" role="status"><Settings size={38}/><p>Verificando perfil...</p></section>
  } else 
  if (effectivePage === 'Dashboard') content = <Dashboard onOpenDiagnostics={() => setPage('Diagnóstico')} onOpenSales={() => setPage('Relatórios')} onOpenProducts={() => setPage('Produtos')} onOpenFinance={() => setPage('Financeiro')}/>
  else if (effectivePage === 'Produtos') content = <Products key={productsRefreshKey} role={role} openImport={()=>setImportOpen(true)} onOpenTaxReview={() => setPage('Perfil Tributário')}/>
  else if (effectivePage === 'Estoque') content = <StockPage/>
  else if (effectivePage === 'Perfil Tributário') content = <ProductNfeProfilesPage onOpenIssuerSettings={() => setPage('Integração Fiscal')}/>
  else if (effectivePage === 'Vendas') content = <PDV canManageTax={isManagerRole} onOpenProducts={() => setPage('Produtos')} onOpenTaxReview={() => setPage('Perfil Tributário')} />
  else if (effectivePage === 'Compras') content = <PurchasesPage/>
  else if (effectivePage === 'Fornecedores') content = <SuppliersPage/>
  else if (effectivePage === 'Financeiro') content = <FinancePage/>
  else if (effectivePage === 'Relatórios') content = <ReportsPage/>
  else if (effectivePage === 'Equipamentos') content = <Equipment/>
  else if (effectivePage === 'Configurações') content = <Placeholder setPage={setPage}/>
  else if (effectivePage === 'Integração Fiscal') content = <FiscalPage
    onOpenTaxReview={() => setPage('Perfil Tributário')}
    initialSaleId={nfeHandoff?.saleId || ''}
    initialRecipient={nfeHandoff?.recipient}
  />
  else if (effectivePage === 'Diagnóstico') content = <DiagnosticCenter onOpenTaxReview={() => setPage('Perfil Tributário')} onOpenFiscal={() => setPage('Integração Fiscal')}/>
  else if (effectivePage === 'Conexão e Banco de Dados') content = <SupabaseConnectionPage onOpenDiagnostics={() => setPage('Diagnóstico')} onOpenFiscal={() => setPage('Integração Fiscal')}/>
  else if (effectivePage === 'Implantação') content = <InstallationWizard onOpenPage={setPage} onClose={closeInstallationGuide}/>
  else if (effectivePage === 'Administração' && isPlatformAdmin) content = <PlatformAdminPage/>
  // Loja bloqueada por mensalidade: aviso claro, sem apagar nada. A tela
  // Fiscal continua aberta para consultar/reimprimir NFC-e ja autorizada.
  if (!isPlatformAdmin && accessStatus === 'blocked' && effectivePage !== 'Integração Fiscal') {
    content = (
      <section className="panel placeholder" role="alert">
        <ShieldCheck size={38}/>
        <h1>Acesso suspenso</h1>
        <p>A mensalidade do sistema está pendente{accessDueDate ? ` (vencimento ${formatDueDate(accessDueDate)})` : ''}. Fale com o suporte para regularizar e reativar.</p>
        <p>Seus dados estão guardados e as notas já emitidas continuam válidas.</p>
        <button type="button" className="secondary-button" onClick={() => setPage('Integração Fiscal')}>
          Consultar notas já emitidas
        </button>
      </section>
    )
  }
  return (
    <div className="app">
      <Sidebar page={effectivePage} setPage={setPage} user={user} role={role} isPlatformAdmin={isPlatformAdmin}/>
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
      {importOpen && <ImportModal close={()=>setImportOpen(false)} onImported={() => setProductsRefreshKey(key => key + 1)}/>}
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [hasStore, setHasStore] = useState(false)
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false)
  const [storeLoading, setStoreLoading] = useState(false)
  const [existingCompany, setExistingCompany] = useState<Record<string, unknown> | null>(null)
  const [storeError, setStoreError] = useState('')
  const [recovery, setRecovery] = useState(() =>
    parseRecoveryLink(window.location.hash, window.location.search))
  const storeRefreshSequence = useRef(0)
  const sessionUserIdRef = useRef<string | null>(null)

  async function refreshStore(showLoading = false): Promise<boolean> {
    if (!supabase) return false
    const sequence = ++storeRefreshSequence.current
    if (showLoading) setStoreLoading(true)
    try {
      const { data: adminData } = await supabase.rpc('is_platform_admin')
      if (sequence === storeRefreshSequence.current) setIsPlatformAdmin(adminData === true)
      const { data: storeId, error } = await supabase.rpc('current_store_id')
      if (sequence !== storeRefreshSequence.current) return false
      if (error) {
        // Sem isto, uma falha de consulta caia no cadastro de loja como se a
        // conta nao tivesse loja, e o cadastro repetido falhava sem explicar.
        setStoreError(`Não foi possível verificar a loja desta conta: ${error.message}`)
        return false
      }
      setStoreError('')
      const hasMembership = Boolean(storeId)
      setHasStore(hasMembership)
      if (hasMembership && storeId) {
        const { data: store } = await supabase
          .from('stores')
          .select('name,legal_name,trade_name,cnpj,responsible_name,responsible_cpf,state_registration,tax_regime,email,phone,postal_code,street,number,complement,neighborhood,city,state_code')
          .eq('id', storeId)
          .maybeSingle()
        if (sequence !== storeRefreshSequence.current) return false
        setExistingCompany(store?.cnpj ? null : (store as Record<string, unknown> | null))
        return Boolean(store?.cnpj)
      }
      setExistingCompany(null)
      return false
    } finally {
      if (showLoading && sequence === storeRefreshSequence.current) setStoreLoading(false)
    }
  }

  useEffect(() => {
    if (!supabase) return
    let disposed = false
    void supabase.auth.getSession().then(async ({ data }) => {
      if (disposed) return
      sessionUserIdRef.current = data.session?.user?.id || null
      setSession(data.session)
      if (data.session?.user) await refreshStore(true)
      setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (disposed) return
      if (event === 'PASSWORD_RECOVERY') {
        setRecovery({ kind: 'recovery' })
        setSession(nextSession)
        setLoading(false)
        return
      }
      if (event !== 'SIGNED_IN' && event !== 'SIGNED_OUT') return
      // Alt+Tab/foco pode disparar SIGNED_IN de novo: mesmo usuário não
      // recarrega, não mostra "Carregando" e não perde tela/carrinho.
      if (event === 'SIGNED_IN' && nextSession?.user?.id && sessionUserIdRef.current === nextSession.user.id) return
      sessionUserIdRef.current = nextSession?.user?.id || null
      setSession(nextSession)
      if (nextSession?.user) {
        void refreshStore(true)
      } else {
        storeRefreshSequence.current += 1
        setStoreLoading(false)
        setHasStore(false)
        setIsPlatformAdmin(false)
        setExistingCompany(null)
        setStoreError('')
      }
    })
    return () => {
      disposed = true
      data.subscription.unsubscribe()
    }
  }, [])

  if (!supabase) return <AuthScreen />
  if (recovery.kind === 'recovery') {
    return <ResetPasswordScreen onDone={() => {
      setRecovery({ kind: 'none' })
      window.history.replaceState(null, '', window.location.pathname)
      void supabase?.auth.signOut()
    }} />
  }
  if (recovery.kind === 'error' && !session?.user) {
    return <AuthScreen initialMessage={recovery.message} />
  }
  if (loading || storeLoading) return <div className="auth-page"><div className="auth-loading">Carregando...</div></div>
  if (!session?.user) return <AuthScreen />
  if (storeError) return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo"><Logo /></div>
        <h1>Não foi possível abrir a loja</h1>
        <div className="auth-message" role="alert">{storeError}</div>
        <button className="auth-submit" onClick={() => void refreshStore(true)}>Tentar de novo</button>
        <button type="button" className="auth-switch" onClick={() => void supabase?.auth.signOut()}>
          Sair desta conta
        </button>
      </div>
    </div>
  )
  // Administrador da plataforma sem loja entra direto no painel, sem
  // precisar cadastrar loja nenhuma.
  if (isPlatformAdmin && !hasStore) {
    return <AuthenticatedApp user={session.user} isPlatformAdmin />
  }
  if (!hasStore || existingCompany) return <StoreSetup user={session.user} existingCompany={existingCompany} onCreated={() => refreshStore()} />
  return <AuthenticatedApp user={session.user} isPlatformAdmin={isPlatformAdmin} />
}
