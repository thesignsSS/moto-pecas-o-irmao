/** Allow-list de canais IPC. Qualquer canal fora desta lista é recusado no preload e no main. */
export const CHANNELS = [
  'app:info', 'app:setAutostart', 'app:pickCsv', 'app:saveCsv', 'app:printLabels',
  'auth:login', 'auth:logout', 'auth:status',
  'people:list', 'people:create', 'settings:get', 'settings:set',
  'dashboard:today',
  'products:search', 'products:findByCode', 'products:create', 'products:update', 'products:generateBarcode',
  'products:csvPreview', 'products:csvCommit', 'categories:list',
  'suppliers:list', 'suppliers:create',
  'stock:manual', 'stock:count', 'stock:history', 'stock:summary', 'stock:low', 'stock:top', 'stock:idle',
  'purchases:create', 'payables:list', 'payables:pay',
  'sales:finalize', 'sales:cancel', 'sales:return', 'sales:get', 'sales:list',
  'customers:search', 'customers:create',
  'cash:current', 'cash:open', 'cash:supply', 'cash:withdraw', 'cash:close', 'cash:history',
  'finance:categories', 'finance:expense', 'receivables:list', 'receivables:receive',
  'mechanics:list', 'mechanics:create', 'mechanics:setProfile', 'mechanics:balance', 'mechanics:settle', 'mechanics:settlements', 'mechanics:report',
  'catalog:list', 'catalog:save',
  'orders:list', 'orders:get', 'orders:open', 'orders:update', 'orders:start', 'orders:addPart', 'orders:removePart',
  'orders:complete', 'orders:pay', 'orders:cancel', 'orders:quick',
  'finance:accounts', 'finance:transfer', 'finance:categoryCreate', 'finance:statement',
  'reports:dre', 'reports:consolidated', 'reports:sales', 'reports:products', 'reports:divergences', 'reports:balances',
  'audit:list', 'backup:list', 'backup:restore', 'backup:download', 'backup:create', 'backup:verify'
] as const
export type Channel = (typeof CHANNELS)[number]

export type IpcResult<T = unknown> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } }

/** Canais resolvidos no próprio computador (janela, arquivos, impressora, login). O resto vai para o servidor. */
export const LOCAL_CHANNELS = ['app:setAutostart', 'app:pickCsv', 'app:saveCsv', 'app:printLabels', 'auth:login', 'auth:logout', 'auth:status', 'backup:download'] as const
/** Canais do servidor que não passam pelo banco via dispatch (info, backup). */
export const SERVER_SYSTEM_CHANNELS = ['app:info', 'backup:list', 'backup:create', 'backup:verify', 'backup:restore'] as const
