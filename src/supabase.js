import { createClient } from '@supabase/supabase-js'
import { prevenir } from './components/Dialogue'
import { localDB } from './db'

const _client = createClient(
  process.env.REACT_APP_SUPABASE_URL,
  process.env.REACT_APP_SUPABASE_KEY
)

// Compte connecté : une action faite hors ligne n'est envoyée que par son auteur
// (lu dans la session enregistrée, disponible même hors connexion). Personne de
// connecté, ou auteur inconnu : rien ne part. Seules les actions d'avant la
// v0.161, sans la case « user », sont encore envoyées telles quelles.
function utilisateur() {
  try { return JSON.parse(localStorage.getItem(_client.auth.storageKey))?.user?.id || null } catch { return null }
}
const estAMoi = item => { const moi = utilisateur(); return !!moi && (item.user === undefined || item.user === moi) }

// ── Tables dont la clé primaire n'est pas "id" ────────────────────────────
const TABLE_PK = { app_settings: 'key' }
function pk(table) { return TABLE_PK[table] || 'id' }

// Filtres que l'on sait appliquer sans réseau, sur les données de l'appareil
const FILTRES_LOCAUX = ['eq', 'neq', 'in', 'gte', 'lte', 'gt', 'lt']

// Remet sur une requête les filtres mémorisés dans la file d'attente
function appliquerFiltres(requete, filtres) {
  return filtres.reduce((q, f) => f.a ? q[f.t](...f.a) : q[f.t](f.c, f.t === 'in' ? f.vs : f.v), requete)
}

const HORS_LIGNE = { message: 'Pas de connexion internet.', code: 'HORS_LIGNE' }

// ── Proxy builder (intercepte chaque query supabase) ──────────────────────
class OfflineBuilder {
  constructor(real, table) {
    this._real    = real
    this._table   = table
    this._op      = 'select'
    this._payload = null
    this._filters = []
    this._order   = null
    this._limitN  = null
    this._single  = false
    this._maybe   = false
  }

  // Passthrough — méthodes de filtrage
  select(c = '*')         { this._real = this._real.select(c);       return this }
  eq(c, v)                { this._real = this._real.eq(c, v);        this._filters.push({ t:'eq',  c, v  }); return this }
  neq(c, v)               { this._real = this._real.neq(c, v);       this._filters.push({ t:'neq', c, v  }); return this }
  in(c, vs)               { this._real = this._real.in(c, vs);       this._filters.push({ t:'in',  c, vs }); return this }
  gte(c, v)               { this._real = this._real.gte(c, v);       this._filters.push({ t:'gte', c, v  }); return this }
  lte(c, v)               { this._real = this._real.lte(c, v);       this._filters.push({ t:'lte', c, v  }); return this }
  gt(c, v)                { this._real = this._real.gt(c, v);        this._filters.push({ t:'gt',  c, v  }); return this }
  lt(c, v)                { this._real = this._real.lt(c, v);        this._filters.push({ t:'lt',  c, v  }); return this }
  not(c, op, v)           { this._real = this._real.not(c, op, v);   this._filters.push({ t:'not', a: [c, op, v] }); return this }
  or(f, opts)             { this._real = this._real.or(f, opts);     this._filters.push({ t:'or',  a: opts ? [f, opts] : [f] }); return this }
  ilike(c, v)             { this._real = this._real.ilike(c, v);     this._filters.push({ t:'ilike', a: [c, v] }); return this }
  filter(c, op, v)        { this._real = this._real.filter(c, op, v); this._filters.push({ t:'filter', a: [c, op, v] }); return this }
  contains(c, v)          { this._real = this._real.contains(c, v);  this._filters.push({ t:'contains', a: [c, v] }); return this }
  overlaps(c, v)          { this._real = this._real.overlaps(c, v);  this._filters.push({ t:'overlaps', a: [c, v] }); return this }
  textSearch(c, q, opts)  { this._real = this._real.textSearch(c, q, opts); this._filters.push({ t:'textSearch', a: opts ? [c, q, opts] : [c, q] }); return this }
  match(q)                { this._real = this._real.match(q);        this._filters.push({ t:'match', a: [q] }); return this }
  is(c, v)                { this._real = this._real.is(c, v);        this._filters.push({ t:'is', a: [c, v] }); return this }
  order(c, opts)          { this._real = this._real.order(c, opts);  this._order = { c, asc: opts?.ascending !== false }; return this }
  limit(n)                { this._real = this._real.limit(n);        this._limitN = n; return this }
  range(f, t)             { this._real = this._real.range(f, t);     return this }
  single()                { this._real = this._real.single();        this._single = true; return this }
  maybeSingle()           { this._real = this._real.maybeSingle();   this._maybe  = true; return this }
  returns()               { return this }
  throwOnError()          { return this }

