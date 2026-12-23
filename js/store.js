/* ============ By Azyrox Leak — couche de données ============ */
/* Persistance navigateur : IndexedDB (state + fichiers) avec repli localStorage. */

(() => {
  'use strict';

  const DB_NAME = 'azyrox-leak-db';
  const DB_VERSION = 1;
  const KV_STORE = 'kv';
  const ASSET_STORE = 'assets';
  const STATE_KEY = 'state';
  const LS_STATE = 'azyrox_state_v1';
  const LS_ASSET_PREFIX = 'azyrox_asset_v1_';
  const STATE_VERSION = 1;
  const DAY = 24 * 60 * 60 * 1000;

  const MAX_FILE_BYTES = 64 * 1024 * 1024;
  const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
  const LOCAL_FILE_LIMIT = 3 * 1024 * 1024;
  const DEFAULT_COVER = 'assets/covers/packs-graphiques.svg';

  let db = null;
  let mode = 'idb';
  let state = null;
  let channel = null;
  const listeners = new Set();

  /* ---------- utilitaires ---------- */
  const uid = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const clone = value => JSON.parse(JSON.stringify(value));
  const now = () => Date.now();
  const isBlob = value => typeof Blob !== 'undefined' && value instanceof Blob;

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function slugify(value) {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function formatNumber(value) {
    const number = Math.round(Number(value) || 0);
    return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  }

  function formatDate(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function timeAgo(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '';
    const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
    if (seconds < 45) return 'À l’instant';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `Il y a ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `Il y a ${hours} h`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'Hier';
    if (days < 30) return `Il y a ${days} jours`;
    return formatDate(timestamp);
  }

  function formatBytes(bytes) {
    const value = Number(bytes || 0);
    if (!value) return '—';
    if (value < 1024) return `${value} o`;
    if (value < 1024 * 1024) return `${Math.round(value / 1024)} Ko`;
    return `${(value / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
  }

  function dataUrlToBlob(dataUrl) {
    try {
      const parts = String(dataUrl).split(',');
      if (parts.length < 2) return null;
      const mimeMatch = parts[0].match(/data:([^;]+)/);
      const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
      const binary = atob(parts[1]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    } catch (error) {
      return null;
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Impossible de lire le fichier local.'));
      reader.readAsDataURL(blob);
    });
  }

  function userError(error, fallback = 'Une erreur est survenue. Réessayez.') {
    const message = String(error && error.message ? error.message : '');
    if (/stockage|quota|espace/i.test(message)) return message;
    if (/indexeddb|transaction|database/i.test(message)) {
      return 'Impossible d’enregistrer les données dans le navigateur. Vérifiez l’espace de stockage disponible.';
    }
    return message || fallback;
  }

  /* ---------- IndexedDB ---------- */
  function openDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB indisponible'));
        return;
      }
      let request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(KV_STORE)) database.createObjectStore(KV_STORE);
        if (!database.objectStoreNames.contains(ASSET_STORE)) database.createObjectStore(ASSET_STORE);
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => reject(request.error || new Error('Ouverture de la base impossible'));
      request.onblocked = () => reject(new Error('Base de données momentanément bloquée'));
    });
  }

  function idbGet(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const request = tx.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Lecture impossible'));
    });
  }

  function idbPut(storeName, key, value) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Écriture impossible'));
      tx.onabort = () => reject(tx.error || new Error('Écriture interrompue'));
    });
  }

  function idbDelete(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Suppression impossible'));
      tx.onabort = () => reject(tx.error || new Error('Suppression interrompue'));
    });
  }

  /* ---------- stockage clé/valeur ---------- */
  async function readStoredState() {
    if (mode === 'idb') {
      try {
        return await idbGet(KV_STORE, STATE_KEY);
      } catch (error) {
        console.warn('By Azyrox Leak — lecture IndexedDB impossible', error);
      }
    }
    try {
      const raw = localStorage.getItem(LS_STATE);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  async function writeStoredState() {
    if (mode === 'idb') {
      await idbPut(KV_STORE, STATE_KEY, state);
      return;
    }
    try {
      localStorage.setItem(LS_STATE, JSON.stringify(state));
    } catch (error) {
      const failure = new Error('Le stockage du navigateur est plein. Utilisez un lien pour les fichiers volumineux.');
      failure.cause = error;
      throw failure;
    }
  }

  async function putAsset(key, blob) {
    if (!isBlob(blob)) throw new Error('Fichier invalide.');
    if (mode === 'idb') {
      try {
        await idbPut(ASSET_STORE, key, blob);
        return;
      } catch (error) {
        const failure = new Error('Impossible d’enregistrer le fichier dans le navigateur. Utilisez plutôt un lien de téléchargement.');
        failure.cause = error;
        throw failure;
      }
    }
    const dataUrl = await blobToDataUrl(blob);
    try {
      localStorage.setItem(LS_ASSET_PREFIX + key, String(dataUrl));
    } catch (error) {
      const failure = new Error('Le stockage local est plein. Utilisez plutôt un lien de téléchargement pour ce fichier.');
      failure.cause = error;
      throw failure;
    }
  }

  async function getAsset(key) {
    if (!key) return null;
    if (mode === 'idb') {
      try {
        const value = await idbGet(ASSET_STORE, key);
        return isBlob(value) ? value : null;
      } catch (error) {
        return null;
      }
    }
    try {
      const dataUrl = localStorage.getItem(LS_ASSET_PREFIX + key);
      return dataUrl ? dataUrlToBlob(dataUrl) : null;
    } catch (error) {
      return null;
    }
  }

  async function deleteAsset(key) {
    if (!key) return;
    if (mode === 'idb') {
      try {
        await idbDelete(ASSET_STORE, key);
      } catch (error) {
        /* suppression de confort : on ignore */
      }
      return;
    }
    try {
      localStorage.removeItem(LS_ASSET_PREFIX + key);
    } catch (error) {
      /* suppression de confort : on ignore */
    }
  }

  /* ---------- visuels générés ---------- */
  function generateCategoryCover(name) {
    const clean = String(name || 'Ressource').trim() || 'Ressource';
    const letter = escapeHTML(clean.charAt(0).toUpperCase());
    let hash = 0;
    for (let i = 0; i < clean.length; i += 1) hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
    const hue = 20 + (hash % 36);
    const hue2 = 196 + (hash % 44);
    const tilt = -18 + (hash % 36);

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
      <defs>
        <linearGradient id="base" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#17171D"/><stop offset="1" stop-color="#0B0B0E"/></linearGradient>
        <radialGradient id="warm" cx="82%" cy="18%" r="70%"><stop offset="0" stop-color="hsl(${hue}, 52%, 56%)" stop-opacity=".32"/><stop offset="1" stop-color="hsl(${hue}, 52%, 56%)" stop-opacity="0"/></radialGradient>
        <radialGradient id="cool" cx="12%" cy="92%" r="62%"><stop offset="0" stop-color="hsl(${hue2}, 42%, 48%)" stop-opacity=".22"/><stop offset="1" stop-color="hsl(${hue2}, 42%, 48%)" stop-opacity="0"/></radialGradient>
        <pattern id="grid" width="54" height="54" patternUnits="userSpaceOnUse"><path d="M54 0H0v54" fill="none" stroke="#FFFFFF" stroke-opacity=".035"/></pattern>
      </defs>
      <rect width="1200" height="675" fill="url(#base)"/>
      <rect width="1200" height="675" fill="url(#warm)"/>
      <rect width="1200" height="675" fill="url(#cool)"/>
      <rect width="1200" height="675" fill="url(#grid)"/>
      <g fill="none" stroke="#FFFFFF" stroke-opacity=".07" stroke-width="1.5">
        <circle cx="980" cy="150" r="245"/><circle cx="980" cy="150" r="178"/><circle cx="980" cy="150" r="111"/>
      </g>
      <g transform="rotate(${tilt} 880 440)">
        <rect x="700" y="320" width="310" height="190" rx="18" fill="#0E0E12" stroke="#FFFFFF" stroke-opacity=".1"/>
        <rect x="742" y="360" width="150" height="14" rx="7" fill="hsl(${hue}, 48%, 58%)" fill-opacity=".68"/>
        <rect x="742" y="394" width="220" height="8" rx="4" fill="#FFFFFF" fill-opacity=".12"/>
        <rect x="742" y="416" width="180" height="8" rx="4" fill="#FFFFFF" fill-opacity=".08"/>
        <rect x="742" y="458" width="88" height="26" rx="13" fill="#FFFFFF" fill-opacity=".08"/>
      </g>
      <text x="92" y="368" font-family="Inter, Arial, sans-serif" font-size="150" font-weight="700" fill="#F4F4F2" fill-opacity=".14">${letter}</text>
      <rect x="92" y="414" width="64" height="4" rx="2" fill="hsl(${hue}, 55%, 62%)"/>
      <circle cx="1060" cy="560" r="8" fill="hsl(${hue}, 55%, 62%)" fill-opacity=".85"/>
    </svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  /* ---------- contenu de démonstration ---------- */
  function createSeedState() {
    const base = now();
    const categoryDefs = [
      {
        id: 'cat-graphics', slug: 'packs-graphiques', name: 'Packs graphiques',
        description: 'HUD, interfaces, textures et packs visuels prêts à intégrer.',
        cover: 'assets/covers/packs-graphiques.svg'
      },
      {
        id: 'cat-replaces', slug: 'replaces', name: 'Replaces',
        description: 'Remplacements d’armes, de véhicules et d’éléments du jeu.',
        cover: 'assets/covers/replaces.svg'
      },
      {
        id: 'cat-citizens', slug: 'citizens', name: 'Citizens',
        description: 'Modèles, tenues et apparences pour vos personnages.',
        cover: 'assets/covers/citizens.svg'
      },
      {
        id: 'cat-sounds', slug: 'sons', name: 'Sons',
        description: 'Ambiances, effets et packs audio pour plus d’immersion.',
        cover: 'assets/covers/sons.svg'
      },
      {
        id: 'cat-scripts', slug: 'scripts', name: 'Scripts',
        description: 'Ressources et scripts optimisés pour enrichir votre serveur.',
        cover: 'assets/covers/scripts.svg'
      },
      {
        id: 'cat-vehicles', slug: 'vehicules', name: 'Véhicules',
        description: 'Modèles, livrées et packs de véhicules pour votre flotte.',
        cover: 'assets/covers/vehicules.svg'
      }
    ];

    const categories = categoryDefs.map((category, index) => ({
      ...category,
      createdAt: base - (10 + index) * DAY
    }));

    const leakDefs = [
      {
        id: 'leak-hud-azyrox', categoryId: 'cat-graphics', title: 'Interface Azyrox — HUD sombre',
        description: 'Un HUD épuré, lisible et discret, pensé pour les serveurs RP. Couleurs neutres, faible encombrement et intégration simple.',
        file: 'azyrox-hud.txt', downloads: 1284, minutes: 28
      },
      {
        id: 'leak-icones', categoryId: 'cat-graphics', title: 'Pack d’icônes minimalistes',
        description: 'Une sélection d’icônes fines et cohérentes pour vos menus, notifications et interfaces.',
        file: 'pack-icones.txt', downloads: 842, minutes: 2880
      },
      {
        id: 'leak-armes', categoryId: 'cat-replaces', title: 'Replace Armes — Série Noire',
        description: 'Des finishes sobres et réalistes pour remplacer les armes d’origine sans dénaturer l’ambiance du jeu.',
        file: 'replace-armes.txt', downloads: 976, minutes: 1440
      },
      {
        id: 'leak-vehicules-urbains', categoryId: 'cat-replaces', title: 'Replace Véhicules — Édition urbaine',
        description: 'Un ensemble de remplacements propres pour les véhicules civils, avec des livrées discrètes et cohérentes.',
        file: 'replace-vehicules.txt', downloads: 615, minutes: 7200
      },
      {
        id: 'leak-citizens', categoryId: 'cat-citizens', title: 'Citizens — Collection Essentiels',
        description: 'Des tenues et apparences variées pour composer des personnages crédibles dès l’arrivée sur le serveur.',
        file: 'citizens-essentiels.txt', downloads: 738, minutes: 4320
      },
      {
        id: 'leak-sons', categoryId: 'cat-sounds', title: 'Pack Sons — Ambiance nocturne',
        description: 'Des nappes sonores et effets d’ambiance pour donner plus de présence à vos rues et intérieurs.',
        file: 'sons-ambiance.txt', downloads: 521, minutes: 8640
      },
      {
        id: 'leak-garage', categoryId: 'cat-scripts', title: 'Script de garage — Interface épurée',
        description: 'Une base de script de garage claire et légère, avec une interface simple à prendre en main.',
        file: 'script-garage.txt', downloads: 1103, minutes: 720
      },
      {
        id: 'leak-berlines', categoryId: 'cat-vehicles', title: 'Pack de berlines — Lignes sobres',
        description: 'Une sélection de berlines aux lignes nettes, prêtes à intégrer à votre flotte RP.',
        file: 'pack-berlines.txt', downloads: 489, minutes: 11520
      }
    ];

    const leaks = leakDefs.map(leak => ({
      id: leak.id,
      categoryId: leak.categoryId,
      title: leak.title,
      description: leak.description,
      sourceType: 'url',
      url: `assets/downloads/${leak.file}`,
      fileKey: null,
      fileName: leak.file,
      fileSize: 0,
      imageKey: null,
      imageName: null,
      downloads: leak.downloads,
      createdAt: base - leak.minutes * 60 * 1000
    }));

    return { version: STATE_VERSION, categories, leaks };
  }

  function normalizeState(raw) {
    const rawCategories = Array.isArray(raw && raw.categories) ? raw.categories : [];
    const rawLeaks = Array.isArray(raw && raw.leaks) ? raw.leaks : [];
    const usedIds = new Set();
    const usedSlugs = new Set();

    const categories = rawCategories.map(category => {
      const name = String(category && category.name ? category.name : 'Sans nom').trim() || 'Sans nom';
      let id = String(category && category.id ? category.id : uid('cat'));
      while (usedIds.has(id)) id = uid('cat');
      usedIds.add(id);
      const baseSlug = slugify(category && category.slug ? category.slug : name) || 'categorie';
      let slug = baseSlug;
      let suffix = 2;
      while (usedSlugs.has(slug)) {
        slug = `${baseSlug}-${suffix}`;
        suffix += 1;
      }
      usedSlugs.add(slug);
      return {
        id,
        name,
        slug,
        description: String(category && category.description ? category.description : '').slice(0, 160),
        cover: category && category.cover ? String(category.cover) : generateCategoryCover(name),
        createdAt: Number(category && category.createdAt) || now()
      };
    });

    const categoryIds = new Set(categories.map(category => category.id));
    const leaks = rawLeaks.map(leak => {
      const categoryId = leak && leak.categoryId && categoryIds.has(leak.categoryId) ? leak.categoryId : null;
      return {
        id: String(leak && leak.id ? leak.id : uid('leak')),
        categoryId,
        title: String(leak && leak.title ? leak.title : 'Ressource sans titre').slice(0, 90),
        description: String(leak && leak.description ? leak.description : '').slice(0, 320),
        sourceType: leak && leak.sourceType === 'file' ? 'file' : 'url',
        url: leak && leak.url ? String(leak.url) : null,
        fileKey: leak && leak.fileKey ? String(leak.fileKey) : null,
        fileName: leak && leak.fileName ? String(leak.fileName) : null,
        fileSize: Number(leak && leak.fileSize) || 0,
        imageKey: leak && leak.imageKey ? String(leak.imageKey) : null,
        imageName: leak && leak.imageName ? String(leak.imageName) : null,
        downloads: Math.max(0, Math.floor(Number(leak && leak.downloads) || 0)),
        createdAt: Number(leak && leak.createdAt) || now()
      };
    });

    return { version: STATE_VERSION, categories, leaks };
  }

  /* ---------- synchronisation entre onglets ---------- */
  function announce() {
    if (channel) {
      try {
        channel.postMessage({ type: 'changed' });
      } catch (error) {
        /* ignore */
      }
    }
  }

  async function reloadFromStorage() {
    const stored = await readStoredState();
    if (stored && stored.version === STATE_VERSION) {
      state = normalizeState(stored);
      listeners.forEach(listener => {
        try {
          listener();
        } catch (error) {
          console.error(error);
        }
      });
    }
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /* ---------- API publique ---------- */
  async function init() {
    try {
      db = await openDB();
      await idbGet(KV_STORE, '__probe__');
      mode = 'idb';
    } catch (error) {
      db = null;
      mode = 'local';
      console.warn('By Azyrox Leak — IndexedDB indisponible, repli sur localStorage.', error);
    }

    const stored = await readStoredState();
    if (stored && stored.version === STATE_VERSION) {
      state = normalizeState(stored);
    } else {
      state = createSeedState();
      try {
        await writeStoredState();
      } catch (error) {
        console.warn('By Azyrox Leak — impossible d’enregistrer l’état initial.', error);
      }
    }

    if ('BroadcastChannel' in window) {
      try {
        channel = new BroadcastChannel('azyrox-leak-sync');
        channel.onmessage = event => {
          if (event && event.data && event.data.type === 'changed') reloadFromStorage();
        };
      } catch (error) {
        channel = null;
      }
    }

    window.addEventListener('storage', event => {
      if (event.key === LS_STATE) reloadFromStorage();
    });

    return state;
  }

  function getCategories() {
    return state ? state.categories : [];
  }

  function getCategory(id) {
    return getCategories().find(category => category.id === id) || null;
  }

  function getCategoryBySlug(slug) {
    return getCategories().find(category => category.slug === slug) || null;
  }

  function getLeaks() {
    return state ? state.leaks : [];
  }

  function getLeak(id) {
    return getLeaks().find(leak => leak.id === id) || null;
  }

  function totals() {
    const leaks = getLeaks();
    return {
      categories: getCategories().length,
      leaks: leaks.length,
      downloads: leaks.reduce((sum, leak) => sum + (Number(leak.downloads) || 0), 0)
    };
  }

  async function addCategory({ name, description = '' } = {}) {
    const cleanName = String(name ?? '').trim().replace(/\s+/g, ' ');
    const cleanDescription = String(description ?? '').trim().replace(/\s+/g, ' ').slice(0, 160);
    if (cleanName.length < 2) return { ok: false, error: 'Le nom de la catégorie doit contenir au moins 2 caractères.' };
    if (cleanName.length > 32) return { ok: false, error: 'Le nom de la catégorie ne peut pas dépasser 32 caractères.' };
    if (getCategories().some(category => category.name.toLowerCase() === cleanName.toLowerCase())) {
      return { ok: false, error: 'Cette catégorie existe déjà.' };
    }

    const baseSlug = slugify(cleanName) || 'categorie';
    let slug = baseSlug;
    let suffix = 2;
    while (getCategories().some(category => category.slug === slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const category = {
      id: uid('cat'),
      name: cleanName,
      slug,
      description: cleanDescription,
      cover: generateCategoryCover(cleanName),
      createdAt: now()
    };

    state.categories.push(category);
    try {
      await writeStoredState();
    } catch (error) {
      state.categories.pop();
      return { ok: false, error: userError(error) };
    }
    announce();
    return { ok: true, category };
  }

  async function deleteCategory(id) {
    const category = getCategory(id);
    if (!category) return { ok: false, error: 'Catégorie introuvable.' };
    const previousCategories = state.categories;
    const previousLeaks = state.leaks;
    const removedLeaks = previousLeaks.filter(leak => leak.categoryId === id);

    state.categories = previousCategories.filter(item => item.id !== id);
    state.leaks = previousLeaks.filter(leak => leak.categoryId !== id);
    try {
      await writeStoredState();
    } catch (error) {
      state.categories = previousCategories;
      state.leaks = previousLeaks;
      return { ok: false, error: userError(error) };
    }

    for (const leak of removedLeaks) {
      if (leak.fileKey) await deleteAsset(leak.fileKey);
      if (leak.imageKey) await deleteAsset(leak.imageKey);
    }
    announce();
    return { ok: true, category, removedLeaks: removedLeaks.length };
  }

  async function addLeak({
    categoryId, title, description = '', sourceType = 'url',
    url = '', fileBlob = null, fileName = '', imageBlob = null, imageName = ''
  } = {}) {
    const cleanTitle = String(title ?? '').trim().replace(/\s+/g, ' ');
    const cleanDescription = String(description ?? '').trim().replace(/\s+/g, ' ').slice(0, 300);

    if (!getCategory(categoryId)) return { ok: false, error: 'Choisissez une catégorie existante.' };
    if (cleanTitle.length < 2) return { ok: false, error: 'Le titre doit contenir au moins 2 caractères.' };
    if (cleanTitle.length > 80) return { ok: false, error: 'Le titre ne peut pas dépasser 80 caractères.' };

    let normalizedUrl = null;
    let normalizedSource = 'url';
    let cleanFileName = null;
    let cleanFileSize = 0;

    if (sourceType === 'file') {
      normalizedSource = 'file';
      if (!isBlob(fileBlob) || fileBlob.size === 0) {
        return { ok: false, error: 'Sélectionnez un fichier à télécharger.' };
      }
      if (fileBlob.size > MAX_FILE_BYTES) {
        return { ok: false, error: `Le fichier dépasse la limite de ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} Mo.` };
      }
      if (mode === 'local' && fileBlob.size > LOCAL_FILE_LIMIT) {
        return { ok: false, error: 'Le stockage local est limité : choisissez un fichier de moins de 3 Mo ou utilisez un lien.' };
      }
      cleanFileName = String(fileName || fileBlob.name || 'ressource').slice(0, 160);
      cleanFileSize = fileBlob.size;
    } else {
      let rawUrl = String(url ?? '').trim();
      if (!rawUrl) return { ok: false, error: 'Entrez un lien de téléchargement.' };
      if (!/^https?:\/\//i.test(rawUrl)) rawUrl = `https://${rawUrl}`;
      try {
        const parsed = new URL(rawUrl);
        if (!/^https?:$/.test(parsed.protocol)) throw new Error('Protocole non pris en charge');
        normalizedUrl = parsed.href;
      } catch (error) {
        return { ok: false, error: 'Le lien de téléchargement n’est pas valide. Exemple : https://exemple.com/fichier.zip' };
      }
      cleanFileName = String(fileName || '').slice(0, 160) || null;
    }

    if (imageBlob !== null && imageBlob !== undefined) {
      if (!isBlob(imageBlob)) return { ok: false, error: 'L’image de présentation est invalide.' };
      if (imageBlob.type && !imageBlob.type.startsWith('image/')) {
        return { ok: false, error: 'L’image de présentation doit être un fichier image.' };
      }
      if (imageBlob.size > MAX_IMAGE_BYTES) {
        return { ok: false, error: `L’image dépasse la limite de ${Math.round(MAX_IMAGE_BYTES / (1024 * 1024))} Mo.` };
      }
    }

    const id = uid('leak');
    const leak = {
      id,
      categoryId,
      title: cleanTitle,
      description: cleanDescription,
      sourceType: normalizedSource,
      url: normalizedUrl,
      fileKey: normalizedSource === 'file' ? `file:${id}` : null,
      fileName: cleanFileName,
      fileSize: cleanFileSize,
      imageKey: imageBlob ? `image:${id}` : null,
      imageName: imageBlob ? String(imageName || imageBlob.name || 'apercu').slice(0, 160) : null,
      downloads: 0,
      createdAt: now()
    };

    const writtenAssets = [];
    try {
      if (leak.fileKey) {
        await putAsset(leak.fileKey, fileBlob);
        writtenAssets.push(leak.fileKey);
      }
      if (leak.imageKey) {
        await putAsset(leak.imageKey, imageBlob);
        writtenAssets.push(leak.imageKey);
      }
      state.leaks.push(leak);
      await writeStoredState();
    } catch (error) {
      state.leaks = state.leaks.filter(item => item.id !== leak.id);
      for (const key of writtenAssets) await deleteAsset(key);
      return { ok: false, error: userError(error) };
    }

    announce();
    return { ok: true, leak };
  }

  async function deleteLeak(id) {
    const leak = getLeak(id);
    if (!leak) return { ok: false, error: 'Ressource introuvable.' };
    const previousLeaks = state.leaks;
    state.leaks = previousLeaks.filter(item => item.id !== id);
    try {
      await writeStoredState();
    } catch (error) {
      state.leaks = previousLeaks;
      return { ok: false, error: userError(error) };
    }
    if (leak.fileKey) await deleteAsset(leak.fileKey);
    if (leak.imageKey) await deleteAsset(leak.imageKey);
    announce();
    return { ok: true, leak };
  }

  async function incrementDownloads(id) {
    const leak = getLeak(id);
    if (!leak) return { ok: false, error: 'Ressource introuvable.' };
    const previous = leak.downloads;
    leak.downloads = previous + 1;
    try {
      await writeStoredState();
    } catch (error) {
      leak.downloads = previous;
      return { ok: false, error: userError(error) };
    }
    announce();
    return { ok: true, leak };
  }

  window.LeakStore = {
    init,
    subscribe,
    getCategories,
    getCategory,
    getCategoryBySlug,
    getLeaks,
    getLeak,
    totals,
    addCategory,
    deleteCategory,
    addLeak,
    deleteLeak,
    incrementDownloads,
    getAsset,
    formatNumber,
    formatDate,
    timeAgo,
    formatBytes,
    escapeHTML,
    slugify,
    generateCategoryCover,
    uid,
    getMode: () => mode,
    MAX_FILE_BYTES,
    MAX_IMAGE_BYTES,
    LOCAL_FILE_LIMIT,
    DEFAULT_COVER
  };
})();