  // Mutations
  insert(p, opts)   { this._op = 'insert'; this._payload = p; this._real = this._real.insert(p, opts); return this }
  update(p)         { this._op = 'update'; this._payload = p; this._real = this._real.update(p); return this }
  delete()          { this._op = 'delete';                     this._real = this._real.delete();   return this }
  upsert(p, opts)   { this._op = 'upsert'; this._payload = p; this._onConflict = opts?.onConflict || null; this._real = this._real.upsert(p, opts); return this }

  // ── Application locale des filtres ─────────────────────────────────────
  _filter(rows) {
    let r = rows
    for (const f of this._filters) {
      if (f.t === 'eq')  r = r.filter(x => String(x[f.c]) === String(f.v))
      if (f.t === 'neq') r = r.filter(x => String(x[f.c]) !== String(f.v))
      if (f.t === 'in')  r = r.filter(x => f.vs.includes(x[f.c]))
      if (f.t === 'gte') r = r.filter(x => x[f.c] >= f.v)
      if (f.t === 'lte') r = r.filter(x => x[f.c] <= f.v)
      if (f.t === 'gt')  r = r.filter(x => x[f.c] > f.v)
      if (f.t === 'lt')  r = r.filter(x => x[f.c] < f.v)
    }
    if (this._order) {
      const { c, asc } = this._order
      r = [...r].sort((a, b) => {
        const [av, bv] = [a[c], b[c]]
        if (av == null) return 1; if (bv == null) return -1
        return asc ? (av > bv ? 1 : -1) : (av < bv ? 1 : -1)
      })
    }
    if (this._limitN) r = r.slice(0, this._limitN)
    return r
  }

  // Tous les filtres sont-ils applicables sur l'appareil ? Sinon une écriture
  // hors ligne toucherait trop de lignes locales : elle attend le réseau.
  _filtresLocaux() { return this._filters.every(f => FILTRES_LOCAUX.includes(f.t)) }

  _shape(rows) {
    if (this._single) return { data: rows[0] ?? null, error: rows[0] ? null : { message: 'not found' } }
    if (this._maybe)  return { data: rows[0] ?? null, error: null }
    return { data: rows, error: null }
  }

  // ── Promise interface ───────────────────────────────────────────────────
  then(ok, fail) { return this._exec().then(ok, fail) }
  catch(fail)    { return this._exec().catch(fail) }

  async _exec() {
    const isMut = ['insert','update','delete','upsert'].includes(this._op)

    if (navigator.onLine) {
      try {
        const res = await this._real
        // Wi-Fi sans internet : la bibliothèque renvoie l'erreur au lieu de la lancer
        if (res.error && res.status === 0) return isMut ? this._offlineMut() : this._offlineRead()
        if (!res.error) {
          // Cache les résultats SELECT
          if (this._op === 'select' && res.data) {
            _cacheRows(this._table, Array.isArray(res.data) ? res.data : [res.data]).catch(() => {})
          }
          // Met à jour le cache local après mutation réussie
          if (isMut && res.data) {
            _applyLocal(this._table, this._op, res.data, this._filters).catch(() => {})
          }
          // Vide la queue de sync si on était en retard
          if (isMut) {
            _flushQueue().catch(() => {})
            // Purge le cache API (SW) de cette table → prochaine lecture fraîche,
            // pour ne pas voir sa propre modif en retard avec le stale-while-revalidate
            try {
              navigator.serviceWorker?.controller?.postMessage({
                type: 'INVALIDATE_API_CACHE', table: this._table,
              })
            } catch {}
            await _purgeApiCache(this._table)
          }
        }
        return res
      } catch {
        // Réseau coupé malgré navigator.onLine → mode offline
        return isMut ? this._offlineMut() : this._offlineRead()
      }
    }

    return isMut ? this._offlineMut() : this._offlineRead()
  }

  // Lecture depuis Dexie
  async _offlineRead() {
    try {
      const tbl = localDB.tables.find(t => t.name === this._table)
      // Pas de copie sur l'appareil : le dire, plutôt que d'afficher « Aucun… »
      if (!tbl) return { ...this._shape([]), error: HORS_LIGNE, _offline: true }
      const rows = this._filter(await tbl.toArray())
      return { ...this._shape(rows), _offline: true }
    } catch {
      return { ...this._shape([]), error: HORS_LIGNE, _offline: true }
    }
  }

  // Écriture locale + file d'attente
  async _offlineMut() {
    const { _table: table, _op: op, _payload: payload, _filters: filters } = this
    let localData = null
    let aEnvoyer = payload

    try {
      const tbl = localDB.tables.find(t => t.name === table)
      const pkField = pk(table)

      if (op === 'insert') {
        const rows = (Array.isArray(payload) ? payload : [payload]).map(r => ({
          ...r, [pkField]: r[pkField] || crypto.randomUUID(), _offline: true,
        }))
        // L'identifiant créé ici est envoyé tel quel : ce qu'on ajoute dedans
        // avant le retour du réseau reste relié, et un double envoi est refusé.
        aEnvoyer = rows.map(({ _offline, ...r }) => r)
        if (tbl) await tbl.bulkPut(rows)
        localData = rows.length === 1 ? rows[0] : rows

      } else if (op === 'upsert') {
        const rows = (Array.isArray(payload) ? payload : [payload]).map(r => ({ ...r, _offline: true }))
        if (tbl) await tbl.bulkPut(rows)
        localData = rows.length === 1 ? rows[0] : rows

      } else if (op === 'update') {
        if (tbl && this._filtresLocaux()) {
          const all = await tbl.toArray()
          const targets = this._filter(all)
          const updated = targets.map(r => ({ ...r, ...payload, _offline: true }))
          await tbl.bulkPut(updated)
          localData = updated
        }

      } else if (op === 'delete') {
        if (tbl && this._filtresLocaux()) {
          const all = await tbl.toArray()
          const targets = this._filter(all)
          const keys = targets.map(r => r[pkField]).filter(Boolean)
          if (keys.length) await tbl.bulkDelete(keys)
          localData = targets
        }
      }
    } catch (e) {
      console.warn('[offline] mutation locale échouée', e)
    }

    // Ajoute à la queue de sync
    await localDB._sync_queue.add({
      table, operation: op,
      payload:    JSON.stringify(aEnvoyer),
      filters:    JSON.stringify(filters),
      onConflict: this._onConflict || null,   // préserve l'upsert onConflict pour le replay
      timestamp:  Date.now(),
      user:       utilisateur(),
    })
    if (navigator.onLine) reessayerPlusTard()

    // Notifie l'UI
    window.dispatchEvent(new CustomEvent('aw:queue-updated'))

    const d = this._single
      ? (Array.isArray(localData) ? localData[0] : localData)
      : (localData == null ? [] : Array.isArray(localData) ? localData : [localData])

    return { data: d ?? null, error: null, _offline: true }
  }
}

// ── Helpers cache ─────────────────────────────────────────────────────────
// Vide, AVANT de rendre la main, les réponses d'API en cache (service worker)
// liées à la table modifiée. Avant, la purge passait par un message asynchrone
// au service worker : la relecture qui suit immédiatement un enregistrement
// pouvait recevoir l'ancienne liste en cache et écraser la modification
// affichée (l'entraînement « n'apparaissait » qu'après actualisation).
// On purge aussi les lectures qui incluent la table dans un select imbriqué, et
// toute la famille groupe_* (blocs, exercices, séquences, évènements…).
async function _purgeApiCache(table) {
  try {
    if (typeof caches === 'undefined') return
    const famille = table.startsWith('groupe_') ? 'groupe_' : table
    const noms = (await caches.keys()).filter(n => n.startsWith('aw-api-'))
    await Promise.all(noms.map(async nom => {
      const cache = await caches.open(nom)
      const requetes = await cache.keys()
      await Promise.all(requetes
        .filter(r => r.url.includes(table) || r.url.includes(famille))
        .map(r => cache.delete(r)))
    }))
  } catch { /* le cache est un confort, jamais un blocage */ }
}

async function _cacheRows(table, rows) {
  try {
    const tbl = localDB.tables.find(t => t.name === table)
    if (!tbl || !rows.length) return
    await tbl.bulkPut(rows)
  } catch {}
}

async function _applyLocal(table, op, resultData, filters) {
  try {
    const tbl = localDB.tables.find(t => t.name === table)
    if (!tbl) return
    const rows = Array.isArray(resultData) ? resultData : [resultData]
    if (op === 'insert' || op === 'upsert' || op === 'update') {
      await tbl.bulkPut(rows)
    } else if (op === 'delete') {
      const pkField = pk(table)
      const keys = rows.map(r => r[pkField]).filter(Boolean)
      if (keys.length) await tbl.bulkDelete(keys)
    }
  } catch {}
}

// ── Flush de la queue vers Supabase ──────────────────────────────────────
// Un seul envoi à la fois : deux en parallèle créeraient les lignes en double
let envoiEnCours = null
export function _flushQueue() {
  envoiEnCours ||= _envoyerFile().finally(() => { envoiEnCours = null })
  return envoiEnCours
}

// Connexion instable : l'évènement « online » ne viendra pas, on réessaie seul
let rappel = null
function reessayerPlusTard() {
  clearTimeout(rappel)
  rappel = setTimeout(() => _flushQueue().catch(() => {}), 30000)
}

async function _envoyerFile() {
  const queue = (await localDB._sync_queue.orderBy('timestamp').toArray()).filter(estAMoi)
  if (!queue.length) return

  for (const item of queue) {
    if (!estAMoi(item)) return // compte changé pendant l'envoi
    try {
      const payload = JSON.parse(item.payload)
      const filters  = JSON.parse(item.filters)
      // Sans cible, une modification ou une suppression toucherait toute la table
      if (['update', 'delete'].includes(item.operation) && !filters?.length) {
        console.error('[sync] action sans cible abandonnée', item.table, item.operation)
        await localDB._sync_queue.delete(item.id)
        window.dispatchEvent(new CustomEvent('aw:queue-updated'))
        continue
      }
      let b = _client.from(item.table)

      if (item.operation === 'insert') b = b.insert(payload).select()
      else if (item.operation === 'upsert') b = b.upsert(payload, item.onConflict ? { onConflict: item.onConflict } : undefined).select()
      else if (item.operation === 'update') {
        b = appliquerFiltres(b.update(payload), filters).select()
      } else if (item.operation === 'delete') {
        b = appliquerFiltres(b.delete(), filters)
      }

      let { error, status } = await b
      if (error && status === 0) { reessayerPlusTard(); return } // toujours pas de réseau : on garde l'ordre
      // Table dont l'identifiant n'est pas créé par l'appli : on le laisse à la base
      if (item.operation === 'insert' && ['22P02', 'PGRST204', '428C9'].includes(error?.code)) {
        ({ error } = await _client.from(item.table).insert([payload].flat().map(({ id, ...r }) => r)))
      }
      // Déjà arrivé lors d'un envoi précédent
      if (item.operation === 'insert' && error?.code === '23505' && /_pkey/.test(error.message)) error = null
      // Refus définitif de la base (droits, donnée invalide, déjà existant) :
      // réessayer n'y changerait rien, et l'action resterait « en attente » à vie.
      const refus = error && /^(22|23|42|P0|PGRST2)/.test(error.code || '')
      if (refus) {
        console.error('[sync] action refusée', item.table, item.operation, error)
        prevenir(`Une modification faite hors connexion n’a pas pu être enregistrée.\n\n${error.message}`)
      }
      if (!error || refus) {
        await localDB._sync_queue.delete(item.id)
        window.dispatchEvent(new CustomEvent('aw:queue-updated'))
      }
    } catch (e) {
      console.warn('[sync] item échoué, conservé en queue', e)
    }
  }
}

// ── Sync descendant : Supabase → Dexie ───────────────────────────────────
const SYNC_TABLES = [
  'clients','categories','programmes','seances','exercices',
  'serie_tracking','wellness','charges','bibliotheque_exercices',
  'echauffements_templates','seances_libres_exercices','seances_libres_series',
  'rpe_seances','seance_commentaires','factures','paiements','app_settings',
  'tests_types','tests_resultats','evenements','programme_templates',
  'programme_template_seances','seance_templates','gps_rapports',
  'consents','acceptations_contrat','groupes',
]

export async function syncDown() {
  if (!navigator.onLine) return
  for (const table of SYNC_TABLES) {
    try {
      const { data, error } = await _client.from(table).select('*')
      if (!error && data?.length) {
        const tbl = localDB.tables.find(t => t.name === table)
        if (tbl) {
          await tbl.clear()
          await tbl.bulkPut(data)
        }
      }
    } catch {}
  }
  await localDB._sync_meta.put({ table: '__all__', lastSync: Date.now() })
}

// ── Warm sync : remplit la base locale au démarrage (Phase 3) ──────────────
// Ne relance pas si une synchro a eu lieu récemment (évite de tout retélécharger
// à chaque ouverture). Garantit des données locales pour une vraie coupure.
export async function maybeSyncDown(maxAgeMs = 10 * 60 * 1000) {
  if (!navigator.onLine) return
  try {
    const meta = await localDB._sync_meta.get('__all__')
    if (meta?.lastSync && Date.now() - meta.lastSync < maxAgeMs) return
  } catch {}
  await syncDown()
}

// ── Reconnexion → flush + resync ──────────────────────────────────────────
if (typeof window !== 'undefined') {
  window.addEventListener('online', async () => {
    await _flushQueue()
    // Resync throttlé (10 min) : le réseau mobile bascule souvent online/offline,
    // retélécharger toutes les tables à chaque fois serait très lourd.
    await maybeSyncDown()
    window.dispatchEvent(new CustomEvent('aw:synced'))
  })
}

// ── Compte des actions en attente ─────────────────────────────────────────
export async function pendingCount() {
  return (await localDB._sync_queue.toArray()).filter(estAMoi).length
}

// ── Export principal : le client proxifié ─────────────────────────────────
export const supabase = new Proxy(_client, {
  get(target, prop) {
    if (prop === 'from') return (table) => new OfflineBuilder(target.from(table), table)
    const val = target[prop]
    return typeof val === 'function' ? val.bind(target) : val
  },
})
